package com.diexar.keepcapture

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.withLock
import java.io.ByteArrayOutputStream
import java.util.UUID

/** Strict SAF reads: provider failures must never look like locally deleted files. */
class CloudVaultAdapter(
    private val context: Context,
    private val beforeMutation: (String, String?, String?) -> Unit = { _, _, _ -> },
    private val afterMutation: () -> Unit = {},
    // Only for saving recovery copies: one local file, like a captured note, never two sync systems.
    private val allowOtherSync: Boolean = false,
    // A shared space: its notes and attachments together in notes/Shared/<id>/, under the same cloud paths as a vault.
    private val spaceId: String? = null,
    // Another adapter for the same folders checked them just now and the sync that follows starts with [list], which
    // checks them again: this one does not check them a third time when it is made.
    checked: Boolean = false,
) : CloudSyncLocal {
    private val treeUri = requireNotNull(Storage.getVaultUri(context)) { "Choose a local vault in Settings first" }
    private val vaultNotes = CloudCrypto.safePath(Storage.getSubfolder(context))
    private val notes = if (spaceId != null) "$vaultNotes/Shared/$spaceId" else vaultNotes
    private val assets = if (spaceId != null) "$notes/attachments" else CloudCrypto.safePath(Storage.resolveAssetsFolder(context))
    private val legacyAssets = if (spaceId != null) assets else "$notes/.attachments"
    private val tree = requireNotNull(DocumentFile.fromTreeUri(context, treeUri)) { "Local vault is unavailable" }
    val binding = listOf(treeUri.toString(), notes, assets).joinToString("\n")

    companion object {
        /** The same binding as an adapter would have, without opening the folder. */
        fun binding(context: Context): String? = Storage.getVaultUri(context)?.let {
            listOf(it.toString(), CloudCrypto.safePath(Storage.getSubfolder(context)), CloudCrypto.safePath(Storage.resolveAssetsFolder(context))).joinToString("\n")
        }
    }

    /**
     * One operation on the folders asks the provider for a folder's children once. On a slow phone that query takes
     * half a second for a few hundred notes, and one operation used to ask for the same folder up to ten times: to check
     * the folders, to find the file, to find its copies, to check that a new name is free. [holding] keeps the answers
     * for the operation it wraps, by folder; the operation has the folders locked for the rest of the app all that time.
     * What the operation writes or deletes itself ([changing]) drops them all, so what it looks at after that is asked
     * again. Before it makes a folder, or a file under a note's or an attachment's own name, it asks at that moment
     * whether the name is free ([childrenNow]): another app can have taken it since. A file's content is never kept: it
     * is read, and compared, right before it is replaced.
     */
    private var held: MutableMap<String, List<Child>>? = null
    private inline fun <T> holding(block: () -> T): T {
        check(held == null) { "A local folder operation is already running" }
        held = mutableMapOf()
        try { return block() } finally { held = null }
    }
    /** A write or a deletion by the operation itself: after it the folders are not as they were [held]. */
    private inline fun <T> changing(block: () -> T): T = try { block() } finally { held?.clear() }
    /** A folder's children as they are now, not as the operation [held] them. */
    private fun childrenNow(parent: DocumentFile): List<Child> {
        held?.remove(DocumentsContract.getDocumentId(parent.uri))
        return children(parent)
    }

    init {
        require(assets != notes && !notes.startsWith("$assets/") && assets != "$notes/Archive" && assets != "$notes/Trash") { "Note and attachment folders overlap" }
        require(assets == legacyAssets || !assets.startsWith("$notes/")) { "Keep custom attachments outside the note folder" }
        check(tree.canRead() && tree.canWrite()) { "Local vault permission is missing. Choose the folder again in Settings" }
        if (!checked) holding { validate() }
    }

    fun validateBinding() {
        check(Storage.getVaultUri(context) == treeUri && Storage.getSubfolder(context) == vaultNotes && (spaceId != null || Storage.resolveAssetsFolder(context) == assets)) { "Vault settings changed. Pause and re-enable cloud sync for the intended folder" }
    }

    fun validate() {
        validateBinding()
        for (folder in listOf(notes, assets, legacyAssets).distinct()) {
            var current = tree
            for (segment in listOf("") + folder.split('/')) {
                val entries = children(current)
                check(allowOtherSync || entries.none { it.name.lowercase() in setOf(".stfolder", ".stignore", ".stversions") }) { "Syncthing markers found. Never run two sync systems on the same vault" }
                if (segment.isEmpty()) continue
                val next = entries.firstOrNull { it.name == segment } ?: break
                check(next.directory) { "Local folder path is occupied by a file" }
                current = next.file
            }
        }
    }

    private fun folder(path: String, create: Boolean): DocumentFile? {
        var current = tree
        for (segment in path.split('/')) {
            val entries = children(current)
            check(allowOtherSync || entries.none { it.name.lowercase() in setOf(".stfolder", ".stignore", ".stversions") }) { "Syncthing markers found. Cloud sync stopped" }
            // Before the folder is made it is looked for once more: another app can have made it since.
            val found = entries.firstOrNull { it.name == segment } ?: if (create) childrenNow(current).firstOrNull { it.name == segment } else null
            current = if (found != null) found.also { check(it.directory) { "Local folder path is occupied" } }.file
                else if (create) {
                    val uri = changing { DocumentsContract.createDocument(context.contentResolver, current.uri, DocumentsContract.Document.MIME_TYPE_DIR, segment) } ?: error("Could not create local folder")
                    requireNotNull(DocumentFile.fromSingleUri(context, uri))
                } else return null
        }
        return current
    }

    /** False when this folder itself is gone, so a file missing from it says nothing about that file. */
    fun hasFolder(): Boolean = folder(notes, false) != null

    private fun localPath(path: String): String {
        CloudSyncEngine.path(path, allowPreserved = true)
        return if (path.startsWith("notes/")) "$notes/${path.removePrefix("notes/")}" else "$assets/${path.removePrefix("attachments/")}"
    }

    private fun candidates(path: String): List<DocumentFile> {
        val mapped = localPath(path)
        val paths = if (path.startsWith("attachments/")) listOf(mapped, "$legacyAssets/${path.removePrefix("attachments/")}").distinct() else listOf(mapped)
        return paths.mapNotNull { local -> folder(local.substringBeforeLast('/'), false)?.let { children(it).firstOrNull { child -> child.name == local.substringAfterLast('/') }?.file } }
    }

    private fun find(path: String): DocumentFile? = candidates(path).firstOrNull()

    private fun read(file: DocumentFile): ByteArray {
        check(file.isFile) { "Expected a local file" }
        // The sync leaves files over the plan's maximum alone; this is the largest any plan allows.
        require(file.length() <= CloudCrypto.MAX_CHUNKED_BYTES) { "Local file exceeds the 200 MB sync limit" }
        return (context.contentResolver.openInputStream(file.uri) ?: error("Local file could not be read")).use { input ->
            val output = ByteArrayOutputStream(file.length().toInt().coerceAtLeast(8192))
            val buffer = ByteArray(8192)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                require(output.size() + count <= CloudCrypto.MAX_CHUNKED_BYTES) { "Local file exceeds the 200 MB sync limit" }
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
    }

    fun verifyPending(path: String, original: String?, replacement: String?): Boolean {
        val values = candidates(path).map { CloudSyncEngine.hash(read(it)) }.distinct()
        if (values.size > 1) return false
        val current = values.firstOrNull()
        return current == original || current == replacement
    }

    private fun preserved(name: String): Boolean = name.contains(".cloud-conflict-") || name.contains(".cloud-recovery-")

    /**
     * A folder's children with name, type, size and time from one provider query. Asking a DocumentFile for its name
     * or type is a query per file, which made each sync step thousands of queries in a big folder.
     */
    private class Child(val file: DocumentFile, val name: String, val directory: Boolean, val size: Long, val modified: Long)
    private fun children(parent: DocumentFile): List<Child> {
        val folder = DocumentsContract.getDocumentId(parent.uri)
        held?.get(folder)?.let { return it }
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, folder)
        val columns = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED)
        val result = mutableListOf<Child>()
        val names = mutableSetOf<String>()
        val cursor = context.contentResolver.query(uri, columns, null, null, null) ?: error("Could not read the local folder. No deletions were inferred")
        cursor.use {
            while (it.moveToNext()) {
                val id = it.getString(0) ?: error("Invalid local document identity")
                val name = it.getString(1) ?: error("Invalid local filename")
                check(names.add(name)) { "Ambiguous duplicate local filenames" }
                val directory = it.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR
                // A provider without a size or time: then the file counts as changed and is read.
                val size = if (it.isNull(3)) -1L else it.getLong(3)
                val modified = if (it.isNull(4)) -1L else it.getLong(4)
                result += Child(requireNotNull(DocumentFile.fromSingleUri(context, DocumentsContract.buildDocumentUriUsingTree(treeUri, id))), name, directory, size, modified)
            }
        }
        held?.put(folder, result)
        return result
    }

    // The files of the last list(), so reading one does not search its folder again.
    private val listed = mutableMapOf<String, DocumentFile>()
    // The conflict copies the last list() passed, each as its note's path and the cloud version it holds.
    private val copied = mutableSetOf<Pair<String, Int>>()

    override fun hasConflictCopy(path: String, revision: Int): Boolean = (path to revision) in copied

    // A shared group's copies stay where they are (#175): [trash] would put them in a Trash folder inside the group's
    // folder, and the app shows only the trash of the own notes.
    override fun conflictCopies(): Set<String> = if (spaceId != null) emptySet() else copied.mapTo(mutableSetOf()) { it.first }

    override fun list(): Map<String, CloudLocalFile> = runBlocking {
        Storage.noteWriteMutex.withLock {
            synchronized(Storage.cloudFileLock) {
            // Een tijdens deze sync mislukte notitie-write laat een halve notitie plus journaal achter; die niet uploaden.
            // This can write a note, so it comes before the folders are looked at and held.
            check(Storage.recoverInterruptedNoteWrite(context)) { "A note was not saved completely. Sync again; if this repeats, open that note in JotDrop to keep the change as a copy or discard it" }
            holding {
            validate()
            val result = linkedMapOf<String, CloudLocalFile>()
            listed.clear()
            copied.clear()
            fun walk(directory: DocumentFile, prefix: String, attachments: Boolean, depth: Int = 0) {
                require(depth <= 16) { "Cloud folder nesting exceeds the sync limit" }
                for (child in children(directory)) {
                    val name = child.name
                    if (preserved(name)) {
                        // The same files as [copies] finds for a note, seen here on the way.
                        if (!child.directory) CloudSyncEngine.conflictOriginal("$prefix/$name")?.let { note -> CloudSyncEngine.conflictRevision("$prefix/$name")?.let { copied += note to it } }
                        continue
                    }
                    if (name.startsWith('.')) {
                        check(name.lowercase() !in setOf(".stfolder", ".stignore", ".stversions")) { "Syncthing markers found. Cloud sync stopped" }
                        continue
                    }
                    val path = "$prefix/$name"
                    // A space keeps its attachments inside its note folder; they are listed once, as attachments.
                    if (spaceId != null && !attachments && depth == 0 && child.directory && name == "attachments") continue
                    if (child.directory) walk(child.file, path, attachments, depth + 1)
                    else if (attachments || name.endsWith(".md", true)) {
                        CloudSyncEngine.path(path)
                        val old = listed[path]
                        if (old == null) {
                            listed[path] = child.file
                            result[path] = CloudLocalFile(child.size, child.modified)
                        } else require(read(old).contentEquals(read(child.file))) { "Legacy and configured attachments differ. Resolve them before syncing" }
                    }
                }
            }
            folder(notes, false)?.let { walk(it, "notes", false) }
            for (path in listOf(assets, legacyAssets).distinct()) folder(path, false)?.let { walk(it, "attachments", true) }
            result
            }
            }
        }
    }

    override fun read(path: String): ByteArray = runBlocking {
        Storage.noteWriteMutex.withLock {
            synchronized(Storage.cloudFileLock) {
                read(listed[path] ?: find(path) ?: error("Expected a local file. No deletions were inferred"))
            }
        }
    }

    /** A file as it is here now: [bytes] only when it is at most the asked size. */
    class Current(val bytes: ByteArray?, val size: Long, val saved: Long)

    /** The file as it is here now and when it was saved, or null when it is not here: for comparing a file changed in two places. Its content comes along up to [maxBytes]. */
    fun current(path: String, maxBytes: Int): Current? = runBlocking {
        Storage.noteWriteMutex.withLock {
            synchronized(Storage.cloudFileLock) {
                find(path)?.let { file -> file.length().let { size -> Current(if (size <= maxBytes) read(file) else null, size, file.lastModified()) } }
            }
        }
    }

    private fun writeNew(path: String, bytes: ByteArray): DocumentFile {
        val mapped = localPath(path)
        val parent = folder(mapped.substringBeforeLast('/'), true) ?: error("Local folder is unavailable")
        // A note's or an attachment's own name can be taken by another app at any moment, so whether it is free is asked
        // now. A copy's name is JotDrop's own (a version number, a fingerprint or a random part in it): for that what was
        // held is enough, and a name the provider gives instead is refused below.
        val taken = if (preserved(mapped.substringAfterLast('/'))) children(parent) else childrenNow(parent)
        check(taken.none { it.name == mapped.substringAfterLast('/') }) { "Local destination already exists" }
        val uri = changing { DocumentsContract.createDocument(context.contentResolver, parent.uri, if (path.endsWith(".md", true)) "text/markdown" else "application/octet-stream", mapped.substringAfterLast('/')) } ?: error("Could not create local file")
        val target = requireNotNull(DocumentFile.fromSingleUri(context, uri))
        if (target.name != mapped.substringAfterLast('/')) { changing { target.delete() }; error("Provider changed the destination filename") }
        write(target, bytes)
        return target
    }

    private fun write(target: DocumentFile, bytes: ByteArray) {
        changing { (context.contentResolver.openOutputStream(target.uri, "wt") ?: error("Could not write local file")).use { it.write(bytes) } }
        check(read(target).contentEquals(bytes)) { "Local write verification failed. Preserved copies were kept" }
    }

    private fun copyName(path: String, suffix: String): String {
        val extension = path.lastIndexOf('.').takeIf { it > path.lastIndexOf('/') }
        return if (extension != null) path.substring(0, extension) + suffix + path.substring(extension) else path + suffix
    }

    /** The copy written now, or null when the same copy was already there (that one is never ours to remove). */
    private fun preserve(path: String, bytes: ByteArray, suffix: String): DocumentFile? {
        var name = copyName(path, suffix)
        val old = find(name)
        if (old != null) {
            if (read(old).contentEquals(bytes)) return null
            name = copyName(path, "$suffix-${UUID.randomUUID()}")
        }
        return writeNew(name, bytes)
    }

    fun recoverUpload(path: String, bytes: ByteArray): Unit = runBlocking {
        Storage.noteWriteMutex.withLock {
            synchronized(Storage.cloudFileLock) { holding {
                validate()
                CloudSyncEngine.path(path)
                preserve(path, bytes, ".cloud-recovery-${CloudSyncEngine.hash(bytes).take(12)}")
            } }
        }
    }

    /**
     * A copy leaves the notes for the trash, verified there before it goes here. A copy never syncs, so it stays on
     * this phone. One that is in the trash already stays as it is.
     */
    private fun trash(file: DocumentFile, name: String, from: String) {
        if (from == "notes/Trash") return
        val bytes = read(file)
        val target = "notes/Trash/$name"
        val old = find(target)
        if (old == null) writeNew(target, bytes)
        else if (!read(old).contentEquals(bytes)) writeNew(copyName(target, "-${UUID.randomUUID()}"), bytes)
        check(changing { file.delete() }) { "Local deletion failed. The copy was kept" }
    }

    override fun compareAndSet(path: String, expected: ByteArray?, replacement: ByteArray?): Boolean = change(path, expected, replacement, false)

    override fun discard(path: String, expected: ByteArray, replacement: ByteArray?): Boolean = change(path, expected, replacement, true)

    /** [keep]: what was there is a version the person gave up and no cloud has; its recovery copy stays, for a note in the trash. */
    private fun change(path: String, expected: ByteArray?, replacement: ByteArray?, keep: Boolean): Boolean = runBlocking {
        Storage.noteWriteMutex.withLock {
            synchronized(Storage.cloudFileLock) { holding {
            validate()
            val files = candidates(path)
            val actual = files.firstOrNull()?.let(::read)
            if ((actual == null) != (expected == null) || (actual != null && !actual.contentEquals(expected!!))) return@withLock false
            if (files.any { CloudSyncManager.isEditing(it.uri) || !read(it).contentEquals(expected!!) }) return@withLock false
            if (replacement == null && files.isEmpty()) return@withLock true
            // SAF has no universal atomic replacement. Verify a visible recovery copy first.
            val copy = actual?.let { preserve(path, it, ".cloud-recovery-${CloudSyncEngine.hash(it).take(12)}") }
            beforeMutation(path, actual?.let(CloudSyncEngine::hash), replacement?.let(CloudSyncEngine::hash))
            if (replacement == null) files.forEach { check(changing { it.delete() }) { "Local deletion failed. Recovery copy was kept" } }
            else if (files.isEmpty()) writeNew(path, replacement)
            else files.forEach { write(it, replacement) }
            afterMutation()
            // The change is verified and no longer pending, so the copy has nothing left to guard; left behind, it shows as a duplicate note.
            if (!keep) changing { copy?.delete() }
            // Attachments have no trash: there the copy stays beside the file, where no screen shows it.
            else if (path.startsWith("notes/")) copy?.let { trash(it, requireNotNull(it.name) { "Invalid local filename" }, path.substringBeforeLast('/')) }
            true
            } }
        }
    }

    /** The ".cloud-conflict" copies of [path] on this device; with [revision], those of that cloud version only. */
    private fun copies(path: String, revision: Int? = null): List<Child> {
        val parent = path.substringBeforeLast('/')
        val places = listOf(localPath(path)) + if (path.startsWith("attachments/")) listOf("$legacyAssets/${path.removePrefix("attachments/")}") else emptyList()
        return places.map { it.substringBeforeLast('/') }.distinct().flatMap { place -> folder(place, false)?.let(::children).orEmpty() }.filter { child ->
            !child.directory && CloudSyncEngine.conflictOriginal("$parent/${child.name}") == path && (revision == null || CloudSyncEngine.conflictRevision("$parent/${child.name}") == revision)
        }
    }

    override fun settle(path: String, kept: ByteArray?): CloudSettled = runBlocking {
        Storage.noteWriteMutex.withLock {
            synchronized(Storage.cloudFileLock) { holding {
            validate()
            // Copies with the same text (an earlier version could make one at every sync): one moves, the others only go.
            val moved = mutableSetOf<String>()
            var trashed = 0
            var same = 0
            var doubles = 0
            for (child in copies(path)) {
                // A copy open in an editor stays: the editor would save into a file that is gone.
                if (CloudSyncManager.isEditing(child.file.uri)) continue
                val bytes = read(child.file)
                val isKept = kept != null && bytes.contentEquals(kept)
                val isDouble = !isKept && !moved.add(CloudSyncEngine.hash(bytes))
                if (isKept || isDouble) check(changing { child.file.delete() }) { "Local deletion failed. The copy was kept" }
                else if (path.startsWith("notes/")) trash(child.file, child.name, path.substringBeforeLast('/'))
                // An attachment has no trash: a copy of it that is not the file itself stays where it is.
                else continue
                if (isKept) same++ else if (isDouble) doubles++ else trashed++
            }
            CloudSettled(trashed, same, doubles)
            } }
        }
    }

    override fun conflict(path: String, remoteRevision: Int, remoteBytes: ByteArray): Unit = runBlocking {
        Storage.noteWriteMutex.withLock {
            synchronized(Storage.cloudFileLock) { holding {
            validate()
            // One copy for each cloud version, written only when there is none ([CloudSyncEngine.spareCopies]). The one
            // with the plain name comes first, so that is the one that stays.
            val copies = copies(path, remoteRevision).sortedWith(compareBy({ it.name.length }, { it.name }))
            if (copies.isEmpty()) writeNew(copyName(path, ".cloud-conflict-r$remoteRevision"), remoteBytes)
            // A copy open in an editor stays: the editor would save into a file that is gone.
            else for (index in CloudSyncEngine.spareCopies(copies.map { read(it.file).contentEquals(remoteBytes) })) if (!CloudSyncManager.isEditing(copies[index].file.uri)) changing { copies[index].file.delete() }
            } }
        }
    }
}
