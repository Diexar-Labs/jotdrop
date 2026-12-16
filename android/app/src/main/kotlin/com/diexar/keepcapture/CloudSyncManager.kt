package com.diexar.keepcapture

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

data class CloudSyncStatus(val connected: Boolean, val enabled: Boolean, val server: String, val vaultId: String,
    val localVault: String?, val lastSynced: String?, val message: String, val conflicts: Int, val oldUpload: Boolean = false, val conflictPaths: List<String> = emptyList(),
    val plan: CloudSyncPlan? = null,
    /** The files changed in two places as the last sync left them, with what a choice needs to know. */
    val conflictFiles: List<CloudSyncConflict> = emptyList(),
    /** The files that wait for the person's answer: gone from this phone and left in the cloud, or deleted in the cloud and left on this phone. */
    val missing: List<CloudMissingList> = emptyList())
class CloudSyncException(message: String) : Exception(message)
/**
 * Files gone from this phone that the last sync left in the cloud because they were many ([CloudSyncEngine.asksFirst],
 * design A10): they wait there for the person's answer. [space] and [group]: the shared group they are in, its id and
 * its name; null for the own notes. [folderGone]: the notes folder itself was not there. [removed]: the question the
 * other way, files deleted in the cloud that the last sync left on this phone.
 */
data class CloudMissingList(val files: List<CloudSyncMissing>, val folderGone: Boolean = false, val space: String? = null, val group: String? = null, val removed: Boolean = false)
/** What an answer did: the files it was [applied] to, and how many of the files shown still wait ([left]). */
data class CloudMissingResult(val applied: List<CloudSyncMissing>, val left: Int)
/**
 * What a choice did: [resolved] files are settled, [applied] of them by this choice itself (the others needed none any
 * more); [left] changed since the choice was offered, or are open in an editor, and still wait for one.
 */
data class CloudResolveResult(val resolved: List<String>, val left: List<String>, val applied: List<String> = emptyList())
/** A cloud file without its content, for the Files tab. */
data class CloudListedFile(val id: String, val path: String, val revision: Int, val deleted: Boolean)
/**
 * Both versions of a file changed in two places, as they are now. [conflict] is what was read, and so what a choice is
 * for. A side's text is null when that side deleted the file, and for a file that is not a note or is too long to show
 * here: then only its size is known. [lines]: the two texts compared, or null when one is missing or they are too long
 * to compare line by line. [phoneSaved] in milliseconds, [cloudSaved] as the cloud gives it.
 */
class CloudComparison(val conflict: CloudSyncConflict, val phone: String?, val phoneSize: Long?, val phoneSaved: Long?,
    val cloud: String?, val cloudSize: Long?, val cloudSaved: String?, val lines: List<CloudVersionDiff.Line>?)

object CloudSyncManager {
    private val mutex = Mutex()
    private val pauseRequested = AtomicBoolean(false)
    private val editors = mutableMapOf<String, Int>()
    private val changed = MutableStateFlow(0L)
    val changes = changed.asStateFlow()
    private val uploaded = MutableStateFlow(emptySet<String>())
    /** Cloud paths the last sync stored, for the "Sealed" stamp on a new card. */
    val lastUploaded = uploaded.asStateFlow()
    private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    private const val PERIODIC = "jotdrop-cloud-periodic"
    private const val IMMEDIATE = "jotdrop-cloud-now"
    private const val OLD_UPLOAD = "An unfinished encrypted upload from a previously chosen local vault is waiting. Tap \"Keep old upload as a local copy\" first; nothing is lost."

    private fun document(uri: Uri): String = DocumentsContract.getDocumentId(uri)
    fun openEditor(uri: Uri) = synchronized(editors) { val id = document(uri); editors[id] = (editors[id] ?: 0) + 1 }
    fun closeEditor(uri: Uri) = synchronized(editors) { val id = document(uri); if ((editors[id] ?: 0) <= 1) editors.remove(id) else editors[id] = editors.getValue(id) - 1 }
    fun isEditing(uri: Uri): Boolean = synchronized(editors) { editors.containsKey(document(uri)) }
    private fun anyEditorOpen(): Boolean = synchronized(editors) { editors.isNotEmpty() }

    fun client(context: Context): CloudClient? = CloudPreviewStore(context).credentials()?.let(::CloudClient)

    /**
     * The plan's maximum per file from the last sync, so Attach file and Share to JotDrop refuse a file that would
     * never reach the cloud. Null when cloud sync is off or has not run yet: then the file is simply attached.
     */
    fun attachLimit(context: Context): Long? {
        val store = CloudPreviewStore(context)
        val settings = store.settings()
        if (!settings.optBoolean("enabled") || store.credentials() == null) return null
        return settings.optLong("maxFileBytes").takeIf { it > 0 }
    }

    fun status(context: Context): CloudSyncStatus {
        val store = CloudPreviewStore(context)
        val credentials = store.credentials()
        val settings = store.settings()
        val enabled = settings.optBoolean("enabled") && credentials != null
        return CloudSyncStatus(credentials != null, enabled,
            credentials?.url.orEmpty(), credentials?.vaultId.orEmpty(), Storage.getVaultUri(context)?.toString(),
            settings.optString("lastSynced").takeIf { it.isNotBlank() }, settings.optString("message", "Cloud sync is off. Local notes remain available."), settings.optInt("conflicts"),
            credentials != null && runCatching { oldUploadScopes(store, CloudClient(credentials), CloudVaultAdapter.binding(context)).isNotEmpty() }.getOrDefault(false),
            settings.optJSONArray("conflictPaths")?.let { paths -> List(paths.length()) { paths.getString(it) } }.orEmpty(), storedPlan(settings), storedConflicts(settings),
            if (enabled) runCatching { storedMissing(store, settings) }.getOrDefault(emptyList()) else emptyList())
    }

    private fun storedConflicts(settings: JSONObject): List<CloudSyncConflict> = settings.optJSONArray("conflictFiles")?.let { files ->
        List(files.length()) { index -> files.getJSONObject(index).let { CloudSyncConflict(it.getString("path"), it.getInt("revision"), it.getBoolean("cloudDeleted"), it.getBoolean("onPhone")) } }
    }.orEmpty()

    private fun missingJson(files: List<CloudSyncMissing>): JSONArray = JSONArray(files.map { JSONObject().put("path", it.path).put("revision", it.revision) })
    private fun missingOf(files: JSONArray?): List<CloudSyncMissing> = files?.let { List(it.length()) { index -> it.getJSONObject(index).let { file -> CloudSyncMissing(file.getString("path"), file.getInt("revision")) } } }.orEmpty()

    private fun baseJson(base: CloudSyncBase): JSONObject = JSONObject().put("revision", base.revision).put("hash", base.hash).put("deleted", base.deleted)
    private fun baseOf(json: JSONObject): CloudSyncBase = CloudSyncBase(json.getInt("revision"), json.getString("hash"), json.getBoolean("deleted"))

    /**
     * The conflicts the last sync of a folder left after comparing them ([CloudSyncReport.waiting]), kept with the
     * shared state of that folder and passed on to its next sync, which then does not compare them again while nothing
     * changed. Only what this version of the app compared counts. The list only saves work: one that cannot be read is
     * no list, and every conflict is compared again.
     */
    private fun waitingOf(state: JSONObject): List<CloudSyncWaiting> {
        val saved = state.optJSONObject("waiting") ?: return emptyList()
        return runCatching {
            val files = saved.getJSONArray("files")
            CloudSyncEngine.waitingFor(BuildConfig.VERSION_CODE, saved.getInt("app"), List(files.length()) { index ->
                files.getJSONObject(index).let { CloudSyncWaiting(it.getString("path"), baseOf(it.getJSONObject("cloud")), it.text("phone"), it.optJSONObject("base")?.let(::baseOf)) }
            })
        }.getOrDefault(emptyList())
    }

    private fun keepWaiting(state: JSONObject, files: List<CloudSyncWaiting>) {
        if (files.isEmpty()) { state.remove("waiting"); return }
        state.put("waiting", JSONObject().put("app", BuildConfig.VERSION_CODE).put("files", JSONArray(files.map { file ->
            JSONObject().put("path", file.path).put("cloud", baseJson(file.cloud)).apply {
                file.phoneHash?.let { put("phone", it) }
                file.base?.let { put("base", baseJson(it)) }
            }
        })))
    }

    /**
     * The files that wait for an answer as the last sync left them: the own notes first, then each shared group that is
     * on this phone. Each has two questions at most: files gone from this phone, and files deleted in the cloud.
     */
    private fun storedMissing(store: CloudPreviewStore, settings: JSONObject): List<CloudMissingList> {
        val own = missingOf(settings.optJSONArray("missingFiles")).takeIf { it.isNotEmpty() }?.let { CloudMissingList(it, settings.optBoolean("missingFolder")) }
        val ownRemoved = missingOf(settings.optJSONArray("removedFiles")).takeIf { it.isNotEmpty() }?.let { CloudMissingList(it, removed = true) }
        val spaces = store.spaces()
        return listOfNotNull(own, ownRemoved) + spaces.keys().asSequence().toList().flatMap { id ->
            val space = spaces.optJSONObject(id)?.takeIf { it.optString("key").isNotEmpty() && !it.optBoolean("gone") && !it.optBoolean("frozen") }
            val name = space?.optString("name").orEmpty()
            listOfNotNull(missingOf(space?.optJSONArray("missing")).takeIf { it.isNotEmpty() }?.let { CloudMissingList(it, space = id, group = name) },
                missingOf(space?.optJSONArray("removed")).takeIf { it.isNotEmpty() }?.let { CloudMissingList(it, space = id, group = name, removed = true) })
        }
    }

    /**
     * The files gone from this phone that the last sync left in the cloud, for the card in the notes list: only while
     * this phone syncs, because an answer runs as a sync.
     */
    fun missing(context: Context): List<CloudMissingList> {
        val store = CloudPreviewStore(context)
        val settings = store.settings()
        return if (settings.optBoolean("enabled") && store.credentials() != null) storedMissing(store, settings) else emptyList()
    }

    /**
     * The person's answer on its way through one sync. The sync of that folder (the own notes or the group) says what
     * became of it: the paths it was [applied] to, and the files that wait when that sync is done ([waiting]).
     */
    private class MissingAnswer(val space: String?, val shown: List<CloudSyncMissing>, val restore: Boolean, val removed: Boolean) {
        var applied: Set<String>? = null
        var waiting: List<CloudSyncMissing> = emptyList()
        /** The files of the answer's question that wait after this engine run. */
        fun left(report: CloudSyncReport): List<CloudSyncMissing> = (if (removed) report.removed else report.missing).toList()
        /** [report]: the engine run that carried the answer. A choice that ended as a conflict was not applied. */
        fun took(report: CloudSyncReport) { applied = report.decidedPaths.toSet() - report.conflictPaths.toSet(); waiting = left(report) }
    }

    /**
     * The person's answer for files a sync left in the cloud ([missing]): put them back on this phone, or delete them
     * in the cloud too. It is for the files [shown] to the person, and of those only for the ones the last sync still
     * asked about ([CloudMissing.answers]). The answer runs as a sync, so everything a sync guards holds here too.
     * The same for files deleted in the cloud that a sync left on this phone ([CloudMissingList.removed]): put them
     * back in the cloud, or remove them here too ([CloudMissing.removedAnswers]).
     */
    suspend fun answerMissing(context: Context, shown: CloudMissingList, restore: Boolean): CloudMissingResult {
        val answer = MissingAnswer(shown.space, shown.files, restore, shown.removed)
        syncWith(context, true, emptyMap(), answer)
            ?: throw CloudSyncException(withContext(Dispatchers.IO) { CloudPreviewStore(context).settings().optString("message", "Sync is on hold on this phone.") })
        // A group that did not sync says so in the log only; part of the answer can be done already.
        val applied = answer.applied ?: throw CloudSyncException("This did not finish. Sync again to see what is left to do.")
        // Of what the person saw, a file still waits when the question still names it: also with another deletion, for
        // a file that came back in the cloud and was deleted there again.
        val waiting = answer.waiting.map { it.path }.toSet()
        return CloudMissingResult(shown.files.filter { it.path in applied }, shown.files.count { it.path in waiting })
    }

    /** plan.sync as the last sync saw it, for the line on the board; null when sync is off or everything syncs. */
    fun syncPlan(context: Context): CloudSyncPlan? {
        val store = CloudPreviewStore(context)
        val settings = store.settings()
        return if (settings.optBoolean("enabled") && store.credentials() != null) storedPlan(settings) else null
    }

    private fun JSONObject.text(name: String): String? = if (isNull(name)) null else optString(name).takeIf { it.isNotEmpty() }

    /** plan.sync from a /status answer; anything unknown reads as "everything syncs". */
    internal fun syncPlanOf(status: JSONObject?): CloudSyncPlan? {
        val sync = status?.optJSONObject("plan")?.optJSONObject("sync") ?: return null
        return CloudSyncHold.plan(if (sync.isNull("limit")) null else sync.optInt("limit"), sync.text("state"), sync.text("pauseAt"), sync.text("thisDevice"), sync.text("changeAt"))
    }

    private fun storedPlan(settings: JSONObject): CloudSyncPlan? {
        val saved = settings.optJSONObject("syncPlan") ?: return null
        val devices = saved.optJSONArray("goingOnHold")
        val going = (0 until (devices?.length() ?: 0)).mapNotNull { index -> devices?.optJSONObject(index)?.let { CloudHoldDevice(it.optString("name"), it.text("app"), it.optBoolean("here")) } }
        return CloudSyncHold.plan(if (saved.isNull("limit")) null else saved.optInt("limit"), saved.text("state"), saved.text("pauseAt"), saved.text("thisDevice"), saved.text("changeAt"), going)
    }

    private fun keepPlan(settings: JSONObject, plan: CloudSyncPlan?) {
        if (plan == null) { settings.remove("syncPlan"); settings.remove("holdCheckedAt"); return }
        settings.put("syncPlan", JSONObject().put("limit", plan.limit ?: JSONObject.NULL).put("state", plan.state).put("pauseAt", plan.pauseAt ?: JSONObject.NULL)
            .put("thisDevice", plan.thisDevice).put("changeAt", plan.changeAt ?: JSONObject.NULL)
            .put("goingOnHold", JSONArray(plan.goingOnHold.map { JSONObject().put("name", it.name).put("app", it.app ?: JSONObject.NULL).put("here", it.here) })))
        if (!CloudSyncHold.onHold(plan)) settings.remove("holdCheckedAt")
    }

    /** During the grace: the devices that go on hold when the pause starts, for the notice on the board. */
    private fun goingOnHold(client: CloudClient): List<CloudHoldDevice> = try {
        val devices = client.devices().getJSONArray("devices")
        (0 until devices.length()).map(devices::getJSONObject).filter { !it.optBoolean("revoked") && !it.optBoolean("syncing", true) }
            .map { CloudHoldDevice(it.optString("name"), it.text("app"), it.optString("id") == client.credentials.deviceId) }
    } catch (error: Exception) {
        if (error is CancellationException) throw error
        emptyList()
    }

    private fun holdMessage(limit: Int?): String = "Sync is on hold on this phone. " +
        (if (limit != null) "Your plan syncs $limit devices, and this phone is not one of them. " else "") +
        "Changes you make here stay on this phone and go up once it syncs again. Choose your devices under Devices."

    /** This phone is on hold: say so once, and remember when the cloud was last asked. */
    private fun hold(store: CloudPreviewStore, settings: JSONObject, plan: CloudSyncPlan) {
        keepPlan(settings, plan)
        settings.put("holdCheckedAt", System.currentTimeMillis()).put("message", holdMessage(plan.limit))
        store.saveSettings(settings)
        changed.value++
    }

    /** Uploads this device started for a previously chosen local vault; they block enabling and disconnecting. */
    private fun oldUploadScopes(store: CloudPreviewStore, client: CloudClient, binding: String?): Set<String> =
        store.uploadScopes(client.credentials.deviceId) - setOfNotNull(binding?.let { scope(client, it) })

    /** Keeps those uploads as local recovery copies in the current vault, so nothing is lost and sync can continue. */
    suspend fun recoverOldUploads(context: Context) = serialized {
        val store = CloudPreviewStore(context)
        val client = client(context) ?: throw CloudSyncException("Pair this device first")
        val adapter = try { CloudVaultAdapter(context, allowOtherSync = true) } catch (error: IllegalArgumentException) {
            throw CloudSyncException(error.message ?: "Choose a local vault in Settings first")
        } catch (error: IllegalStateException) {
            throw CloudSyncException(error.message ?: "Choose a local vault in Settings first")
        }
        for (scope in oldUploadScopes(store, client, adapter.binding)) {
            val prepared = store.upload(scope, client.credentials.deviceId) ?: continue
            val file = try { client.preparedManifest(prepared) } catch (_: Exception) {
                throw CloudSyncException("An old encrypted upload cannot be opened with this device's keys. It was kept.")
            }
            // A large v2 file is not inside its upload; it is still in that local vault.
            file.bytes?.let { adapter.recoverUpload(file.path, it) }
            // The server may have dropped the unfinished upload already; the local copy is what matters.
            try { client.discardWrite(prepared) } catch (_: Exception) {}
            store.clearUpload(scope, client.credentials.deviceId)
        }
        store.saveSettings(store.settings().put("message", "The old upload was saved as a .cloud-recovery copy in this vault. You can enable sync or disconnect now."))
        changed.value++
    }

    private suspend fun <T> serialized(block: suspend () -> T): T = withContext(Dispatchers.IO) { mutex.withLock { block() } }

    suspend fun connect(context: Context, pairingCode: String) = serialized {
        val store = CloudPreviewStore(context)
        check(store.credentials() == null) { "Disconnect the current workspace before pairing another one" }
        val claimed = try { CloudClient.claim(pairingCode.trim()) } catch (_: Exception) {
            throw CloudSyncException("Pairing failed. Check the HTTPS server and use a fresh, unused pairing code.")
        }
        store.saveCredentials(claimed.credentials)
        store.saveSettings(JSONObject().put("enabled", false).put("message", "Device paired. Enable sync only for a vault without another sync system."))
        CloudStartOverNotice.learn(context, null)
    }

    /**
     * Saves a connection made by signing in, the same way as a claimed pairing code. [own]: the key of this cloud was
     * made on this phone just now (a new account, or starting over here), so sending this phone's notes to it needs no question.
     */
    suspend fun connectAccount(context: Context, client: CloudClient, own: Boolean = false) = serialized {
        val store = CloudPreviewStore(context)
        check(store.credentials() == null) { "Disconnect the current workspace before signing in to another one" }
        store.saveCredentials(client.credentials)
        store.saveSettings(JSONObject().put("enabled", false).put("message", "Signed in. Enable sync only for a vault without another sync system."))
        if (own) store.clearNotesCloud()
        CloudStartOverNotice.learn(context, null)
        changed.value++
    }

    /** True when the synced note and attachment folders hold no files yet, so turning sync on can only bring files in. */
    suspend fun localFolderEmpty(context: Context): Boolean = serialized { runCatching { CloudVaultAdapter(context).list().isEmpty() }.getOrDefault(false) }

    private fun belongsElsewhere(store: CloudPreviewStore, client: CloudClient, binding: String, files: Int): Boolean {
        val known = store.notesCloud()
        return CloudStartOver.otherCloud(known?.optString("vaultId"), known?.optString("binding"), client.credentials.vaultId, binding, files)
    }

    /**
     * The local folders hold notes of another cloud than the one this phone is signed in to: a cloud that was started
     * over, or another account. Then nothing goes up before the person says so ([setEnabled] with `upload`). Null when
     * there is nothing to ask. The day comes from the server; when it cannot be asked, the question names no day.
     */
    suspend fun otherCloud(context: Context): CloudOtherCloud? = withContext(Dispatchers.IO) {
        val client = client(context) ?: return@withContext null
        val adapter = runCatching { CloudVaultAdapter(context) }.getOrNull() ?: return@withContext null
        val files = runCatching { adapter.list().size }.getOrDefault(0)
        if (!belongsElsewhere(CloudPreviewStore(context), client, adapter.binding, files)) return@withContext null
        CloudOtherCloud(try { CloudAccount.accountInfo(client)?.restartedAt } catch (error: CancellationException) { throw error } catch (_: Exception) { null })
    }

    /** [upload]: the person chose "Upload my notes" for a cloud these folders did not sync with before ([otherCloud]). */
    suspend fun setEnabled(context: Context, enabled: Boolean, upload: Boolean = false) {
        if (!enabled) { pauseRequested.set(true); cancel(context) }
        serialized {
        val store = CloudPreviewStore(context)
        val settings = store.settings()
        if (enabled) {
            pauseRequested.set(false)
            val client = requireNotNull(client(context)) { "Pair this device first" }
            var files = 0
            val adapter = try {
                CloudVaultAdapter(context).also { files = it.list().size }
            } catch (error: IllegalStateException) {
                throw CloudSyncException(error.message ?: "Local vault validation failed; no files were changed.")
            } catch (error: IllegalArgumentException) {
                throw CloudSyncException(error.message ?: "Choose safe, non-overlapping local note and attachment folders.")
            }
            if (store.hasUploads(client.credentials.deviceId) && store.upload(scope(client, adapter.binding), client.credentials.deviceId) == null) {
                throw CloudSyncException(OLD_UPLOAD)
            }
            if (!upload && belongsElsewhere(store, client, adapter.binding, files)) throw CloudSyncException("The notes on this phone belong to another cloud. Turn on automatic sync on the JotDrop Cloud screen and choose there whether they go up.")
            // From here on these folders belong to this cloud.
            store.saveNotesCloud(client.credentials.vaultId, adapter.binding)
            // Another folder may have a register of its own: it goes into this cloud's list before anything mirrors over it.
            LabelList.adopt(context, client.credentials)
            settings.put("binding", adapter.binding)
        }
        // Sync starts again, perhaps for another folder: the card of an earlier sync goes, and the next sync says what waits.
        // The question itself stays, with the shared state of its folder (syncWith): turning sync off and on does not answer it.
        settings.remove("missingFiles")
        settings.remove("missingFolder")
        settings.remove("removedFiles")
        settings.put("enabled", enabled).put("message", if (enabled) "Ready to sync. Offline changes stay in your local vault until the next successful sync." else "Cloud sync paused. Local notes were kept.")
        store.saveSettings(settings)
        if (enabled) {
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.UPDATE,
                PeriodicWorkRequestBuilder<CloudSyncWorker>(15, TimeUnit.MINUTES).setConstraints(network).build())
            request(context)
        } else cancel(context)
        }
    }

    /** A note changed outside the open screens, such as a tick on the home screen. */
    fun notifyNotesChanged() { changed.value++ }

    /** [check]: the app just opened, so a phone on hold asks the cloud again (otherwise at most every 30 minutes). */
    fun request(context: Context, check: Boolean = false) {
        try {
            WorkManager.getInstance(context).enqueueUniqueWork(IMMEDIATE, ExistingWorkPolicy.KEEP,
                OneTimeWorkRequestBuilder<CloudSyncWorker>().setConstraints(network).setInputData(Data.Builder().putBoolean(CloudSyncWorker.CHECK, check).build()).build())
        } catch (_: Exception) {
            // Scheduling must never turn an already saved/moved note into a failed storage write.
            Log.w("JotDropCloud", "Could not schedule cloud sync; manual and periodic sync remain available")
        }
    }

    private fun cancel(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC)
        WorkManager.getInstance(context).cancelUniqueWork(IMMEDIATE)
    }

    /**
     * Stops sync and forgets the keys; the notes stay. With [signOut] (the Disconnect button) the phone then also leaves the
     * cloud's device list, after it is disconnected here, so a lost connection never keeps it half signed out (ontwerp A6, part 4, point 5).
     * Returns what happened, for the person; without [signOut] that is [message].
     */
    suspend fun disconnect(context: Context, message: String = "Disconnected. Local notes, conflicts and recovery copies were kept.", signOut: Boolean = false): String {
        pauseRequested.set(true)
        cancel(context)
        return serialized {
        val store = CloudPreviewStore(context)
        val client = client(context)
        if (client != null && store.hasUploads(client.credentials.deviceId)) {
            val adapter = CloudVaultAdapter(context)
            val scope = scope(client, adapter.binding)
            val prepared = store.upload(scope, client.credentials.deviceId) ?: throw CloudSyncException(OLD_UPLOAD)
            val file = client.preparedManifest(prepared)
            // A large v2 file is not inside its upload; it is still in this vault.
            file.bytes?.let { adapter.recoverUpload(file.path, it) }
            store.clearUpload(scope, client.credentials.deviceId)
            if (store.hasUploads(client.credentials.deviceId)) throw CloudSyncException(OLD_UPLOAD)
        }
        val settings = store.settings().put("enabled", false).put("message", message)
        store.saveSettings(settings)
        // A phone that synced before the cloud of its folders was kept: remember it now, for the next sign-in.
        if (client != null && store.notesCloud() == null) settings.optString("binding").takeIf { it.isNotEmpty() }?.let { store.saveNotesCloud(client.credentials.vaultId, it) }
        store.disconnect()
        // The cloud's label list leaves with it; the register keeps the labels (signed in again, they go in soft).
        client?.let { LabelList.forget(store, it.credentials) }
        CloudStartOverNotice.learn(context, null)
        cancel(context)
        if (!signOut || client == null) return@serialized message
        val left = try {
            client.signOut(); "This phone is off the cloud's device list."
        } catch (error: CloudRequestException) {
            when (error.status) {
                401 -> "This phone was already signed out of the cloud."
                // An older server answers 409 for the last device of a cloud with an account too.
                409 -> "This phone stays on the cloud's device list, because the cloud keeps its last device."
                else -> null
            }
        } catch (_: Exception) { null }
        val said = (left ?: "The cloud could not be reached, so this phone may still be on its device list. Remove it there from another device.") +
            " Local notes, conflicts and recovery copies were kept."
        store.saveSettings(settings.put("message", "Disconnected. $said"))
        said
        }
    }

    private fun scope(client: CloudClient, binding: String): String = CloudSyncEngine.hash((client.credentials.url + "\n" + client.credentials.vaultId + "\n" + client.credentials.vaultKey + "\n" + binding).toByteArray(Charsets.UTF_8))

    // The cloud index belongs to the cloud, not to a local folder: the sync and the Files tab share it.
    private fun indexScope(client: CloudClient): String = scope(client, "\u0000cloud index")
    private fun loadIndex(store: CloudPreviewStore, client: CloudClient): CloudRemoteIndex {
        val json = store.syncState(indexScope(client)) ?: return CloudRemoteIndex()
        val index = CloudRemoteIndex(json.getLong("cursor"))
        val objects = json.getJSONObject("objects")
        for (id in objects.keys()) objects.getJSONObject(id).let { index.objects[id] = CloudIndexedFile(it.getString("path"), it.getInt("revision"), it.getBoolean("deleted"), it.getString("hash"), it.optBoolean("bad"), it.optBoolean("byHand")) }
        val pending = json.getJSONObject("pending")
        for (id in pending.keys()) index.pending[id] = pending.getInt(id)
        return index
    }
    private fun saveIndex(store: CloudPreviewStore, client: CloudClient, index: CloudRemoteIndex) {
        val objects = JSONObject()
        for ((id, file) in index.objects) objects.put(id, JSONObject().put("path", file.path).put("revision", file.revision).put("deleted", file.deleted).put("hash", file.hash).apply { if (file.bad) put("bad", true); if (file.byHand) put("byHand", true) })
        val pending = JSONObject()
        for ((id, revision) in index.pending) pending.put(id, revision)
        store.saveSyncState(indexScope(client), JSONObject().put("cursor", index.cursor).put("objects", objects).put("pending", pending))
    }
    // Each local file's hash by size and time, so a sync reads only changed files; losing it only costs one full read.
    private fun loadSeen(store: CloudPreviewStore, scope: String): MutableMap<String, CloudSeenFile> {
        val json = store.syncState("$scope-seen") ?: return mutableMapOf()
        return json.keys().asSequence().associateWithTo(mutableMapOf()) { path -> json.getJSONObject(path).let { CloudSeenFile(it.getLong("size"), it.getLong("modified"), it.getString("hash")) } }
    }
    private fun saveSeen(store: CloudPreviewStore, scope: String, seen: Map<String, CloudSeenFile>) {
        val json = JSONObject()
        for ((path, file) in seen) json.put(path, JSONObject().put("size", file.size).put("modified", file.modified).put("hash", file.hash))
        store.saveSyncState("$scope-seen", json)
    }

    /** The cloud's files without their content, from the index the sync keeps: only new changes are read. */
    suspend fun cloudFiles(context: Context): List<CloudListedFile> = serialized {
        val coroutine = currentCoroutineContext()
        val store = CloudPreviewStore(context)
        val client = client(context) ?: throw CloudSyncException("Pair this device first")
        val index = loadIndex(store, client)
        CloudSyncEngine.remoteFiles(index, client::changes, client::manifestOrNull, client::readPieces, { coroutine.ensureActive() }, { saveIndex(store, client, index) })
        index.objects.map { (id, file) -> CloudListedFile(id, file.path, file.revision, file.deleted) }
    }

    /** [source]: the file just prepared. After a restart, the local file finishes a large v2 upload if it is still the same. */
    private fun finishUpload(store: CloudPreviewStore, scope: String, client: CloudClient, state: JSONObject, checkActive: () -> Unit,
        source: ByteArray? = null, local: (String) -> ByteArray = { error("No local file") }, holder: String = client.credentials.deviceId): CloudSyncObject? {
        val prepared = store.upload(scope, holder) ?: return null
        val file = client.preparedManifest(prepared)
        val bytes = file.bytes ?: source ?: runCatching { local(file.path) }.getOrNull()?.takeIf { CloudSyncEngine.hash(it) == file.hash }
        val revision = try { client.commitWrite(prepared, bytes, checkActive) } catch (_: CloudSourceMissingException) {
            // Changed since: the cloud did not get it, and the file here is newer; the sync takes it from here.
            store.clearUpload(scope, holder)
            return null
        }
        val saved = CloudSyncObject(file.path, bytes ?: ByteArray(0), revision, hash = file.hash)
        val tracked = JSONObject((state.optJSONObject("tracked") ?: JSONObject()).toString())
        val previous = tracked.optJSONObject(saved.path)
        if (previous == null || previous.getInt("revision") < saved.revision) {
            tracked.put(saved.path, JSONObject().put("revision", saved.revision).put("hash", saved.hash).put("deleted", false))
        } else if (previous.getInt("revision") == saved.revision) {
            check(!previous.getBoolean("deleted") && previous.getString("hash") == saved.hash) { "Upload receipt differs from the saved baseline" }
        }
        // The baseline must survive a restart before the exact encrypted snapshot may be removed.
        val next = JSONObject(state.toString()).put("tracked", tracked)
        store.saveSyncState(scope, next)
        state.put("tracked", tracked)
        store.clearUpload(scope, holder)
        return saved
    }

    private fun writeUpload(store: CloudPreviewStore, scope: String, client: CloudClient, state: JSONObject,
        path: String, bytes: ByteArray, baseRevision: Int, checkActive: () -> Unit, holder: String = client.credentials.deviceId): CloudSyncObject {
        checkActive()
        check(store.upload(scope, holder) == null) { "Resume the previous encrypted upload before saving another file" }
        store.saveUpload(scope, holder, client.prepareWrite(path, bytes, baseRevision))
        return requireNotNull(finishUpload(store, scope, client, state, checkActive, bytes, holder = holder))
    }

    /**
     * The files changed in two places as the last sync left them, for the notes list: only while this phone syncs,
     * because a choice runs as a sync. Without that a conflict copy is a file like any other.
     * [paused]: also while sync is paused on a paired phone. No choice can be made then, but what the last sync left
     * still waits: such a copy is not an extra one (#175), and comes back when it is thrown away.
     */
    fun conflicts(context: Context, paused: Boolean = false): List<CloudSyncConflict> {
        val store = CloudPreviewStore(context)
        val settings = store.settings()
        return if ((paused || settings.optBoolean("enabled")) && store.credentials() != null) storedConflicts(settings) else emptyList()
    }

    /**
     * Whether what [conflicts] gives is what the folders show. False from the moment a sync starts to compare until it
     * has saved what it left: a sync that is cut off in between (no connection, a pause, the app killed) has written its
     * copies and saved nothing, so until the next sync ends a copy it wrote must not be taken for an extra one (#175).
     * A phone that is not paired has no sync that could leave anything.
     */
    fun conflictsKnown(context: Context): Boolean {
        val store = CloudPreviewStore(context)
        return store.credentials() == null || !store.settings().optBoolean("conflictsUnknown")
    }

    /**
     * The conflict a conflict copy's file stands for: its note is among [waiting], for the cloud version this copy holds.
     * Null for any other file: a group's copy, and an older copy of a note that waits on a newer version by now.
     */
    fun conflictOfCopy(context: Context, copy: Uri, waiting: List<CloudSyncConflict>): CloudSyncConflict? {
        if (waiting.isEmpty()) return null
        val path = CloudListLinks.cloudPath(context, copy, allowPreserved = true) ?: return null
        return CloudSyncEngine.conflictOf(path, waiting)
    }

    /**
     * Both versions of [path] as they are now, read for the comparison. The choice made there is for the cloud version
     * read here and, where the text of this phone's file was read too, for that text.
     */
    suspend fun compare(context: Context, path: String): CloudComparison = withContext(Dispatchers.IO) {
        require(!CloudSyncEngine.isSpacePath(CloudSyncEngine.path(path))) { "A shared group's note is not compared here" }
        val client = client(context) ?: throw CloudSyncException("Pair this device first")
        // Text only for a note, and up to the size that also merges; anything else is told by its size, without reading it into memory.
        val shown = if (path.startsWith("notes/")) CloudSyncEngine.MERGE_BYTES else 0
        val here = CloudVaultAdapter(context).current(path, shown)
        val id = CloudCrypto.objectId(client.credentials.vaultKey, path)
        val manifest = client.manifestOrNull(id) ?: throw CloudSyncException("${path.substringAfterLast('/')} is no longer in the cloud. Sync again.")
        // Only for the line that says when the cloud got this version: without it the comparison still shows.
        val saved = runCatching {
            val versions = client.history(id).getJSONArray("versions")
            (0 until versions.length()).map(versions::getJSONObject).firstOrNull { it.optInt("revision") == manifest.revision }?.text("updatedAt")
        }.getOrNull()
        val mine = here?.bytes?.takeIf { shown > 0 }
        val theirs = if (shown == 0 || manifest.deleted || manifest.size > shown) null else client.readPieces(manifest)
        val phone = mine?.let { String(it, Charsets.UTF_8) }
        val cloud = theirs?.let { String(it, Charsets.UTF_8) }
        CloudComparison(CloudSyncConflict(path, manifest.revision, manifest.deleted, here != null, mine?.let(CloudSyncEngine::hash)), phone, here?.size, here?.saved?.takeIf { it > 0 },
            cloud, manifest.size.toLong().takeIf { !manifest.deleted }, saved, if (phone != null && cloud != null) CloudVersionDiff.lines(phone, cloud) else null)
    }

    /**
     * The person's choice for files changed in two places, each as the last sync or the comparison showed it: this
     * phone's version, the cloud's, or both. One file, or all of them at once ("Resolve all"). The choice runs as a
     * sync, so everything a sync guards holds here too. A file that is in no conflict (any more) only loses its copies.
     */
    suspend fun resolve(context: Context, conflicts: List<CloudSyncConflict>, choice: CloudSyncChoice): CloudResolveResult {
        // Comparing looks in the own cloud; choosing a side for a group's note there would remove it for everyone.
        for (conflict in conflicts) require(!CloudSyncEngine.isSpacePath(CloudSyncEngine.path(conflict.path))) { "A shared group's note is not compared here" }
        val report = syncWith(context, true, conflicts.associate { it.path to CloudSyncDecision(choice, it.revision, it.onPhone, it.phoneHash) })
            ?: throw CloudSyncException(withContext(Dispatchers.IO) { CloudPreviewStore(context).settings().optString("message", "Sync is on hold on this phone.") })
        val (left, resolved) = conflicts.map { it.path }.distinct().partition { it in report.conflictPaths }
        return CloudResolveResult(resolved, left, resolved.filter { it in report.decidedPaths })
    }

    /**
     * Mail to JotDrop: opens waiting sealed mail with the key derived from the vault key, writes the note and its
     * attachments as local files for the normal sync to upload, and deletes an item only once every file of it is
     * confirmed in the cloud (present in the engine's tracked state). One bad mail never stops the sync.
     */
    private fun convertMail(client: CloudClient, adapter: CloudVaultAdapter, mail: JSONObject?, tracked: Map<String, CloudSyncBase>, checkActive: () -> Unit): Int {
        if (mail == null || !mail.optBoolean("enabled") || mail.optInt("pending") == 0) return 0
        val scalar = try { CloudMail.derivedScalar(client.credentials.vaultKey) } catch (error: Exception) { return 0 }
        val publicKey = mail.optString("publicKey")
        if (CloudMail.publicKey(scalar) != publicKey) {
            Log.w("JotDropCloud", "The mail key on the server does not match this vault; mail stays sealed")
            return 0
        }
        val items = try { client.call("/mail").getJSONArray("items") } catch (error: Exception) { return 0 }
        var saved = 0
        for (index in 0 until minOf(items.length(), 25)) {
            checkActive()
            try {
                val item = items.getJSONObject(index)
                val id = item.getString("id")
                require(id.matches(Regex("[0-9a-f-]{36}"))) { "Invalid mail item" }
                val uploaded = { path: String -> tracked[path]?.deleted == false }
                val detail = client.call("/mail/$id")
                val key = CloudMail.mailKey(scalar, publicKey, detail.getString("ephemeralKey"), id)
                val payload = JSONObject(String(CloudMail.openBody(key, client.credentials.vaultId, id, detail.getString("body")), Charsets.UTF_8))
                val attachments = payload.optJSONArray("attachments") ?: JSONArray()
                val names = (0 until attachments.length()).map { attachments.optJSONObject(it)?.optString("name") }
                val note = CloudMail.noteFor(payload.optString("subject"), payload.optString("from"), payload.optString("date"), payload.optString("text"), names, id, item.getString("receivedAt"))
                val paths = mutableListOf(note.path)
                note.attachments.forEachIndexed { n, name ->
                    val path = "attachments/$name"
                    paths += path
                    if (uploaded(path)) return@forEachIndexed
                    val sealed = client.call("/mail/$id/parts/$n").getString("sealed")
                    adapter.compareAndSet(path, null, CloudMail.openPart(key, client.credentials.vaultId, id, n, sealed))
                }
                if (!uploaded(note.path) && adapter.compareAndSet(note.path, null, note.content.toByteArray(Charsets.UTF_8))) saved++
                if (paths.all(uploaded)) client.call("/mail/$id", "DELETE")
            } catch (error: Exception) {
                if (error is CancellationException || error is CloudSyncException) throw error
                Log.i("JotDropCloud", "A waiting mail stays sealed for a later try: ${error.javaClass.simpleName}")
            }
        }
        return saved
    }

    /**
     * Every shared space in its own folder, with its own state. Nothing here may stop the own vault's sync: a 401 means
     * this space, not this device, and a member's bad file is left out. Runs inside the sync's lock.
     */
    private fun syncSpaces(context: Context, store: CloudPreviewStore, client: CloudClient, checkActive: () -> Unit, answer: MissingAnswer?): List<String> {
        val known = store.spaces()
        val items = try { CloudSpaces.list(client) } catch (error: Exception) {
            // No account on this cloud has no spaces; anything else leaves what is known as it is.
            Log.i("JotDropCloud", "Shared spaces not read: ${error.javaClass.simpleName}")
            return groupsSaid(store)
        }
        val listed = items.map { it.id }.toSet()
        for (item in items) {
            checkActive()
            try {
                val saved = known.optJSONObject(item.id)
                // Who is in it can change without a new note, so this is asked on every sync.
                val details = CloudSpaces.details(client, item.id)
                val savedKey = saved?.optString("key")?.takeIf { it.isNotEmpty() }
                val key = details.key ?: savedKey
                // Nothing to open yet, or read-only and not on this phone: put aside here, or replaced before this phone
                // had it. It is remembered without a key, so it stays out of sight and the 30-second look stops asking.
                // A group someone can still take over does show on a phone that never had it.
                if (key == null || details.unfinished || (item.frozen && savedKey == null && (saved != null || !details.canTakeOver))) {
                    known.put(item.id, (saved ?: JSONObject()).put("frozen", item.frozen).put("sequence", item.sequence).put("gone", false))
                    store.saveSpaces(known)
                    continue
                }
                // Back after losing access: what was thrown away here meanwhile must not read as a deletion for everyone.
                if (saved?.optBoolean("gone") == true && !item.frozen) {
                    val scope = scope(CloudSpaces.files(client, item.id, key), CloudVaultAdapter(context, spaceId = item.id).binding)
                    store.syncState(scope)?.let { state -> state.remove("tracked"); store.saveSyncState(scope, state) }
                }
                val next = (saved ?: JSONObject()).put("key", key).put("frozen", item.frozen).put("replacedBy", item.replacedBy.orEmpty()).put("sequence", item.sequence).put("gone", false)
                next.put("name", details.name.orEmpty()).put("owner", details.owner).put("others", JSONArray(details.members.filter { it.accountId != details.accountId }.map { it.name ?: "Someone" }))
                known.put(item.id, next)
                store.saveSpaces(known)
                if (item.frozen) rescueUnsent(context, store, client, item.id, key, checkActive)
                else {
                    // Many notes of the group gone from this phone: they stay in the group and wait, like the own notes.
                    // The same for many notes deleted in the group: they stay on this phone and wait.
                    val asked = missingOf(next.optJSONArray("missing"))
                    val askedRemoved = missingOf(next.optJSONArray("removed"))
                    val report = syncSpace(context, store, client, item.id, key, checkActive, asked, askedRemoved, answer?.takeIf { it.space == item.id })
                    if (report.missing != asked || report.removed != askedRemoved) {
                        next.put("missing", missingJson(report.missing)).put("removed", missingJson(report.removed))
                        store.saveSpaces(known)
                    }
                }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                Log.w("JotDropCloud", "Shared space not synced: ${error.javaClass.simpleName}")
                val saved = known.optJSONObject(item.id)
                if (error is CloudRequestException && error.status == 401 && saved != null) { known.put(item.id, saved.put("gone", true)); store.saveSpaces(known) }
            }
        }
        // Not in the list any more: nothing is removed here without asking.
        for (id in known.keys().asSequence().toList()) if (id !in listed) known.optJSONObject(id)?.let { if (it.optString("key").isEmpty()) known.remove(id) else known.put(id, it.put("gone", true)) }
        store.saveSpaces(known)
        changed.value++
        return groupsSaid(store)
    }

    /**
     * What the sync message says about each group whose missing notes wait for an answer, as stored (the same lists as
     * the cards): also for a group that did not sync this time, so the message never says "complete" above such a card.
     */
    private fun groupsSaid(store: CloudPreviewStore): List<String> = storedMissing(store, JSONObject()).mapNotNull { CloudMissing.words(it.files, "", "", group = it.group, removed = it.removed)?.status }

    /**
     * [asked]: the group's files the last sync left in the cloud; [askedRemoved]: the ones deleted in the group that it
     * left on this phone; [answer]: the person's answer for one of the two, when this sync carries one.
     */
    private fun syncSpace(context: Context, store: CloudPreviewStore, own: CloudClient, spaceId: String, spaceKey: String, checkActive: () -> Unit,
        asked: List<CloudSyncMissing>, askedRemoved: List<CloudSyncMissing>, answer: MissingAnswer?): CloudSyncReport {
        val client = CloudSpaces.files(own, spaceId, spaceKey)
        val initial = CloudVaultAdapter(context, spaceId = spaceId)
        val scope = scope(client, initial.binding)
        val state = store.syncState(scope) ?: JSONObject()
        val active = { checkActive(); initial.validateBinding() }
        // The folder itself is gone, whatever took it. That says nothing about the notes: starting over brings them back,
        // while reading it as deletions would remove them for everyone.
        if (!initial.hasFolder() && (state.has("tracked") || state.has("pending"))) {
            state.remove("tracked")
            state.remove("pending")
            store.saveSyncState(scope, state)
        }
        state.optJSONObject("pending")?.let { pending ->
            check(synchronized(Storage.cloudFileLock) { initial.verifyPending(pending.getString("path"), pending.optString("original").takeIf { it.isNotEmpty() }, pending.optString("replacement").takeIf { it.isNotEmpty() }) }) { "An interrupted local write in a shared space needs recovery." }
            state.remove("pending")
            store.saveSyncState(scope, state)
        }
        try { finishUpload(store, scope, client, state, active, local = initial::read, holder = spaceId) }
        catch (error: CloudRequestException) {
            if (error.status != 409) throw error
            val prepared = store.upload(scope, spaceId) ?: throw error
            val file = client.preparedManifest(prepared)
            (file.bytes ?: runCatching { initial.read(file.path) }.getOrNull()?.takeIf { CloudSyncEngine.hash(it) == file.hash })?.let { initial.recoverUpload(file.path, it) }
            store.clearUpload(scope, spaceId)
        }
        val adapter = CloudVaultAdapter(context, { path, original, replacement ->
            state.put("pending", JSONObject().put("path", path).put("original", original.orEmpty()).put("replacement", replacement.orEmpty()))
            store.saveSyncState(scope, state)
        }, { state.remove("pending"); store.saveSyncState(scope, state) }, spaceId = spaceId, checked = true)
        val tracked = mutableMapOf<String, CloudSyncBase>()
        val baseline = state.optJSONObject("tracked") ?: JSONObject()
        for (name in baseline.keys()) baseline.getJSONObject(name).let { tracked[name] = CloudSyncBase(it.getInt("revision"), it.getString("hash"), it.getBoolean("deleted")) }
        val index = loadIndex(store, client)
        val seen = loadSeen(store, scope)
        val maxFileBytes = minOf(client.maxFileBytes(), Runtime.getRuntime().maxMemory() / 4)
        // A file that does not open under the key, or a note where the attachments are, is someone else's mistake or malice.
        val manifest = { id: String -> try { client.manifestOrNull(id) } catch (error: Exception) { if (error is CloudRequestException || error is java.io.IOException) throw error else throw CloudBadFile() } }
        val remote = object : CloudSyncRemote {
            override fun list(): List<CloudSyncEntry> = CloudSyncEngine.remoteFiles(index, client::changes, manifest, client::readPieces, active, { saveIndex(store, client, index) }, skipBad = { it.startsWith("notes/attachments/") })
            override fun write(path: String, bytes: ByteArray, baseRevision: Int): CloudSyncObject {
                checkActive()
                val saved = writeUpload(store, scope, client, state, path, bytes, baseRevision, active, holder = spaceId)
                index.objects[CloudCrypto.objectId(client.credentials.vaultKey, path)] = CloudIndexedFile(path, saved.revision, false, CloudSyncEngine.hash(bytes))
                return saved
            }
            override fun delete(path: String, baseRevision: Int): CloudSyncObject {
                checkActive()
                val id = CloudCrypto.objectId(client.credentials.vaultKey, path)
                val current = client.readManifest(id)
                check(current.revision == baseRevision) { "Cloud changed during sync. Retry to compare both versions" }
                val deleted = CloudSyncObject(path, ByteArray(0), client.remove(id, baseRevision), true, current.hash)
                index.objects[id] = CloudIndexedFile(path, deleted.revision, true, current.hash)
                return deleted
            }
            override fun base(path: String, revision: Int): ByteArray? {
                checkActive()
                return try { client.read(CloudCrypto.objectId(client.credentials.vaultKey, path), revision).bytes }
                catch (error: Exception) { if (CloudSyncEngine.baseGone((error as? CloudRequestException)?.status, error is java.io.IOException, group = true)) null else throw error }
            }
        }
        // After the state above started over for a folder that is gone, nothing is shared any more and no answer counts.
        val choices = if (answer != null && !answer.removed) CloudMissing.answers(answer.shown, asked, tracked, answer.restore) else emptyMap()
        val answers = if (answer != null && answer.removed) CloudMissing.removedAnswers(answer.shown, askedRemoved, answer.restore) else emptyMap()
        // The group's conflicts the last sync left after comparing them: unchanged, they wait on without being compared again.
        val waited = waitingOf(state)
        return try {
            // A group whose folder is gone starts over above, so that is never said here; the open questions are.
            CloudSyncEngine.sync(remote, adapter, tracked, active, seen, maxFileBytes = maxFileBytes, decisions = choices, asked = asked, askedRemoved = askedRemoved, answers = answers, waiting = waited) { values ->
                val next = JSONObject()
                for ((path, base) in values) next.put(path, JSONObject().put("revision", base.revision).put("hash", base.hash).put("deleted", base.deleted))
                state.put("tracked", next)
                store.saveSyncState(scope, state)
                saveIndex(store, client, index)
            }.also { report ->
                answer?.took(report)
                if (report.waiting != waited) { keepWaiting(state, report.waiting); store.saveSyncState(scope, state) }
            }
        } finally { runCatching { saveIndex(store, client, index); saveSeen(store, scope, seen) } }
    }

    /**
     * A read-only space takes nothing more. What differs from the last synced state is copied to the own notes as an
     * ordinary note, once per version; nothing in the space's folder is moved, so a space that comes back loses nothing.
     */
    private fun rescueUnsent(context: Context, store: CloudPreviewStore, own: CloudClient, spaceId: String, spaceKey: String, checkActive: () -> Unit) {
        val initial = CloudVaultAdapter(context, spaceId = spaceId)
        val scope = scope(CloudSpaces.files(own, spaceId, spaceKey), initial.binding)
        val state = store.syncState(scope) ?: JSONObject()
        val baseline = state.optJSONObject("tracked") ?: JSONObject()
        val rescued = state.optJSONObject("rescued") ?: JSONObject()
        val vault = CloudVaultAdapter(context)
        val mine = vault.list()
        for (path in initial.list().keys) {
            checkActive()
            val bytes = initial.read(path)
            val hash = CloudSyncEngine.hash(bytes)
            if (baseline.optJSONObject(path)?.takeIf { !it.optBoolean("deleted") }?.optString("hash") == hash || rescued.optString(path) == hash) continue
            val name = path.substringAfterLast('/')
            val wanted = if (path.startsWith("notes/")) "notes/Not sent - $name" else "attachments/$name"
            val free = generateSequence(1) { it + 1 }.map { copy -> if (copy == 1) wanted else wanted.substringBeforeLast('.') + " $copy." + wanted.substringAfterLast('.') }.first { it !in mine }
            check(vault.compareAndSet(free, null, bytes)) { "Could not save an unsent change. It is still in the shared folder." }
            rescued.put(path, hash)
            state.put("rescued", rescued)
            store.saveSyncState(scope, state)
        }
    }

    /**
     * Live list links, right after a sync of the own notes: what guests ticked or added goes into the note, and the
     * note's own changes go to the link. Only a note that is in the cloud as it is here takes part (clean, and not
     * open in an editor); one still on its way up waits for the next round. One link's failure never stops the sync.
     * Returns true when a note changed, so the caller uploads it.
     */
    private fun checkListLinks(client: CloudClient, adapter: CloudVaultAdapter, tracked: Map<String, CloudSyncBase>, checkActive: () -> Unit): Boolean {
        val links = try { CloudListLinks.list(client) } catch (error: Exception) {
            if (error is CancellationException) throw error
            Log.i("JotDropCloud", "List links not read: ${error.javaClass.simpleName}")
            return false
        }
        listed.value = links
        var changed = false
        for (link in links) {
            checkActive()
            try {
                val path = link.path ?: continue
                if (link.key == null) continue
                val base = tracked[path]?.takeIf { !it.deleted && it.revision >= 1 } ?: continue
                val bytes = runCatching { adapter.read(path) }.getOrNull() ?: continue
                if (CloudSyncEngine.hash(bytes) != base.hash) continue
                val text = String(bytes, Charsets.UTF_8)
                val parts = CloudListLinks.splitNote(text)
                val result = CloudListLinks.sync(client, link, parts.body, base.revision, parts.title)
                if (result.noteChanged && adapter.compareAndSet(path, bytes, (parts.head + result.text).toByteArray(Charsets.UTF_8))) changed = true
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                Log.w("JotDropCloud", "List link check failed: ${error.javaClass.simpleName}")
            }
        }
        return changed
    }

    private val listed = MutableStateFlow(emptyList<CloudListLinks.Link>())
    /** The live list links as the last sync or the share screen saw them, for the question before a note goes to the trash. */
    val listLinks = listed.asStateFlow()
    fun rememberListLinks(links: List<CloudListLinks.Link>) { listed.value = links }

    /** The live list links on a note, as last seen. */
    fun listLinksOf(context: Context, note: Uri): List<CloudListLinks.Link> {
        val path = CloudListLinks.cloudPath(context, note) ?: return emptyList()
        return listed.value.filter { it.path == path }
    }

    /** Ends these links: the page says the link has ended, and the note stays as it is. */
    suspend fun endListLinks(context: Context, links: List<CloudListLinks.Link>) = withContext(Dispatchers.IO) {
        val client = client(context) ?: throw CloudSyncException("Sign in to JotDrop Cloud first.")
        for (link in links) CloudListLinks.remove(client, link.id)
        listed.value = listed.value.filter { known -> links.none { it.id == known.id } }
    }

    /** The cloud path and uploaded version of a note that is in the cloud as it is now, or null while a change is still on its way up. */
    fun uploadedNote(context: Context, note: Uri, text: String): Pair<String, Int>? {
        val store = CloudPreviewStore(context)
        val client = client(context) ?: return null
        val binding = store.settings().optString("binding").takeIf { it.isNotEmpty() } ?: return null
        val path = CloudListLinks.cloudPath(context, note) ?: return null
        val tracked = store.syncState(scope(client, binding))?.optJSONObject("tracked")?.optJSONObject(path) ?: return null
        if (tracked.optBoolean("deleted") || tracked.optInt("revision") < 1 || tracked.optString("hash") != CloudSyncEngine.hash(text.toByteArray(Charsets.UTF_8))) return null
        return path to tracked.getInt("revision")
    }

    /** While this runs no sync touches a space's folder or the list of spaces. */
    internal suspend fun <T> exclusive(block: suspend () -> T): T = serialized(block)

    /** Inside [exclusive]. What differs from the last synced state goes to the own notes, before the folder is removed. */
    internal fun rescueSpace(context: Context, spaceId: String, spaceKey: String) {
        val client = client(context) ?: throw CloudSyncException("Pair this device first")
        rescueUnsent(context, CloudPreviewStore(context), client, spaceId, spaceKey) {}
    }

    /**
     * Inside [exclusive]. A space leaves this phone: its folder, kept as own notes or not, and everything remembered about
     * it. A baseline left behind would read the missing notes as deleted here, and delete them for everyone on coming back.
     * What stays is an entry without a key, so a read-only space the server still lists does not come back by itself.
     */
    internal fun dropSpace(context: Context, spaceId: String, spaceKey: String, keep: Boolean) {
        val store = CloudPreviewStore(context)
        val client = CloudSpaces.files(client(context) ?: throw CloudSyncException("Pair this device first"), spaceId, spaceKey)
        val scope = scope(client, CloudVaultAdapter(context, spaceId = spaceId).binding)
        store.clearSyncState(scope)
        store.clearSyncState("$scope-seen")
        store.clearSyncState(indexScope(client))
        store.clearUpload(scope, spaceId)
        Storage.releaseSpaceFolder(context, spaceId, keep).getOrThrow()
        val spaces = store.spaces()
        spaces.put(spaceId, JSONObject())
        store.saveSpaces(spaces)
        changed.value++
    }

    /** True when a shared space has something new, for a cheap look every 30 seconds while the app is open. */
    suspend fun spacesChanged(context: Context): Boolean = withContext(Dispatchers.IO) {
        if (!status(context).enabled) return@withContext false
        val store = CloudPreviewStore(context)
        val client = client(context) ?: return@withContext false
        // On hold the groups are refused too: this look waits until the phone syncs again.
        if (CloudSyncHold.onHold(storedPlan(store.settings()))) return@withContext false
        val known = store.spaces()
        val items = runCatching { CloudSpaces.list(client) }.getOrNull() ?: return@withContext false
        items.any { item -> known.optJSONObject(item.id)?.let { it.optLong("sequence", -1) != item.sequence || it.optBoolean("frozen") != item.frozen || it.optBoolean("gone") } ?: true } ||
            known.keys().asSequence().any { id -> known.optJSONObject(id)?.optBoolean("gone") != true && items.none { it.id == id } }
    }

    /**
     * [check]: asked by the person (opening the app, Check again, Sync now). On hold (sync on hold above the plan's devices)
     * this phone stops trying: it asks /status only then or 30 minutes after the last time, and sends nothing else.
     */
    suspend fun sync(context: Context, check: Boolean = false) { syncWith(context, check, emptyMap()) }

    /**
     * The sync itself, with the person's choices for files changed in two places ([resolve]) or their answer for files
     * that are gone from this phone ([answerMissing]). Null when this phone is on hold and nothing ran.
     */
    private suspend fun syncWith(context: Context, check: Boolean, decisions: Map<String, CloudSyncDecision>, answer: MissingAnswer? = null): CloudSyncReport? = serialized {
        val coroutine = currentCoroutineContext()
        val checkActive = {
            coroutine.ensureActive()
            if (pauseRequested.get()) throw CloudSyncException("Cloud sync paused. Completed operations and local files were kept.")
        }
        checkActive()
        val store = CloudPreviewStore(context)
        val settings = store.settings()
        if (!settings.optBoolean("enabled")) throw CloudSyncException("Enable cloud sync first")
        val client = client(context) ?: throw CloudSyncException("Pair this device first")
        if (!CloudSyncHold.mayAsk(check, CloudSyncHold.onHold(storedPlan(settings)), settings.optLong("holdCheckedAt"), System.currentTimeMillis())) return@serialized null
        val startedAt = System.nanoTime()
        var phase = CloudDiagnostics.Phase.VAULT_VALIDATION
        try {
            check(Storage.recoverInterruptedNoteWrite(context)) { Storage.interruptedSaveMessage(context) }
            val initial = CloudVaultAdapter(context)
            check(settings.optString("binding") == initial.binding) { "Vault settings changed. Pause and re-enable sync for the intended folder" }
            phase = CloudDiagnostics.Phase.STATE_LOAD
            val scope = scope(client, initial.binding)
            val state = store.syncState(scope) ?: JSONObject()
            val uploadActive = { checkActive(); initial.validateBinding() }
            check(!store.hasUploads(client.credentials.deviceId) || store.upload(scope, client.credentials.deviceId) != null) { OLD_UPLOAD }
            // Only label changes made before this sync go up at its end: the notes they changed were written before it
            // read them (5.5). A label deleted while it runs waits for the next one, with its notes.
            // Under the write lock (V1 of PR #224): a rename or delete still busy with its notes finishes first, so its
            // change goes up in this sync with them.
            val labelsAsked = Storage.noteWriteMutex.withLock { LabelList.asked(context, client) }
            val pending = state.optJSONObject("pending")
            if (pending != null) {
                phase = CloudDiagnostics.Phase.RECOVERY
                check(synchronized(Storage.cloudFileLock) { initial.verifyPending(pending.getString("path"), pending.optString("original").takeIf { it.isNotEmpty() }, pending.optString("replacement").takeIf { it.isNotEmpty() }) }) {
                    "An interrupted local write needs recovery. Restore its .cloud-recovery copy, or remove a partial new file, before syncing again"
                }
                state.remove("pending")
                phase = CloudDiagnostics.Phase.STATE_SAVE
                store.saveSyncState(scope, state)
            }
            phase = CloudDiagnostics.Phase.REMOTE_LIST
            // One status request, before anything goes up: whether this phone is on hold, the plan's maximum per file and
            // whether sealed mail waits (Mail to JotDrop).
            val cloudStatus = client.call("/status")
            // A start-over that waits 7 days: the board and a notification say so, also on a phone that is on hold.
            CloudStartOverNotice.learn(context, CloudAccount.waitingRestart(cloudStatus))
            val plan = syncPlanOf(cloudStatus)?.let { if (it.state == "ending") it.copy(goingOnHold = goingOnHold(client)) else it }
            if (CloudSyncHold.onHold(plan)) { hold(store, settings, plan!!); return@serialized null }
            val before = settings.toString()
            keepPlan(settings, plan)
            if (settings.toString() != before) { store.saveSettings(settings); changed.value++ }
            // The label list first (5.5 step 1). An older server has no `labels` in its status: then the list stays on this
            // phone, as without a cloud. Read exactly: optInt would make it "no list yet" and write to a route that is not there.
            val labelsAt = cloudStatus.opt("labels")?.takeIf { (it is Int || it is Long) && (it as Number).toLong() >= 0 }
            if (labelsAt != null && LabelList.pull(context, client, labelsAt)) changed.value++
            phase = CloudDiagnostics.Phase.REMOTE_WRITE
            try { finishUpload(store, scope, client, state, uploadActive, local = initial::read) }
            catch (error: CloudRequestException) {
                if (error.status != 409) throw error
                // A newer cloud revision wins. Preserve the sealed draft outside sync before discarding staging.
                uploadActive()
                val prepared = store.upload(scope, client.credentials.deviceId) ?: throw error
                val file = client.preparedManifest(prepared)
                phase = CloudDiagnostics.Phase.RECOVERY
                // A large v2 file is not inside its upload: the local file is that version while it is still the same.
                (file.bytes ?: runCatching { initial.read(file.path) }.getOrNull()?.takeIf { CloudSyncEngine.hash(it) == file.hash })
                    ?.let { initial.recoverUpload(file.path, it) }
                uploadActive()
                client.discardWrite(prepared)
                store.clearUpload(scope, client.credentials.deviceId)
            }
            phase = CloudDiagnostics.Phase.VAULT_VALIDATION
            val adapter = CloudVaultAdapter(context, { path, original, replacement ->
                phase = CloudDiagnostics.Phase.STATE_SAVE
                state.put("pending", JSONObject().put("path", path).put("original", original.orEmpty()).put("replacement", replacement.orEmpty()))
                store.saveSyncState(scope, state)
                phase = CloudDiagnostics.Phase.RECONCILE
            }, {
                phase = CloudDiagnostics.Phase.STATE_SAVE
                state.remove("pending")
                store.saveSyncState(scope, state)
                phase = CloudDiagnostics.Phase.RECONCILE
            }, checked = true)
            phase = CloudDiagnostics.Phase.STATE_LOAD
            val tracked = mutableMapOf<String, CloudSyncBase>()
            val baseline = state.optJSONObject("tracked") ?: JSONObject()
            for (name in baseline.keys()) {
                val value = baseline.getJSONObject(name)
                tracked[name] = CloudSyncBase(value.getInt("revision"), value.getString("hash"), value.getBoolean("deleted"))
            }
            val index = loadIndex(store, client)
            val seen = loadSeen(store, scope)
            phase = CloudDiagnostics.Phase.REMOTE_LIST
            // The plan's maximum per file, and no more than this device can hold a few times over while syncing it.
            val planMax = cloudStatus.optJSONObject("pieces")?.optLong("maxFileBytes")?.takeIf { it > 0 } ?: CloudCrypto.MAX_FILE_BYTES.toLong()
            // Kept for Attach file, which checks a file against it at once, also offline.
            if (settings.optLong("maxFileBytes") != planMax) store.saveSettings(settings.put("maxFileBytes", planMax))
            val maxFileBytes = minOf(planMax, Runtime.getRuntime().maxMemory() / 4)
            // A big first sync takes a while: show how far it is, once a second at most.
            var shownAt = 0L
            fun progress(label: String): (Int, Int) -> Unit = { done, total ->
                if (System.currentTimeMillis() - shownAt >= 1000) {
                    shownAt = System.currentTimeMillis()
                    store.saveSettings(settings.put("message", "$label $done / $total"))
                    changed.value++
                }
            }
            val remote = object : CloudSyncRemote {
                override fun list(): List<CloudSyncEntry> {
                    phase = CloudDiagnostics.Phase.REMOTE_LIST
                    val files = CloudSyncEngine.remoteFiles(index, client::changes, client::manifestOrNull, client::readPieces, uploadActive, { saveIndex(store, client, index) }, progress("Reading the cloud..."))
                    phase = CloudDiagnostics.Phase.RECONCILE
                    return files
                }
                override fun write(path: String, bytes: ByteArray, baseRevision: Int): CloudSyncObject {
                    checkActive()
                    phase = CloudDiagnostics.Phase.REMOTE_WRITE
                    val saved = writeUpload(store, scope, client, state, path, bytes, baseRevision, uploadActive)
                    // What this device wrote goes into its index, so the changes feed does not bring it back.
                    index.objects[CloudCrypto.objectId(client.credentials.vaultKey, path)] = CloudIndexedFile(path, saved.revision, false, CloudSyncEngine.hash(bytes))
                    phase = CloudDiagnostics.Phase.RECONCILE
                    return saved
                }
                override fun delete(path: String, baseRevision: Int): CloudSyncObject {
                    checkActive()
                    phase = CloudDiagnostics.Phase.REMOTE_DELETE
                    val id = CloudCrypto.objectId(client.credentials.vaultKey, path)
                    val current = client.readManifest(id)
                    check(current.revision == baseRevision) { "Cloud changed during sync. Retry to compare both versions" }
                    val deleted = CloudSyncObject(path, ByteArray(0), client.remove(id, baseRevision), true, current.hash)
                    index.objects[id] = CloudIndexedFile(path, deleted.revision, true, current.hash)
                    phase = CloudDiagnostics.Phase.RECONCILE
                    return deleted
                }
                // The version both devices last shared, to merge a note changed on both; a locked or cleared one gives null.
                override fun base(path: String, revision: Int): ByteArray? {
                    checkActive()
                    return try { client.read(CloudCrypto.objectId(client.credentials.vaultKey, path), revision).bytes }
                    catch (error: Exception) { if (CloudSyncEngine.baseGone((error as? CloudRequestException)?.status, error is java.io.IOException, group = false)) null else throw error }
                }
            }
            phase = CloudDiagnostics.Phase.RECONCILE
            // What the last sync left in the cloud for the person to answer, and their answer when this sync carries one: only for those files.
            // Read from the shared state of this folder, not from the settings (those hold the card's copy): a pause, or
            // pairing this phone again, must not answer the question. The few that are left would be under the limit and go.
            val asked = missingOf(state.optJSONArray("missing"))
            // The same for the question the other way: files deleted in the cloud that the last sync left on this phone.
            val askedRemoved = missingOf(state.optJSONArray("removed"))
            val mine = answer?.takeIf { it.space == null }
            val answered = if (mine != null && !mine.removed) CloudMissing.answers(mine.shown, asked, tracked, mine.restore) else emptyMap()
            val answeredRemoved = if (mine != null && mine.removed) CloudMissing.removedAnswers(mine.shown, askedRemoved, mine.restore) else emptyMap()
            // The conflicts the last sync left after comparing them: unchanged, they wait on without being compared again.
            val waited = waitingOf(state)
            // The notes folder itself is gone, whatever took it: then one missing note is enough for the sync to ask first.
            // The engine also gets the open questions: what they asked about waits on, and so does a note gone since.
            var folderGone = false
            // [open] and [openRemoved]: the questions as they are when this run starts. [known]: the same for the conflicts that wait.
            fun engine(choices: Map<String, CloudSyncDecision> = emptyMap(), answers: Map<String, CloudSyncAnswer> = emptyMap(),
                open: List<CloudSyncMissing> = asked, openRemoved: List<CloudSyncMissing> = askedRemoved, known: List<CloudSyncWaiting> = waited): CloudSyncReport = try {
                folderGone = !adapter.hasFolder()
                CloudSyncEngine.sync(remote, adapter, tracked, uploadActive, seen, progress("Syncing..."), maxFileBytes, choices, folderGone, open, openRemoved, answers, known) { values ->
                    phase = CloudDiagnostics.Phase.STATE_SAVE
                    val next = JSONObject()
                    for ((path, base) in values) next.put(path, JSONObject().put("revision", base.revision).put("hash", base.hash).put("deleted", base.deleted))
                    state.put("tracked", next)
                    store.saveSyncState(scope, state)
                    // With the baselines, so a sync cut off by a crash does not download its own uploads again.
                    saveIndex(store, client, index)
                    phase = CloudDiagnostics.Phase.RECONCILE
                }
            } finally {
                runCatching { saveIndex(store, client, index); saveSeen(store, scope, seen) }
            }
            // A choice counts once. The second run below must not give up what a list link just wrote into a note for the
            // cloud's version again.
            // From here the sync can write a conflict copy, and what it leaves for a choice is saved only when it ends:
            // until then, also when it is cut off, the saved list is not what the folders show ([conflictsKnown]).
            store.saveSettings(settings.put("conflictsUnknown", true))
            val report = engine(decisions + answered, answeredRemoved)
            mine?.took(report)
            // Live list links: what guests ticked goes into the notes and up in this same run, and the check after that
            // moves the base and writes the notes' own ticks to the links.
            if (checkListLinks(client, adapter, tracked, checkActive)) {
                // The second run gets the questions the first one left, not the ones from before it: what the first run
                // brought in or sent up must not make the files it left waiting look few enough to go after all.
                val again = engine(open = report.missing.toList(), openRemoved = report.removed.toList(), known = report.waiting.toList())
                report.uploaded += again.uploaded
                report.downloaded += again.downloaded
                report.deleted += again.deleted
                // The second run looked at every file again: its conflicts are the ones that are left, not more of them.
                report.conflicts = again.conflicts
                report.conflictPaths.clear()
                report.conflictPaths += again.conflictPaths
                report.conflictFiles.clear()
                report.conflictFiles += again.conflictFiles
                report.waiting.clear()
                report.waiting += again.waiting
                // The same for the files that are gone from this phone and wait for an answer.
                report.missing.clear()
                report.missing += again.missing
                // And for the files deleted in the cloud that wait on this phone.
                report.removed.clear()
                report.removed += again.removed
                report.uploadedPaths += again.uploadedPaths
                // Each run cleared the extra copies it found; the second one tried again what the first could not clear.
                report.copies += again.copies
                report.copiesStuck = again.copiesStuck
                checkListLinks(client, adapter, tracked, checkActive)
            }
            if (mine != null) mine.waiting = mine.left(report)
            // They keep their card and its own way out, and the next sync tries again; this only leaves a trace of it.
            if (report.copiesStuck > 0) Log.i("JotDropCloud", "Extra conflict copies of ${report.copiesStuck} notes could not be cleared")
            // The copies cleared away also get a line on the board, which stays until it is tapped away.
            if (report.copies != CloudSettled()) ClearedCopies.add(context, report.copies)
            // Files that wait for an answer: the sync is not complete, and the message says what to do.
            val waiting = CloudMissing.words(report.missing, Storage.getSubfolder(context), Storage.resolveAssetsFolder(context), folderGone)
            val leaving = CloudMissing.words(report.removed, "", "", removed = true)
            // The same message once more after the groups: one of them can have notes that wait too.
            fun said(groups: List<String> = emptyList()): String = "Uploaded ${report.uploaded}, downloaded ${report.downloaded}, deleted ${report.deleted}. " +
                (listOfNotNull(if (report.conflicts > 0) "${if (report.conflicts == 1) "1 note was" else "${report.conflicts} notes were"} changed in two places. Both versions are kept: tap Resolve now." else null,
                    waiting?.status, leaving?.status) + groups).joinToString(" ").ifEmpty { "Sync complete. Recovery copies remain local." } +
                // Extra copies the sync cleared away (#175): their cards left the notes list, so the message says where they went.
                CloudSyncEngine.copiesSaid(report.copies)?.let { " $it" }.orEmpty() +
                report.skipped.takeIf { it.isNotEmpty() }?.let { big ->
                    " ${if (big.size == 1) "1 file is" else "${big.size} files are"} larger than ${(maxFileBytes + 524288) / 1048576} MB, " +
                        "${if (maxFileBytes < planMax) "this device's" else "your plan's"} maximum per file, and ${if (big.size == 1) "stays" else "stay"} only on this device: " +
                        big.take(3).joinToString(", ") { it.substringAfterLast('/') } + (if (big.size > 3) " and ${big.size - 3} more." else ".")
                }.orEmpty()
            phase = CloudDiagnostics.Phase.STATE_SAVE
            if (asked != report.missing.toList() || askedRemoved != report.removed.toList() || waited != report.waiting.toList()) {
                if (report.missing.isEmpty()) state.remove("missing") else state.put("missing", missingJson(report.missing))
                if (report.removed.isEmpty()) state.remove("removed") else state.put("removed", missingJson(report.removed))
                keepWaiting(state, report.waiting)
                store.saveSyncState(scope, state)
            }
            settings.remove("conflictsUnknown")
            settings.put("lastSynced", Instant.now().toString()).put("conflicts", report.conflicts).put("conflictPaths", JSONArray(report.conflictPaths))
                .put("conflictFiles", JSONArray(report.conflictFiles.map { JSONObject().put("path", it.path).put("revision", it.revision).put("cloudDeleted", it.cloudDeleted).put("onPhone", it.onPhone) }))
                .put("missingFiles", missingJson(report.missing)).put("missingFolder", folderGone).put("removedFiles", missingJson(report.removed))
                .put("message", said())
            store.saveSettings(settings)
            uploaded.value = report.uploadedPaths.toSet()
            changed.value++
            // The label list last (5.5 step 3), only after a complete and clean sync of the own notes: every note here is
            // as in the cloud, and nothing waits for an answer. A note open in the editor waits too, to be safe.
            if (labelsAt != null && report.conflicts == 0 && report.missing.isEmpty() && report.removed.isEmpty() && report.waiting.isEmpty() &&
                report.skipped.none { it.endsWith(".md", true) } && !folderGone && !anyEditorOpen() && LabelList.push(context, client, labelsAsked)) changed.value++
            // The own vault is done; a shared space that fails says so itself and never stops this.
            val groupsSaid = syncSpaces(context, store, client, checkActive, answer?.takeIf { it.space != null })
            if (groupsSaid.isNotEmpty()) {
                settings.put("message", said(groupsSaid))
                store.saveSettings(settings)
                changed.value++
            }
            // Mail to JotDrop: waiting sealed mail becomes local notes; the next sync uploads them, and only then the items go.
            val mailSaved = convertMail(client, adapter, cloudStatus.optJSONObject("mail"), tracked, checkActive)
            if (mailSaved > 0) {
                settings.put("message", settings.optString("message") + " " + if (mailSaved == 1) "1 email was saved as a note." else "$mailSaved emails were saved as notes.")
                store.saveSettings(settings)
                changed.value++
            }
            // Ask JotDrop, "Use this key on all my devices": once a day a phone that follows the shared key looks again.
            // It never stops the sync; a replaced or removed key is said in the sync message.
            val aiSaid = try { AiKeyCloud.daily(context) } catch (error: CancellationException) { throw error } catch (_: Exception) { null }
            if (aiSaid != null) {
                settings.put("message", settings.optString("message") + " " + aiSaid)
                store.saveSettings(settings)
                changed.value++
            }
            report
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            // The pause started after the status above: not a failure, this phone stops trying until it may sync again.
            if (error is CloudRequestException && CloudSyncHold.refused(error.status, error.code)) {
                hold(store, settings, storedPlan(settings)?.takeIf(CloudSyncHold::onHold) ?: CloudSyncHold.REFUSED)
                return@serialized null
            }
            Log.w("JotDropCloud", CloudDiagnostics.failure(error, phase, (System.nanoTime() - startedAt) / 1_000_000))
            val message = when (error) {
                is CloudRequestException -> if (error.status == 401) "Device access was revoked. Local files were kept; pair again." else error.message.orEmpty()
                is CloudSyncException -> error.message.orEmpty()
                is java.io.IOException -> "Network or local storage is unavailable. Local changes were kept; sync will retry."
                is IllegalArgumentException, is IllegalStateException -> error.message ?: "Sync validation failed. Local files were kept."
                else -> "Sync failed. Local files and encrypted sync state were kept. Retry before editing cloud settings."
            }
            settings.put("message", message)
            // Signed out: a request that waited is finished, or no longer this phone's to stop.
            if (error is CloudRequestException && error.status == 401) { settings.put("enabled", false); CloudStartOverNotice.learn(context, null) }
            store.saveSettings(settings)
            changed.value++
            throw CloudSyncException(message)
        }
    }
}

class CloudSyncWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result {
        return try {
            if (!withContext(Dispatchers.IO) { CloudSyncManager.status(applicationContext).enabled }) return Result.success()
            CloudSyncManager.sync(applicationContext, inputData.getBoolean(CHECK, false))
            HomeWidgets.refresh(applicationContext)
            Result.success()
        } catch (error: CancellationException) { throw error }
        catch (_: Exception) { if (runAttemptCount < 5) Result.retry() else Result.failure() }
    }

    companion object { const val CHECK = "check" }
}
