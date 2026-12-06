package com.diexar.keepcapture

import java.security.MessageDigest

/** One cloud file with its content, as read from the server. */
data class CloudPreviewFile(val id: String, val revision: Int, val path: String, val bytes: ByteArray, val deleted: Boolean)
/**
 * A cloud file's manifest: path and fingerprint without downloading its pieces. [hash] has the form of
 * [CloudSyncEngine.hash]; [bytes] is set when the file is inside the manifest (a v1 object or a small v2 file).
 * [byHand]: the revision the web app made this version as when it threw the file away. It comes from inside the
 * encrypted manifest; whether the version is that deletion is for [CloudSyncEngine.remoteFiles] to compare.
 * [purged]: deleted forever.
 */
class CloudManifest(val id: String, val revision: Int, val path: String, val deleted: Boolean, val size: Int, val hash: String, val pieces: List<CloudPiece>, val bytes: ByteArray?,
    val byHand: Int? = null, val purged: Boolean = false)
data class CloudPiece(val name: String, val size: Int)
/** What the cloud acknowledged for a write or delete; a delete can give [hash] without the file's bytes. */
data class CloudSyncObject(val path: String, val bytes: ByteArray, val revision: Int, val deleted: Boolean = false, val hash: String = CloudSyncEngine.hash(bytes))
/** A cloud file as the sync sees it; [bytes] downloads it only when it is needed. [byHand]: the web app deleted it, which deletes only what the person does there. */
class CloudSyncEntry(val path: String, val revision: Int, val deleted: Boolean, val hash: String, val bad: Boolean = false, val byHand: Boolean = false, val bytes: () -> ByteArray)
data class CloudSyncBase(val revision: Int, val hash: String, val deleted: Boolean = false)
/**
 * A file changed in two places, as a sync left it: the cloud version it was compared with, and whether the file was on
 * this device. [phoneHash] is set only by the comparison, which showed the file's text: its [CloudSyncEngine.hash].
 */
data class CloudSyncConflict(val path: String, val revision: Int, val cloudDeleted: Boolean, val onPhone: Boolean, val phoneHash: String? = null)
/**
 * A file changed in two places that a sync compared and left for the person, with all the comparison saw: the [cloud]
 * version, this device's file ([phoneHash], null when it is not here) and the version both last shared ([base], null
 * without one). While all of it is the same, comparing again gives the same conflict ([CloudSyncEngine.sync]).
 */
data class CloudSyncWaiting(val path: String, val cloud: CloudSyncBase, val phoneHash: String?, val base: CloudSyncBase?)
/** What the person chose for a file changed in two places. */
enum class CloudSyncChoice { PHONE, CLOUD, BOTH }
/**
 * A choice for the conflict the person saw: it counts only while the cloud still has that version and the file is still
 * here, or still gone. With [phoneHash], from a screen that showed the file's text, also only while the file is that text.
 */
data class CloudSyncDecision(val choice: CloudSyncChoice, val revision: Int, val onPhone: Boolean, val phoneHash: String? = null)
/**
 * A file that waits for the person's answer, with the cloud version the question is about. In [CloudSyncReport.missing]:
 * gone from this device and left in the cloud. In [CloudSyncReport.removed]: deleted in the cloud and left on this
 * device; the version is that deletion.
 */
data class CloudSyncMissing(val path: String, val revision: Int)
/** The person's answer for a file in [CloudSyncReport.removed]: [restore] puts it back in the cloud, otherwise it is removed here too. */
data class CloudSyncAnswer(val revision: Int, val restore: Boolean)
/** [skipped]: files over the maximum per file, left alone on this device. */
data class CloudSyncReport(var uploaded: Int = 0, var downloaded: Int = 0, var deleted: Int = 0, var conflicts: Int = 0, val skipped: MutableList<String> = mutableListOf(), val conflictPaths: MutableList<String> = mutableListOf()) {
    /** The paths this sync stored in the cloud, for the "Sealed" stamp on a new card; not part of comparing reports. */
    val uploadedPaths: MutableList<String> = mutableListOf()
    /** [conflictPaths] with what a choice needs to know; not part of comparing reports. */
    val conflictFiles: MutableList<CloudSyncConflict> = mutableListOf()
    /**
     * The conflicts among them that the comparison itself left, with what it saw, for the next sync to pass on as
     * `waiting`. A conflict left because a file here could not be read or written is not among them: the next sync
     * tries that again. Not part of comparing reports.
     */
    val waiting: MutableList<CloudSyncWaiting> = mutableListOf()
    /** The paths a choice was applied to; a choice for a file that had changed since, or was in no conflict, is not among them. Not part of comparing reports. */
    val decidedPaths: MutableList<String> = mutableListOf()
    /**
     * Files gone from this device that were too many to delete in the cloud without asking ([CloudSyncEngine.asksFirst]):
     * they stay in the cloud. Nothing is saved about them, so every sync looks again. Not part of comparing reports.
     */
    val missing: MutableList<CloudSyncMissing> = mutableListOf()
    /**
     * The same the other way: files deleted in the cloud that were too many to remove from this device without asking.
     * They stay on this device. Nothing is saved about them either. Not part of comparing reports.
     */
    val removed: MutableList<CloudSyncMissing> = mutableListOf()
    /**
     * The extra copies this sync cleared away (#175): conflict copies of notes that are in no conflict any more. The
     * copies a choice settles are not counted: the person asked for that. [copiesStuck]: the notes whose copies could
     * not be cleared now and stay as they are. Not part of comparing reports.
     */
    var copies: CloudSettled = CloudSettled()
    var copiesStuck: Int = 0
}
/**
 * What [CloudSyncLocal.settle] did with a file's conflict copies: [trashed] moved to the trash, [same] were the file
 * itself and went, [doubles] had the same text as an earlier copy and went too.
 */
data class CloudSettled(val trashed: Int = 0, val same: Int = 0, val doubles: Int = 0) {
    operator fun plus(other: CloudSettled): CloudSettled = CloudSettled(trashed + other.trashed, same + other.same, doubles + other.doubles)
}
/** A local file without reading it. */
data class CloudLocalFile(val size: Long, val modified: Long)
/** The hash of a local file as it was at this size and modification time. */
data class CloudSeenFile(val size: Long, val modified: Long, val hash: String)
/** A cloud file without its content, as the changes feed and one read gave it. */
data class CloudIndexedFile(val path: String, val revision: Int, val deleted: Boolean, val hash: String, val bad: Boolean = false, val byHand: Boolean = false)
/** A file in a shared space that does not open under its key. */
class CloudBadFile : Exception()
/** The cloud as last read from the changes feed: every file by id, and the changes still to read. */
class CloudRemoteIndex(var cursor: Long = 0, val objects: MutableMap<String, CloudIndexedFile> = linkedMapOf(), val pending: MutableMap<String, Int> = linkedMapOf())
data class CloudChange(val id: String, val revision: Int)
data class CloudChanges(val changes: List<CloudChange>, val cursor: Long, val hasMore: Boolean)

interface CloudSyncRemote {
    fun list(): List<CloudSyncEntry>
    fun write(path: String, bytes: ByteArray, baseRevision: Int): CloudSyncObject
    fun delete(path: String, baseRevision: Int): CloudSyncObject
    /** That older version's bytes, to merge a note changed on two devices; null when the cloud no longer has it. */
    fun base(path: String, revision: Int): ByteArray? = null
}

interface CloudSyncLocal {
    fun list(): Map<String, CloudLocalFile>
    fun read(path: String): ByteArray
    fun compareAndSet(path: String, expected: ByteArray?, replacement: ByteArray?): Boolean
    /** The cloud's version stays next to the file as a copy: one for each cloud version, however often a sync finds the conflict. */
    fun conflict(path: String, remoteRevision: Int, remoteBytes: ByteArray)
    /**
     * Whether a conflict copy of [path] for that cloud version was on this device when [list] last looked. For a
     * conflict that waits unchanged [conflict] would write nothing then, so the sync does not call it.
     */
    fun hasConflictCopy(path: String, revision: Int): Boolean = false
    /**
     * The files that had a conflict copy beside them when [list] last looked, by their own path: the ones a sync may
     * clear the copies of once their conflict is over (#175). None from a device that keeps its copies where they are.
     */
    fun conflictCopies(): Set<String> = emptySet()
    /** [compareAndSet] for a version the person chose to give up. No cloud has it, so it stays on this device, out of the notes: in the trash. */
    fun discard(path: String, expected: ByteArray, replacement: ByteArray?): Boolean
    /**
     * The conflict on this file is settled: its conflict copies leave the notes. A copy equal to [kept] is a note
     * here already and goes; any other moves to this device's trash. Gives how many went each way.
     */
    fun settle(path: String, kept: ByteArray?): CloudSettled
}

/**
 * Reconcile only against acknowledged baselines, never timestamps or missing remote entries; the same rules as
 * cloud/shared/sync.mjs. No limit on the number of files or their total size: one file at a time is in memory, and
 * `seen` keeps each local file's hash by size and time, so a sync reads only what changed.
 */
object CloudSyncEngine {
    /** Cloud files read while listing stay in memory up to this much, so a first sync does not download them twice. */
    const val KEPT_BYTES = 16 * 1024 * 1024
    /** Progress is saved at least this often; a sync cut off in between redoes no upload or download twice. */
    private const val SAVE_EVERY_MS = 1000L
    /** Notes up to this size merge when two devices changed different parts; bigger ones keep both versions. */
    const val MERGE_BYTES = 1024 * 1024

    /** A shared space's folder, notes/Shared/<id>/, syncs with its own key and is never part of this vault. An ordinary folder called Shared stays ordinary. */
    private val spacePath = Regex("^notes/shared/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/", RegexOption.IGNORE_CASE)
    fun isSpacePath(path: String): Boolean = spacePath.containsMatchIn(path)

    /** Deleted notes live here until they are deleted forever; a note that leaves it was thrown away before. */
    const val TRASH = "notes/Trash/"

    /**
     * The brake on many deletions, the same as asksFirst in cloud/shared/sync.mjs. A sync deletes in the cloud what is
     * gone from this device. When the device looks in a folder that is not the right one, that would be every note. So
     * when many files are gone and their content is nowhere on this device any more, the sync deletes none of them and
     * the app asks first. [lostNotes] of the [knownNotes] this device had (the trash is left out of both), and the same
     * for attachments. [folderMissing]: the notes folder itself is gone, so one lost note is enough.
     */
    fun asksFirst(lostNotes: Int, knownNotes: Int, lostAttachments: Int, knownAttachments: Int, folderMissing: Boolean = false): Boolean =
        lostNotes >= 10 || (lostNotes >= 5 && lostNotes * 2 >= knownNotes) || (knownNotes >= 2 && lostNotes == knownNotes) ||
            (folderMissing && lostNotes > 0) || (lostAttachments >= 10 && lostAttachments * 2 >= knownAttachments)

    fun hash(bytes: ByteArray): String = CloudCrypto.encode(MessageDigest.getInstance("SHA-256").digest(bytes))
    fun path(value: String, allowPreserved: Boolean = false): String {
        CloudCrypto.safePath(value)
        require(value.startsWith("notes/") || value.startsWith("attachments/")) { "File is outside the cloud note and attachment folders" }
        require(value.split('/').none { it.startsWith('.') || !allowPreserved && (it.contains(".cloud-conflict-") || it.contains(".cloud-recovery-")) }) { "Cloud sync does not accept hidden or preserved-copy paths" }
        require(!value.startsWith("notes/") || value.endsWith(".md", true)) { "Cloud notes must be Markdown files" }
        return value
    }

    private val conflictCopy = Regex("^(.*)\\.cloud-conflict-r(\\d+)(?:-[0-9a-f-]{36})?(\\.[^./]*)?$")
    /** The original of a ".cloud-conflict" copy, or null for any other path; the same as conflictOriginal in cloud/shared/sync.mjs. */
    fun conflictOriginal(path: String): String? = conflictCopy.find(path)?.let { it.groupValues[1] + it.groupValues[3] }
    /** The cloud version a ".cloud-conflict" copy holds, or null for any other path. */
    fun conflictRevision(path: String): Int? = conflictCopy.find(path)?.groupValues?.get(2)?.toIntOrNull()
    /**
     * The conflict a ".cloud-conflict" copy stands for: its note is among [waiting], for the cloud version this copy
     * holds. Null for any other path, and for a copy that stands for no choice (any more): an older copy of a note that
     * waits on a newer version by now, a copy in another folder than its note, a copy of a note that waits for nothing.
     */
    fun conflictOf(copy: String, waiting: List<CloudSyncConflict>): CloudSyncConflict? {
        val original = conflictOriginal(copy) ?: return null
        val revision = conflictRevision(copy)
        return waiting.firstOrNull { it.path == original && it.revision == revision }
    }

    /**
     * The conflicts a sync left ([CloudSyncReport.waiting]) as the app kept them, for the next sync: only when this
     * version of the app ([app]) is the one that compared them ([savedBy]). After an update every conflict is compared
     * once more, so a merge that got better gets its chance.
     */
    fun waitingFor(app: Int, savedBy: Int?, saved: List<CloudSyncWaiting>): List<CloudSyncWaiting> = if (savedBy == app) saved else emptyList()

    /**
     * What [CloudSyncRemote.base] makes of a failure to get the earlier version of a file. True: there is no such version
     * to merge with, and it gives null; a conflict left without that version may wait ([CloudSyncReport.waiting]).
     * False: it passes the failure on, which stops the sync like any other failed request, and the next sync compares
     * the file again. [status]: the cloud's answer when it refused the request. Final are a version locked behind a
     * plan (402) and one that was cleared (404); any other refusal can pass (a device on hold, signed out). A connection
     * or a read that failed ([offline]: any IOException) is passed on. What is left is a version that does not open:
     * none for the notes of a shared [group], passed on for the own notes.
     */
    fun baseGone(status: Int?, offline: Boolean, group: Boolean): Boolean = if (status != null) status == 402 || status == 404 else !offline && group

    /**
     * The ".cloud-conflict" copies of one cloud version that go when a sync finds that conflict again. [same]: for each
     * copy of that version on this device, whether it still holds the cloud's version; the answer is their places in it.
     *
     * One copy for each cloud version is enough, and a sync writes one only when there is none: the cloud itself keeps
     * that version. A copy changes on this device without anyone editing it (dragging a card can write a place into
     * every card of the board), and a sync that wrote a new copy next to a changed one did so at every sync, for as long
     * as the conflict waited. Those go here: next to a changed copy every unchanged one, and without a changed copy
     * all but the first.
     */
    fun spareCopies(same: List<Boolean>): List<Int> = same.indices.filter { same[it] }.let { if (it.size < same.size) it else it.drop(1) }

    /**
     * What the sync message says about the extra copies a sync cleared away ([CloudSyncReport.copies]), so that no card
     * leaves the notes list without a word, and the number it names for the trash is the number that is there. Null
     * when there were none.
     */
    fun copiesSaid(cleared: CloudSettled): String? = listOfNotNull(
        cleared.trashed.takeIf { it > 0 }?.let { if (it == 1) "Moved 1 extra copy to Trash." else "Moved $it extra copies to Trash." },
        cleared.doubles.takeIf { it > 0 }?.let { if (it == 1) "Removed 1 extra copy that was the same as one in Trash." else "Removed $it extra copies that were the same as one in Trash." },
        cleared.same.takeIf { it > 0 }?.let { if (it == 1) "Removed 1 extra copy that was the same as its note." else "Removed $it extra copies that were the same as their notes." },
    ).takeIf { it.isNotEmpty() }?.joinToString(" ")

    /**
     * "Keep both": the name for the cloud's version as a note of its own. "Plan.md" gives "Plan (cloud version).md", then
     * "Plan (cloud version 2).md". [phone]: the same for a version this phone gave up, "Plan (phone version).md".
     */
    fun twinName(path: String, number: Int, phone: Boolean = false): String {
        val side = if (phone) "phone" else "cloud"
        val label = if (number == 1) " ($side version)" else " ($side version $number)"
        val dot = path.lastIndexOf('.').takeIf { it > path.lastIndexOf('/') }
        return if (dot != null) path.substring(0, dot) + label + path.substring(dot) else path + label
    }

    /**
     * A preserved copy of a note that becomes a note of its own (restored from the trash): the file name it gets, so it
     * syncs like any other note instead of staying on this phone unseen. Every name the sync skips gets one, whatever
     * was added to it since: a conflict copy the cloud's, a recovery copy this phone's. Null for any other name.
     */
    fun ownName(name: String, number: Int): String? {
        val cloud = name.indexOf(".cloud-conflict-")
        val phone = name.indexOf(".cloud-recovery-")
        if (cloud < 0 && phone < 0) return null
        val isPhone = cloud < 0 || phone in 0 until cloud
        return twinName(name.substring(0, if (isPhone) phone else cloud) + if (name.endsWith(".md", true)) name.takeLast(3) else "", number, isPhone)
    }

    /**
     * [decisions], Android only: what the person chose for files changed in two places, by path. A choice goes
     * instead of the comparison, and only for the conflict the person saw; the other apps settle a conflict outside
     * their sync.
     *
     * Files gone from this device that are too many to delete in the cloud without asking ([asksFirst]) stay in the
     * cloud and come back in [CloudSyncReport.missing]. The person's answer for them goes as a choice with `onPhone`
     * false: [CloudSyncChoice.CLOUD] brings the file back to this device, [CloudSyncChoice.PHONE] deletes it in the
     * cloud after all; [CloudMissing.answers] makes those choices. [folderMissing]: the notes folder itself is gone.
     *
     * [asked] is the [CloudSyncReport.missing] the last sync left, kept by the app next to [tracked]: the question that
     * is still open. A file in it waits until the person answers, whatever is left of the others: a few attachments or
     * notes from the trash after "put them back" was cut off are under every limit by themselves. What goes missing
     * while a question is open is measured by itself, and one note is then enough: a note gone meanwhile joins the
     * question. So does every attachment gone meanwhile: the app drops a photo that no note on this device uses, and a
     * note that is missing may be the one that does. A note from the trash was thrown away before and goes on as always,
     * so the trash can be emptied.
     *
     * The same brake works the other way. A sync removes from this device what was deleted in the cloud; when a device
     * that looks in a folder that is not the right one deleted there, that would be every note. So files deleted in the
     * cloud that this device still has as at the last sync, too many to remove here without asking ([asksFirst], with
     * the same limits) and with their content nowhere in the cloud any more, stay on this device and come back in
     * [CloudSyncReport.removed], with the deletion the question is about. A file that was moved in the cloud (its
     * content is there under another name) is removed here as before. The person's answer goes in [answers], by path:
     * [CloudSyncAnswer.restore] puts the file back in the cloud, as a new version on top of the deletion, otherwise it
     * is removed here after all. It counts once, and only while the cloud still has that deletion and the file is still
     * here as it was. [askedRemoved] is the [CloudSyncReport.removed] the last sync left, and works like [asked]: what
     * it named stays here until the answer, one more note deleted in the cloud meanwhile is then enough, an attachment
     * deleted meanwhile always joins, and a note from the trash goes. A file it named that a full cloud cleared since is
     * nowhere but here, and goes up as a new file. Each way is measured against the notes the other one leaves on this
     * device.
     *
     * A file the web app deleted ([CloudSyncEntry.byHand]) was meant to go: the web app has no folder that can be the
     * wrong one, and deletes only what the person does there, by throwing notes away or by going back to an earlier
     * moment. It is removed here as always, however many there are, and is never asked about. Once removed it is no
     * note of this device any more when the others are measured.
     *
     * [waiting], Android only: the conflicts the last sync left after comparing ([CloudSyncReport.waiting]). Which way
     * a file goes depends only on its cloud version, the file on this device and the version both last shared. So a
     * conflict that waits with all three as they were, and with its conflict copy still here
     * ([CloudSyncLocal.hasConflictCopy]), is the same conflict: it is reported again without downloading, merging or
     * touching a file, and a sync takes as long however many conflicts wait. When anything differs, or the copy is
     * gone, the file is compared as always. A choice comes first. One thing is not looked at again while a conflict
     * waits: whether the cloud can now give the version both last shared when it could not before (a plan with more
     * history). That note waits until something changes or the person chooses.
     *
     * Android only as well: a sync that ends clears the conflict copies of notes that are in no conflict any more
     * ([CloudSyncLocal.conflictCopies], #175), and says how many in [CloudSyncReport.copies].
     */
    fun sync(remote: CloudSyncRemote, local: CloudSyncLocal, tracked: MutableMap<String, CloudSyncBase>, checkActive: () -> Unit = {},
        seen: MutableMap<String, CloudSeenFile> = mutableMapOf(), progress: (Int, Int) -> Unit = { _, _ -> },
        maxFileBytes: Long = CloudCrypto.MAX_FILE_BYTES.toLong(), decisions: Map<String, CloudSyncDecision> = emptyMap(),
        folderMissing: Boolean = false, asked: List<CloudSyncMissing> = emptyList(), askedRemoved: List<CloudSyncMissing> = emptyList(),
        answers: Map<String, CloudSyncAnswer> = emptyMap(), waiting: List<CloudSyncWaiting> = emptyList(), persist: (Map<String, CloudSyncBase>) -> Unit): CloudSyncReport {
        checkActive()
        val result = CloudSyncReport()
        val choices = decisions.filterKeys { !isSpacePath(it) }
        val files = local.list().filterKeys { !isSpacePath(it) }
        val entries = remote.list().filter { !isSpacePath(it.path) }
        tracked.keys.removeAll { isSpacePath(it) }
        require(entries.map { it.path }.distinct().size == entries.size) { "Duplicate encrypted cloud paths" }
        val clouds = entries.associateBy { path(it.path) }
        for ((name, file) in files) {
            path(name)
            // Too big for one cloud file: it stays on this device as it is, nothing about it changes anywhere, the rest syncs.
            if (file.size > maxFileBytes) result.skipped += name
        }
        result.skipped.sort()
        for (entry in entries) require(entry.revision > 0) { "Invalid cloud file or revision" }
        seen.keys.retainAll(files.keys)
        // The deletions in the cloud the open question the other way is about, by path.
        val stays = askedRemoved.associate { it.path to it.revision }
        // A full free cloud clears notes that sat in the trash for 30 days; then the name can start over at revision 1.
        // That can also happen to a deletion the open question is about: this device has the only copy left, which goes up.
        val cleared = tracked.filter { (name, base) -> if (base.deleted) (clouds[name]?.revision ?: 0) < base.revision else name !in clouds && name in stays }.keys
        for ((name, base) in tracked) {
            path(name)
            require(base.revision > 0 && CloudCrypto.decode(base.hash).size == 32) { "Invalid saved cloud baseline" }
            if (name in cleared) continue
            require(clouds.containsKey(name)) { "A tracked cloud object disappeared. Local files were kept" }
            require(clouds.getValue(name).revision >= base.revision) { "Cloud history moved backwards. Local files were kept" }
        }
        // The files this device had at the last sync, for the brake on many deletions.
        val had = tracked.filterValues { !it.deleted }.keys.toList()
        // Decisions read `next`; `tracked` follows only once `next` is saved.
        val next = tracked.toMutableMap()
        var dirty = false
        var savedAt = System.currentTimeMillis()
        fun flush() {
            if (!dirty) return
            val saved = next.toMap()
            persist(saved)
            dirty = false
            savedAt = System.currentTimeMillis()
            tracked.clear()
            tracked.putAll(saved)
        }
        fun remember(path: String, base: CloudSyncBase) {
            next[path] = base
            dirty = true
            if (System.currentTimeMillis() - savedAt >= SAVE_EVERY_MS) flush()
        }
        fun remember(entry: CloudSyncEntry) = remember(entry.path, CloudSyncBase(entry.revision, entry.hash, entry.deleted))
        fun remember(saved: CloudSyncObject) = remember(saved.path, CloudSyncBase(saved.revision, saved.hash, saved.deleted))
        if (cleared.isNotEmpty()) { next -= cleared; dirty = true; flush() }
        val known = waiting.toSet()
        // [compared]: what the comparison saw, when it is the comparison itself that leaves this conflict and not a file
        // here that could not be read or written. [copied]: the conflict waited already and its copy is still here.
        fun conflict(entry: CloudSyncEntry, bytes: ByteArray? = null, compared: CloudSyncWaiting? = null, copied: Boolean = false) {
            result.conflicts++
            result.conflictPaths += entry.path
            result.conflictFiles += CloudSyncConflict(entry.path, entry.revision, entry.deleted, entry.path in files)
            if (!copied) local.conflict(entry.path, entry.revision, bytes ?: entry.bytes())
            if (compared != null) result.waiting += compared
        }
        fun upload(name: String, read: ByteArray?, baseRevision: Int) {
            val bytes = read ?: local.read(name)
            val saved = remote.write(name, bytes, baseRevision)
            require(saved.path == name && !saved.deleted && saved.bytes.contentEquals(bytes) && saved.revision == baseRevision + 1) { "Invalid cloud write acknowledgment" }
            remember(saved)
            result.uploaded++
            result.uploadedPaths += name
        }
        // The hash of a local file, read only when its size or time changed (or is unknown); the bytes come along only when just read.
        fun scan(name: String): Pair<String, ByteArray?> {
            val file = files.getValue(name)
            seen[name]?.takeIf { file.size >= 0 && file.modified > 0 && it.size == file.size && it.modified == file.modified }?.let { return it.hash to null }
            val bytes = local.read(name)
            val value = hash(bytes)
            seen[name] = CloudSeenFile(file.size, file.modified, value)
            return value to bytes
        }
        // The file as the decision saw it, or null when it changed or went away since; then nothing local is replaced.
        fun unchanged(name: String, localHash: String, read: ByteArray? = null): ByteArray? =
            read ?: runCatching { local.read(name) }.getOrNull()?.takeIf { hash(it) == localHash }
        fun replace(name: String, expected: ByteArray?, replacement: ByteArray?): Boolean = expected != null && local.compareAndSet(name, expected, replacement)
        // Both sides changed a note. When the changes do not overlap, measured against the version both last shared
        // (from the cloud's history, when it can still be read), one merged note goes both ways instead of a copy.
        // False: the two versions do not merge. Null: the file here could not be read or written, which a later sync tries again.
        fun merge(entry: CloudSyncEntry, base: CloudSyncBase?, localHash: String, read: ByteArray?, theirs: ByteArray): Boolean? {
            val mine = unchanged(entry.path, localHash, read) ?: return null
            if (mine.size > MERGE_BYTES || theirs.size > MERGE_BYTES) return false
            val old = if (base != null && !base.deleted) remote.base(entry.path, base.revision)?.takeIf { hash(it) == base.hash } else null
            val note = CloudNoteMerge.merge(old, mine, theirs) ?: return false
            val noteHash = hash(note)
            if (noteHash == entry.hash) {
                if (!local.compareAndSet(entry.path, mine, note)) return null
                remember(entry)
                result.downloaded++
                return true
            }
            if (noteHash != localHash && !local.compareAndSet(entry.path, mine, note)) return null
            upload(entry.path, note, entry.revision)
            return true
        }
        val removals = mutableListOf<() -> Unit>()
        // Files that are gone here while the cloud has them as at the last sync, and the content this device has now, by
        // fingerprint: a file that is gone while its content is still here was moved, not lost.
        val gone = mutableListOf<CloudSyncEntry>()
        val here = mutableSetOf<String>()
        // The other way: files deleted in the cloud that this device has as at the last sync, each with its fingerprint,
        // and the content the cloud has now. A file deleted there while its content is still there was moved.
        val taken = mutableListOf<Pair<CloudSyncEntry, String>>()
        val there = entries.filter { !it.deleted }.map { it.hash }.toSet()
        // A file deleted in the cloud is removed here, once it is certain that it is still here as it was.
        fun remove(entry: CloudSyncEntry, localHash: String) {
            if (replace(entry.path, unchanged(entry.path, localHash), null)) { remember(entry); result.deleted++ }
            else conflict(entry)
        }
        // A note deleted here is deleted in the cloud, once it is certain that it is still gone here.
        fun erase(entry: CloudSyncEntry): Boolean {
            if (!local.compareAndSet(entry.path, null, null)) { conflict(entry); return false }
            val saved = remote.delete(entry.path, entry.revision)
            require(saved.path == entry.path && saved.deleted && saved.revision == entry.revision + 1 && saved.hash == entry.hash) { "Invalid cloud delete acknowledgment" }
            remember(saved)
            result.deleted++
            return true
        }
        val settled = mutableSetOf<String>()
        fun settle(name: String, kept: ByteArray?) {
            local.settle(name, kept)
            settled += name
        }
        // The person chose for this file, changed in two places. Whatever the choice gives up stays somewhere: the
        // cloud's version in the cloud's history, this device's version in its trash. A file that changed again
        // under the choice stays a conflict.
        fun decide(entry: CloudSyncEntry, choice: CloudSyncChoice, localHash: String?, read: ByteArray?) {
            val name = entry.path
            result.decidedPaths += name
            // One side has no version: "both" is then the side that has one.
            val side = when {
                choice != CloudSyncChoice.BOTH -> choice
                localHash == null -> CloudSyncChoice.CLOUD
                entry.deleted -> CloudSyncChoice.PHONE
                else -> CloudSyncChoice.BOTH
            }
            when {
                // Nothing differs any more: only the copies are left.
                localHash == null && entry.deleted -> { remember(entry); settle(name, null) }
                localHash == entry.hash && !entry.deleted -> { remember(entry); settle(name, unchanged(name, entry.hash, read)) }
                side == CloudSyncChoice.PHONE && localHash != null -> { upload(name, read, entry.revision); settle(name, null) }
                side == CloudSyncChoice.PHONE -> removals.add { if (erase(entry)) settle(name, null) }
                side == CloudSyncChoice.CLOUD && entry.deleted -> removals.add {
                    val mine = unchanged(name, localHash!!)
                    if (mine != null && local.discard(name, mine, null)) { remember(entry); result.deleted++; settle(name, null) }
                    else conflict(entry)
                }
                side == CloudSyncChoice.CLOUD -> {
                    val theirs = entry.bytes()
                    val done = if (localHash == null) local.compareAndSet(name, null, theirs)
                        else unchanged(name, localHash, read)?.let { local.discard(name, it, theirs) } == true
                    if (done) { remember(entry); result.downloaded++; settle(name, theirs) }
                    else conflict(entry, theirs)
                }
                else -> {
                    // Both: this device's version goes on top in the cloud, the cloud's version becomes a note of its own.
                    // The upload comes first: when it fails nothing has changed, and whatever fails after it a later sync finishes.
                    val theirs = entry.bytes()
                    val twin = path(generateSequence(1) { it + 1 }.map { twinName(name, it) }.first { it !in files && it !in clouds && it !in next })
                    upload(name, read, entry.revision)
                    check(local.compareAndSet(twin, null, theirs)) { "The cloud's version could not be saved as a note of its own. It is still in its conflict copy" }
                    settle(name, theirs)
                    upload(twin, theirs, 0)
                }
            }
        }
        // Upload/download destinations before removing sources of archive/trash moves.
        val names = (files.keys + clouds.keys - result.skipped.toSet()).sortedWith(compareBy<String> { !it.startsWith("attachments/") }.thenBy { it })
        try {
            for ((done, name) in names.withIndex()) {
                checkActive()
                progress(done, names.size)
                val entry = clouds[name]
                val base = next[name]
                val (localHash, bytes) = if (name in files) scan(name) else null to null
                if (localHash != null) here += localHash
                // The newest version does not open. A change made here goes on top of it, which repairs the note; nothing else can be decided.
                if (entry?.bad == true) {
                    if (localHash == entry.hash) remember(entry)
                    else if (localHash != null) upload(name, bytes, entry.revision)
                    continue
                }
                if (entry == null) {
                    check(base == null)
                    if (localHash != null) upload(name, bytes, 0)
                    continue
                }
                val decision = choices[name]?.takeIf { it.revision == entry.revision && it.onPhone == (localHash != null) && (it.phoneHash == null || it.phoneHash == localHash) }
                if (decision != null) {
                    decide(entry, decision.choice, localHash, bytes)
                    continue
                }
                // All the comparison below looks at. A conflict the last sync left with exactly this waits on as it is.
                val compared = CloudSyncWaiting(name, CloudSyncBase(entry.revision, entry.hash, entry.deleted), localHash, base)
                if (compared in known && local.hasConflictCopy(name, entry.revision)) {
                    conflict(entry, compared = compared, copied = true)
                    continue
                }
                if (entry.deleted) {
                    when {
                        localHash == null -> remember(entry)
                        base?.deleted == true -> upload(name, bytes, entry.revision)
                        base != null && base.hash == localHash -> {
                            // The person's answer for this file, deleted in the cloud: only for the deletion the question was about.
                            val answer = answers[name]?.takeIf { it.revision == entry.revision }
                            if (answer != null) result.decidedPaths += name
                            when {
                                answer?.restore == true -> upload(name, bytes, entry.revision)
                                answer != null || entry.byHand -> removals.add { remove(entry, localHash) }
                                else -> taken += entry to localHash
                            }
                        }
                        else -> conflict(entry, compared = compared)
                    }
                    continue
                }
                if (localHash == null) {
                    if (base == null || base.deleted) {
                        if (local.compareAndSet(name, null, entry.bytes())) { remember(entry); result.downloaded++ }
                        else conflict(entry)
                    } else if (base.revision == entry.revision && base.hash == entry.hash) {
                        gone += entry
                    } else conflict(entry, compared = compared)
                    continue
                }
                when {
                    localHash == entry.hash -> remember(entry)
                    base != null && !base.deleted && base.hash == localHash && base.revision != entry.revision -> {
                        if (replace(name, unchanged(name, localHash, bytes), entry.bytes())) { remember(entry); result.downloaded++ }
                        else conflict(entry)
                    }
                    base != null && !base.deleted && base.revision == entry.revision && base.hash == entry.hash -> upload(name, bytes, entry.revision)
                    else -> {
                        val theirs = if (name.startsWith("notes/")) entry.bytes() else null
                        val merged = if (theirs == null) false else merge(entry, base, localHash, bytes, theirs)
                        if (merged != true) conflict(entry, theirs, compared.takeIf { merged == false })
                    }
                }
            }
            removals.forEach { checkActive(); it() }
            fun count(names: List<String>, kind: String) = names.count { it.startsWith(kind) && !it.startsWith(TRASH) }
            // The brake the other way, first: when it asks, every file deleted in the cloud whose content is nowhere there
            // any more stays on this device, also from the trash and the attachments, and is reported. A file that was
            // moved there is removed here as before. It is measured against the files this device had and still has,
            // without the ones that are gone here. A file the open question is about ([askedRemoved], the deletion it
            // named) stays for its answer and is not counted again; with a question open, one more note is enough, and
            // an attachment always stays.
            val lostThere = taken.filter { (entry, localHash) -> localHash !in there && stays[entry.path] != entry.revision }.map { it.first.path }
            val away = gone.map { it.path }.toSet()
            val mine = had.filter { next[it]?.deleted == false && it !in away }
            val asksThere = asksFirst(count(lostThere, "notes/"), count(mine, "notes/"), count(lostThere, "attachments/"), count(mine, "attachments/"), stays.isNotEmpty())
            for ((entry, localHash) in taken) {
                checkActive()
                if (localHash !in there && (asksThere || stays[entry.path] == entry.revision || (stays.isNotEmpty() && entry.path.startsWith("attachments/")))) result.removed += CloudSyncMissing(entry.path, entry.revision)
                else remove(entry, localHash)
            }
            // The brake on many deletions: when it asks first, every file whose content is gone stays in the cloud, also
            // from the trash and the attachments, and is reported. A file that was moved goes as before. What is lost is
            // measured against what this device had at the last sync and this sync has not deleted since (an answer, or
            // a deletion the cloud brought, also one that waits above): the notes that are left are all the notes there are.
            // A file the open question is about ([asked], in the cloud version it named) waits for its answer and is
            // not counted again; with a question open, one more lost note is enough, and a lost attachment always waits.
            val waits = asked.associate { it.path to it.revision }
            val lost = gone.filter { it.hash !in here && waits[it.path] != it.revision }.map { it.path }
            val leaving = result.removed.map { it.path }.toSet()
            val kept = had.filter { next[it]?.deleted == false && it !in leaving }
            val asks = asksFirst(count(lost, "notes/"), count(kept, "notes/"), count(lost, "attachments/"), count(kept, "attachments/"), folderMissing || waits.isNotEmpty())
            for (entry in gone) {
                checkActive()
                if (entry.hash !in here && (asks || waits[entry.path] == entry.revision || (waits.isNotEmpty() && entry.path.startsWith("attachments/")))) result.missing += CloudSyncMissing(entry.path, entry.revision) else erase(entry)
            }
            // A file the person chose for that is in no conflict now, whatever settled it, leaves no copy behind.
            for (name in choices.keys) if (name !in settled && name !in result.conflictPaths && name !in result.skipped) settle(name, null)
            // Extra copies (#175). A conflict that ended without a choice on this device (settled on another device,
            // made the same by hand, merged after a change here) left its copy behind, on a card that stands for no
            // choice. So a note with copies that this sync compared and that is in no conflict now loses them like
            // after a choice: a copy that is the note itself goes, any other moves to this device's trash. They stay
            // where the sync decided nothing about the note (too big, a newest version that does not open, waiting for
            // an answer), where it knows no note at all, also no deleted one in the cloud (a copy that was moved, to
            // the archive for one) and in the trash. A copy that cannot be moved now stays too, with the way out on
            // its own card: clearing up never stops a sync.
            val undecided = result.skipped.toSet() + result.conflictPaths + result.missing.map { it.path } + result.removed.map { it.path }
            for (name in local.conflictCopies()) {
                if (!name.startsWith("notes/") || name.startsWith(TRASH) || name in settled || name in undecided) continue
                if (name !in files && name !in clouds || clouds[name]?.bad == true) continue
                checkActive()
                // The note itself is the version the cloud has: a copy of what was changed here since moves to the trash like any other.
                val base = next[name]
                val kept = if (base != null && !base.deleted) runCatching { local.read(name) }.getOrNull()?.takeIf { hash(it) == base.hash } else null
                result.copies += try { local.settle(name, kept) } catch (_: Exception) { result.copiesStuck++; continue }
            }
            progress(names.size, names.size)
        } catch (error: Throwable) {
            // Keep what was done; the error that stopped the sync is the one to report.
            runCatching { flush() }
            throw error
        }
        flush()
        return result
    }

    /**
     * The cloud side for [sync], kept up to date from the changes feed so a sync only reads what changed. [index] is
     * updated in place and [save] keeps it, so a first sync cut off halfway goes on from where it was. [read] gives a
     * manifest, or null for a file cleared from a full free cloud after 30 days in the trash; [download] gives the
     * file's bytes from its manifest, only for a file that is missing or different here.
     *
     * A deleted file gets [CloudIndexedFile.byHand] when its encrypted manifest says the web app threw it away, as
     * this very version ([CloudManifest.byHand]). What the server says about who deleted a file does not count: only a
     * device with the key can write that, and it cannot be moved to another version. A file deleted forever
     * ([CloudManifest.purged]) gets none: that also goes on top of a deletion some other device made, and leaves no
     * history that says which. Nor does a file in a shared space ([skipBad]), where another person writes the
     * manifests. In every doubt a file gets none, and [sync] asks as for any other.
     *
     * A file whose path this sync does not take ([path]: outside the note and attachment folders, hidden, or named
     * like a copy a device keeps for itself) is left out, in your own cloud too: it is no file of this device, it is
     * never counted as missing, and it does not stop the sync of the others.
     */
    fun remoteFiles(index: CloudRemoteIndex, changes: (Long) -> CloudChanges, read: (String) -> CloudManifest?, download: (CloudManifest) -> ByteArray,
        checkActive: () -> Unit = {}, save: () -> Unit = {}, progress: (Int, Int) -> Unit = { _, _ -> },
        // In a shared space another person writes the files: one bad one is left out instead of stopping the sync for everyone.
        skipBad: ((String) -> Boolean)? = null): List<CloudSyncEntry> {
        do {
            checkActive()
            val page = changes(index.cursor)
            for (change in page.changes) {
                if (index.objects[change.id]?.revision == change.revision) index.pending.remove(change.id)
                else index.pending[change.id] = change.revision
            }
            require(!page.hasMore || page.cursor > index.cursor) { "Invalid cloud changes cursor" }
            index.cursor = page.cursor
        } while (page.hasMore)
        save()
        val loaded = mutableMapOf<String, ByteArray>()
        var kept = 0
        var savedAt = System.currentTimeMillis()
        val waiting = index.pending.keys.toList()
        // The version before stays, marked: a path with a baseline must not vanish. A later good version replaces it.
        fun leaveOut(id: String) {
            val revision = index.pending.remove(id)
            index.objects[id]?.let { old -> index.objects[id] = old.copy(revision = revision ?: old.revision, bad = true) }
        }
        try {
            for ((done, id) in waiting.withIndex()) {
                checkActive()
                progress(done, waiting.size)
                val file = try { read(id) } catch (_: CloudBadFile) { leaveOut(id); continue }
                if (file == null) { index.pending.remove(id); index.objects.remove(id); continue }
                require(file.id == id && file.revision > 0) { "Invalid cloud file or revision" }
                if (runCatching { path(file.path) }.isFailure || skipBad?.invoke(file.path) == true) { index.pending[id] = file.revision; leaveOut(id); continue }
                index.pending.remove(id)
                val byHand = skipBad == null && file.deleted && !file.purged && file.byHand == file.revision
                index.objects[id] = CloudIndexedFile(file.path, file.revision, file.deleted, file.hash, byHand = byHand)
                file.bytes?.let { if (kept + it.size <= KEPT_BYTES) { loaded[id] = it; kept += it.size } }
                if (System.currentTimeMillis() - savedAt >= SAVE_EVERY_MS) { save(); savedAt = System.currentTimeMillis() }
            }
        } catch (error: Throwable) {
            runCatching { save() }
            throw error
        }
        if (waiting.isNotEmpty()) save()
        return index.objects.map { (id, item) ->
            CloudSyncEntry(item.path, item.revision, item.deleted, item.hash, item.bad, item.byHand) {
                loaded.remove(id) ?: requireNotNull(read(id)) { "Cloud file changed during sync. Local files were kept" }.let {
                    // The current version, like the web: the free plan locks older versions, never the newest.
                    require(it.revision == item.revision && it.path == item.path && it.hash == item.hash) { "Cloud file changed during sync. Local files were kept" }
                    download(it)
                }
            }
        }
    }
}

/**
 * The question a sync leaves when many files are gone from this device ([CloudSyncEngine.asksFirst], design A10): which
 * answers may go to a sync, and what the app says about the files that wait.
 */
object CloudMissing {
    /** The notes the question is about: the heading counts these. A note that was in the trash is not one of them. */
    fun notes(files: List<CloudSyncMissing>): List<CloudSyncMissing> = files.filter { it.path.startsWith("notes/") && !it.path.startsWith(CloudSyncEngine.TRASH) }
    fun attachments(files: List<CloudSyncMissing>): List<CloudSyncMissing> = files.filter { it.path.startsWith("attachments/") }
    fun trashed(files: List<CloudSyncMissing>): List<CloudSyncMissing> = files.filter { it.path.startsWith(CloudSyncEngine.TRASH) }

    /**
     * The person's answer as choices for [CloudSyncEngine.sync]: [restore] brings the files back to this device,
     * otherwise they are deleted in the cloud too. The engine cannot tell such a choice from one for a file changed in
     * two places, and that one also counts for a file this device has no shared state of: there "delete in the cloud
     * too" would delete a note that a sync would simply bring in. So an answer goes only for a file the person saw
     * ([shown]) that the last sync still asked about in that cloud version ([asked]) and that this device still shares
     * in that version ([tracked]).
     */
    fun answers(shown: List<CloudSyncMissing>, asked: List<CloudSyncMissing>, tracked: Map<String, CloudSyncBase>, restore: Boolean): Map<String, CloudSyncDecision> {
        val waiting = asked.toSet()
        return shown.filter { file -> file in waiting && tracked[file.path]?.let { !it.deleted && it.revision == file.revision } == true }
            .associate { it.path to CloudSyncDecision(if (restore) CloudSyncChoice.CLOUD else CloudSyncChoice.PHONE, it.revision, onPhone = false) }
    }

    /**
     * The person's answer for files deleted in the cloud that wait on this device ([CloudSyncReport.removed]), as
     * answers for [CloudSyncEngine.sync]: [restore] puts them back in the cloud, otherwise they are removed here too.
     * An answer goes only for a file the person saw ([shown]) that the last sync still asked about, with that deletion
     * ([asked]). The engine itself takes it only while the cloud still has that deletion and the file is here as it was.
     */
    fun removedAnswers(shown: List<CloudSyncMissing>, asked: List<CloudSyncMissing>, restore: Boolean): Map<String, CloudSyncAnswer> {
        val waiting = asked.toSet()
        return shown.filter { it in waiting }.associate { it.path to CloudSyncAnswer(it.revision, restore) }
    }

    /**
     * What the app says about files that wait: [title] and [card] on the card in the notes list, [body], [names] and
     * [also] in the window, [restore] and [delete] on its buttons, [status] in the sync message.
     */
    class Words(val title: String, val card: String, val body: String, val names: String, val also: String?, val restore: String, val delete: String, val status: String)

    private fun some(count: Int, one: String, more: String): String = if (count == 1) "1 $one" else "$count $more"

    /**
     * [group]: the name of the shared group the files are in (empty when it has none), null for the own notes.
     * [folderGone]: the notes folder itself was not there. [removed]: the files were deleted in the cloud and wait on
     * this phone ([CloudSyncReport.removed]); otherwise they are gone from this phone and wait in the cloud. Null when
     * nothing waits.
     */
    fun words(files: List<CloudSyncMissing>, notesFolder: String, attachmentsFolder: String, folderGone: Boolean = false, group: String? = null, removed: Boolean = false): Words? {
        if (files.isEmpty()) return null
        if (removed) return removedWords(files, group)
        val notes = notes(files)
        val attached = attachments(files)
        val trashed = trashed(files)
        // The heading counts the notes. Without any it counts the attached files: a folder of attachments that is gone.
        val onlyFiles = notes.isEmpty() && attached.isNotEmpty()
        val main = if (notes.isNotEmpty()) notes else if (onlyFiles) attached else trashed
        val count = main.size
        val one = count == 1
        val what = if (onlyFiles) some(count, "attached file", "attached files") else some(count, "note", "notes")
        val are = if (one) "is" else "are"
        val goneFolder = folderGone && group == null && notes.isNotEmpty()
        val title = when {
            group != null -> "$what of ${if (group.isEmpty()) "a shared group" else "\"$group\""} $are missing on this phone"
            goneFolder -> "Your notes folder is missing on this phone"
            else -> "$what $are missing on this phone"
        }
        val was = if (one) "It was" else "They were"
        val still = if (one) "It is still" else "They are still"
        // Said about the files that wait only: the same sync may have deleted other things in the cloud, as it should.
        val safe = when {
            group != null -> "$still in the group"
            goneFolder -> "${if (one) "Your note is" else "Your $count notes are"} still in your cloud"
            else -> "$still in your cloud"
        }
        val body = when {
            group != null -> "$was in this group's folder at the last sync and $are not there now. $safe."
            goneFolder -> "\"$notesFolder\" was there at the last sync and is gone now. $safe."
            // Attachments alone: the notes are here and show them.
            onlyFiles -> "$was in \"$attachmentsFolder\" at the last sync and $are not there now. $safe. Notes that show ${if (one) "it" else "them"} lose ${if (one) "it" else "them"} if you delete ${if (one) "it" else "them"}."
            else -> "$was in \"$notesFolder\" at the last sync and $are not there now. $safe."
        }
        val names = main.take(5).joinToString(", ") { file -> file.path.substringAfterLast('/').let { if (file.path.startsWith("notes/") && it.endsWith(".md", true)) it.dropLast(3) else it } } +
            if (count > 5) " and ${count - 5} more" else ""
        // What waits with them, under the same answer: the attached files, and the notes that were in the trash.
        val moreFiles = if (onlyFiles) 0 else attached.size
        val moreTrashed = if (notes.isEmpty() && !onlyFiles) 0 else trashed.size
        val more = listOfNotNull(moreFiles.takeIf { it > 0 }?.let { some(it, "attached file", "attached files") },
            moreTrashed.takeIf { it > 0 }?.let { some(it, "note from the trash", "notes from the trash") })
        val also = more.takeIf { it.isNotEmpty() }?.let { "Also missing: ${it.joinToString(" and ")}. The same choice goes for ${if (moreFiles + moreTrashed == 1) "it" else "them"}." }
        // The number on the button is the number of files it deletes: with more waiting than the heading counts, all of them.
        val number = if (more.isEmpty()) "$count" else "all ${files.size} files"
        return Words(title, "$safe. Choose what should happen.", body, names, also,
            if (files.size == 1) "Put it back on this phone" else "Put them back on this phone",
            if (group != null) "Delete $number for everyone" else "Delete $number from the cloud too",
            "$title. $safe: tap Review to choose.")
    }

    /**
     * The same words the other way: the files were deleted in the cloud (or in the group) and are still on this phone.
     * The safe answer puts them back there, and the number on the other button is the number of files it removes here.
     */
    private fun removedWords(files: List<CloudSyncMissing>, group: String?): Words {
        val notes = notes(files)
        val attached = attachments(files)
        val trashed = trashed(files)
        val onlyFiles = notes.isEmpty() && attached.isNotEmpty()
        val main = if (notes.isNotEmpty()) notes else if (onlyFiles) attached else trashed
        val count = main.size
        val one = count == 1
        val what = if (onlyFiles) some(count, "attached file", "attached files") else some(count, "note", "notes")
        val was = if (one) "was" else "were"
        val where = if (group != null) "in the group" else "in your cloud"
        val title = if (group != null) "$what of ${if (group.isEmpty()) "a shared group" else "\"$group\""} $was deleted in the group" else "$what $was deleted in your cloud"
        val safe = "${if (one) "It is still" else "They are still"} on this phone"
        val them = if (one) "it" else "them"
        val body = "${if (one) "It was" else "They were"} $where at the last sync and $was deleted there since. $safe." +
            // Attachments alone: the notes are here and show them.
            if (onlyFiles) " Notes that show $them lose $them if you remove $them." else ""
        val names = main.take(5).joinToString(", ") { file -> file.path.substringAfterLast('/').let { if (file.path.startsWith("notes/") && it.endsWith(".md", true)) it.dropLast(3) else it } } +
            if (count > 5) " and ${count - 5} more" else ""
        val moreFiles = if (onlyFiles) 0 else attached.size
        val moreTrashed = if (notes.isEmpty() && !onlyFiles) 0 else trashed.size
        val more = listOfNotNull(moreFiles.takeIf { it > 0 }?.let { some(it, "attached file", "attached files") },
            moreTrashed.takeIf { it > 0 }?.let { some(it, "note from the trash", "notes from the trash") })
        val also = more.takeIf { it.isNotEmpty() }?.let { "Also deleted there: ${it.joinToString(" and ")}. The same choice goes for ${if (moreFiles + moreTrashed == 1) "it" else "them"}." }
        val number = if (more.isEmpty()) "$count" else "all ${files.size} files"
        val back = if (files.size == 1) "Put it back" else "Put them back"
        return Words(title, "$safe. Choose what should happen.", body, names, also,
            if (group != null) "$back for everyone" else "$back in the cloud",
            "Remove $number from this phone too",
            "$title. $safe: tap Review to choose.")
    }

    /**
     * What an answer did, for the person: the files it was [applied] to, and how many of the files they saw still wait
     * ([left]). [inGroup]: they are a shared group's. A free cloud brings a deleted file back for 30 days, a plan with
     * more history for longer: 30 days is true for both. [removed]: the answer was for files deleted in the cloud that
     * waited on this phone; a file deleted forever there is in no trash, so that one is not promised.
     */
    fun done(applied: List<CloudSyncMissing>, restore: Boolean, inGroup: Boolean, left: Int = 0, removed: Boolean = false): String {
        val waits = if (left > 0) " ${some(left, "file still waits", "files still wait")}: tap Review." else ""
        if (applied.isEmpty()) return if (left > 0) "Nothing was changed.$waits" else "Nothing was changed: the files you saw do not wait for an answer any more."
        val notes = notes(applied).size
        val rest = applied.size - notes
        val what = listOfNotNull(notes.takeIf { it > 0 }?.let { some(it, "note", "notes") },
            rest.takeIf { it > 0 }?.let { if (notes > 0) some(it, "other file", "other files") else some(it, "file", "files") }).joinToString(" and ")
        val one = applied.size == 1
        if (removed) return when {
            restore -> "$what ${if (one) "is" else "are"} back in the ${if (inGroup) "group" else "cloud"}."
            inGroup -> "Removed $what from this phone too."
            else -> "Removed $what from this phone too. The cloud's trash may still have ${if (one) "it" else "them"}."
        } + waits
        return when {
            restore -> "$what ${if (one) "is" else "are"} back on this phone."
            inGroup -> "Deleted $what for everyone."
            else -> "Deleted $what in the cloud too. You can bring ${if (one) "it" else "them"} back from the cloud's trash for 30 days."
        } + waits
    }
}

data class CloudCurrentFile(val id: String, val revision: Int, val deleted: Boolean)
/** A file as it was at a moment; `revision` is null when a full free cloud cleared that version. */
data class CloudMomentFile(val id: String, val revision: Int?, val deleted: Boolean, val locked: Boolean, val cleared: Boolean)
sealed interface CloudMomentStep {
    data class Restore(val id: String, val revision: Int, val baseRevision: Int) : CloudMomentStep
    data class Delete(val id: String, val baseRevision: Int) : CloudMomentStep
}

/** The time machine, like the web app's: steps through the minutes with a change and restores a moment as new versions. */
object CloudTimeMachine {
    /** The last change time of each minute with a change, oldest first. */
    fun steps(times: List<String>): List<String> = times.groupBy { it.take(16) }.values.map { it.max() }.sorted()

    /** Files from then that the free plan cannot open or that were cleared; a moment comes back whole or not at all. */
    fun unavailable(current: List<CloudCurrentFile>, then: List<CloudMomentFile>): List<CloudMomentFile> {
        val revisions = current.associate { it.id to it.revision }
        return then.filter { (it.locked || it.cleared) && revisions[it.id] != it.revision }
    }

    /** Files from then come back, files made later move to the trash; nothing is erased. */
    fun restorePlan(current: List<CloudCurrentFile>, then: List<CloudMomentFile>): List<CloudMomentStep> {
        require(unavailable(current, then).isEmpty()) { "JotDrop Plus restores this moment" }
        val old = then.associateBy { it.id }
        return current.mapNotNull { file ->
            val version = old[file.id]
            when {
                version?.revision == file.revision -> null
                version == null || version.deleted -> if (file.deleted) null else CloudMomentStep.Delete(file.id, file.revision)
                else -> CloudMomentStep.Restore(file.id, requireNotNull(version.revision), file.revision)
            }
        }
    }
}
