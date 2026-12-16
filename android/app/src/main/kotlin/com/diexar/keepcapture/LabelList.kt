package com.diexar.keepcapture

import android.content.Context
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/**
 * Labels that stay, on this phone (Hand-off/ontwerp-labels-blijven-bestaan.md, 5.4 to 5.7). With JotDrop Cloud the
 * phone keeps a copy of the cloud's label list and a queue of its own changes ([LabelState]; the rules are those of
 * [CloudLabels]), sealed with the Keystore next to the sync state, one per cloud (address, workspace and key: starting
 * over gives a new list). The register (Storage's labels) follows them, so the board, the editor and Ask JotDrop read
 * it as before, also on the main thread. Without a cloud the register is the list, as before (R10).
 */
internal object LabelList {
    /** A leaf: held only around the state's load and save, never during a note read, a request or another lock. */
    private val lock = Any()
    private const val PATH = "/labels"

    private fun name(credentials: CloudCredentials) = "labels-" + CloudSyncEngine.hash(
        (credentials.url + "\n" + credentials.vaultId + "\n" + credentials.vaultKey + "\n\u0000labels").toByteArray(Charsets.UTF_8))

    // The copy goes in as AiJson text: through org.json a field this version does not know could change on the way.
    private fun load(store: CloudPreviewStore, credentials: CloudCredentials): LabelState? =
        store.syncState(name(credentials))?.let { CloudLabels.readState(it.getString("state")) }
    private fun save(context: Context, store: CloudPreviewStore, credentials: CloudCredentials, state: LabelState) {
        store.saveSyncState(name(credentials), JSONObject().put("state", CloudLabels.writeState(state)))
        Storage.mirrorLabels(context, CloudLabels.listed(state))
    }

    /** Under [lock]: the state of this cloud; the first time from the register, soft (5.7), saved at once so that happens once. */
    private fun current(context: Context, store: CloudPreviewStore, credentials: CloudCredentials): LabelState =
        load(store, credentials) ?: CloudLabels.start(Storage.labelRegister(context)).also { save(context, store, credentials, it) }

    /** True when this phone is signed in to a cloud: then the queue is the way a label changes. Not on the main thread (Keystore). */
    fun connected(context: Context): Boolean = CloudPreviewStore(context).credentials() != null

    /**
     * Changes made on this phone: into the queue of its cloud, and the register follows. A sync is asked at once, as a
     * note's save does (V1 of PR #224: otherwise the other devices wait for the sync every 15 minutes).
     * False without a cloud: then the caller changes the register, as before.
     */
    fun change(context: Context, changes: List<LabelChange>): Boolean {
        val store = CloudPreviewStore(context)
        synchronized(lock) {
            val credentials = store.credentials() ?: return false
            val state = current(context, store, credentials)
            if (changes.isNotEmpty()) save(context, store, credentials, LabelState(state.copy, state.queue + changes))
        }
        if (changes.isNotEmpty()) CloudSyncManager.request(context)
        return true
    }

    /**
     * Sync is turned on for these folders (V2 of PR #224): their register goes in soft, so a label deleted elsewhere
     * stays deleted, and from here on it follows the list. For the same folders this adds nothing.
     */
    fun adopt(context: Context, credentials: CloudCredentials) {
        try {
            val store = CloudPreviewStore(context)
            synchronized(lock) {
                val state = current(context, store, credentials)
                save(context, store, credentials, LabelState(state.copy, state.queue + CloudLabels.keeping(state, Storage.labelRegister(context))))
            }
        } catch (error: CancellationException) { throw error } catch (_: Exception) { /* The next change or list does it. */ }
    }

    /** A label the person made (5.4): a hard add, so it also comes back after a delete elsewhere. */
    fun made(context: Context, name: String): Boolean = change(context, listOf(LabelChange(java.util.UUID.randomUUID().toString(), "add", name, hard = true)))

    /**
     * R2: labels that left a note (unticked, thrown away, moved to a group or out of the notes) stay, as soft adds. Only
     * with a cloud: without one the register already keeps every label it saw. Never stops what the person did.
     */
    fun keep(context: Context, left: List<String>) {
        try {
            val known = Storage.labelRegister(context).map(CloudLabels::key).toSet() + CloudLabels.key(PaperDrawer.LABEL)
            if (left.none { CloudLabels.valid(it) && CloudLabels.key(it) !in known }) return
            val store = CloudPreviewStore(context)
            synchronized(lock) {
                val credentials = store.credentials() ?: return
                val state = current(context, store, credentials)
                val kept = CloudLabels.keeping(state, left)
                if (kept.isNotEmpty()) save(context, store, credentials, LabelState(state.copy, state.queue + kept))
            }
        } catch (error: CancellationException) { throw error } catch (_: Exception) { /* Best effort: it comes back from its notes or not at all. */ }
    }

    /** Disconnect: this cloud's list leaves the phone (the register keeps the labels). Signed in again, the register goes in soft. */
    fun forget(store: CloudPreviewStore, credentials: CloudCredentials) = synchronized(lock) { store.clearSyncState(name(credentials)) }

    /** The server's /labels of the own cloud (never a group's), refusals in the words of the label rules. */
    private class Server(private val client: CloudClient) : LabelsServer {
        override val vaultKey get() = client.credentials.vaultKey
        override val vaultId get() = client.credentials.vaultId
        override fun read() = answer { client.call(PATH) }
        override fun write(baseRevision: Long, sealed: String) = answer { client.call(PATH, "PUT", JSONObject().put("baseRevision", baseRevision).put("sealed", sealed)) }
        // A lost race (409 labels-changed) and no list yet (404 no-labels) have their own code: without it they read as failed.
        private fun answer(request: () -> JSONObject): Map<String, Any?> =
            try { AiJson.parse(request().toString()).obj() ?: emptyMap() } catch (error: CloudRequestException) { throw LabelsRefused(error.status, error.code) }
    }

    /** At the start of a sync: the ids in the queue now. Only these go up at its end (5.5). */
    fun asked(context: Context, client: CloudClient): Set<String> = try {
        val store = CloudPreviewStore(context)
        synchronized(lock) { current(context, store, client.credentials).queue.map { it.id }.toSet() }
    } catch (error: CancellationException) { throw error } catch (_: Exception) { emptySet() }

    /**
     * Step 1 of the label round (5.5), right after the status: the cloud's list when [status] (its `labels`) names another
     * number than the copy's. True when the labels shown changed. Never throws: the sync of notes goes on.
     */
    fun pull(context: Context, client: CloudClient, status: Any?): Boolean = try {
        val store = CloudPreviewStore(context)
        val state = synchronized(lock) { current(context, store, client.credentials) }
        val pulled = CloudLabels.pull(Server(client), state.copy, status)
        if (pulled.copy === state.copy) false else synchronized(lock) {
            // The person may have changed a label meanwhile: only the copy is replaced.
            val live = current(context, store, client.credentials)
            val next = LabelState(pulled.copy, live.queue)
            save(context, store, client.credentials, next)
            CloudLabels.listed(next) != CloudLabels.listed(live)
        }
    } catch (error: CancellationException) { throw error } catch (_: Exception) { false }

    /**
     * Step 3 of the label round (5.5), only after a complete and clean sync of the own notes: R6 for the notes the last
     * label scan saw (read again, as they are now), then the changes in [asked] into the cloud's list. Only the changes
     * that are in it leave the queue. True when the labels shown changed. Never throws: copy and queue wait for the next sync.
     */
    fun push(context: Context, client: CloudClient, asked: Set<String>): Boolean = try {
        val store = CloudPreviewStore(context)
        val state = synchronized(lock) { load(store, client.credentials) }
        if (state == null) false else {
            val notes = mutableListOf<String>()
            for ((uri, labels) in Storage.labelsOnNotes(context)) {
                if (!CloudLabels.worthReading(state, labels)) continue
                Storage.readNote(context, uri).getOrNull()?.let { notes += FrontmatterParser.parse(it).meta.labels }
            }
            val pushed = CloudLabels.push(Server(client), state.copy, CloudLabels.asked(state.queue, asked), CloudLabels.ungiven(state.queue, notes), CloudLabels.now())
            // Kept at once: the server has this list, and a change sent twice could bring back a label deleted elsewhere since.
            if (pushed.done.isEmpty() && pushed.copy === state.copy) false else synchronized(lock) {
                val live = load(store, client.credentials) ?: return@synchronized false
                val next = LabelState(pushed.copy, CloudLabels.settled(live.queue, pushed.done))
                save(context, store, client.credentials, next)
                CloudLabels.listed(next) != CloudLabels.listed(live)
            }
        }
    } catch (error: CancellationException) { throw error } catch (_: Exception) { false }
}
