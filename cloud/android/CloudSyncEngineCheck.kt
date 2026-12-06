package com.diexar.keepcapture

// Since #156 the app passes the conflicts a sync left after comparing on to the next sync of that folder, which then
// leaves an unchanged one as it is. With [passOn] set every sync in this file runs that way, each device (its folder)
// with its own list, and every check has to end the same as without.
private var passOn = false
private val left = java.util.IdentityHashMap<CloudSyncLocal, List<CloudSyncWaiting>>()
// How often a sync with [passOn] left a conflict as it was without comparing it: the second pass has to do that.
private var waitedOn = 0
private fun engineSync(remote: CloudSyncRemote, local: CloudSyncLocal, tracked: MutableMap<String, CloudSyncBase>, checkActive: () -> Unit = {},
    seen: MutableMap<String, CloudSeenFile> = mutableMapOf(), maxFileBytes: Long = CloudCrypto.MAX_FILE_BYTES.toLong(), decisions: Map<String, CloudSyncDecision> = emptyMap(),
    folderMissing: Boolean = false, asked: List<CloudSyncMissing> = emptyList(), askedRemoved: List<CloudSyncMissing> = emptyList(),
    answers: Map<String, CloudSyncAnswer> = emptyMap(), persist: (Map<String, CloudSyncBase>) -> Unit): CloudSyncReport {
    val known = if (passOn) left[local].orEmpty() else emptyList()
    return CloudSyncEngine.sync(remote, local, tracked, checkActive, seen, maxFileBytes = maxFileBytes, decisions = decisions, folderMissing = folderMissing, asked = asked,
        askedRemoved = askedRemoved, answers = answers, waiting = known, persist = persist).also { report ->
        if (passOn) {
            left[local] = report.waiting.toList()
            // A conflict that was passed on, is kept again and has its copy: that is the one the sync did not compare.
            waitedOn += report.waiting.count { it in known && local.hasConflictCopy(it.path, it.cloud.revision) }
        }
    }
}

private class CheckRemote : CloudSyncRemote {
    val files = linkedMapOf<String, CloudSyncObject>()
    var loseWrite = false
    var loseDelete = false
    var downloads = 0
    // Every version written, so a merge can read the one both devices last shared.
    val history = mutableMapOf<Pair<String, Int>, ByteArray>()
    // The paths whose deletion the web app made.
    val byHand = mutableSetOf<String>()
    // How often a merge asked for the version both devices last shared.
    var bases = 0
    override fun base(path: String, revision: Int): ByteArray? { bases++; return history[path to revision]?.copyOf() }
    override fun list(): List<CloudSyncEntry> = files.values.map { file -> CloudSyncEntry(file.path, file.revision, file.deleted, CloudSyncEngine.hash(file.bytes), byHand = file.deleted && file.path in byHand) { downloads++; file.bytes.copyOf() } }
    override fun write(path: String, bytes: ByteArray, baseRevision: Int): CloudSyncObject {
        check((files[path]?.revision ?: 0) == baseRevision) { "409" }
        byHand -= path
        val entry = CloudSyncObject(path, bytes.copyOf(), baseRevision + 1)
        files[path] = entry
        history[path to entry.revision] = bytes.copyOf()
        if (loseWrite) { loseWrite = false; error("Lost successful write response") }
        return entry
    }
    override fun delete(path: String, baseRevision: Int): CloudSyncObject {
        val old = files.getValue(path)
        check(old.revision == baseRevision) { "409" }
        byHand -= path
        val entry = old.copy(revision = baseRevision + 1, deleted = true)
        files[path] = entry
        if (loseDelete) { loseDelete = false; error("Lost successful delete response") }
        return entry
    }
}

private class CheckLocal : CloudSyncLocal {
    val files = linkedMapOf<String, ByteArray>()
    val copies = linkedMapOf<String, ByteArray>()
    // What left the notes for this device's trash: versions a choice gave up, and conflict copies after it.
    val trash = mutableListOf<ByteArray>()
    // Attachments have no trash, like in CloudVaultAdapter: a version given up stays beside the file.
    val beside = mutableListOf<ByteArray>()
    var race = false
    // What the person does on this device in the middle of a sync: it runs once, when the sync next changes a file here.
    var meanwhile: (() -> Unit)? = null
    var reads = 0
    // Every call that can change something here: a file, a conflict copy, the trash.
    var touched = 0
    // Each new content is a new array, so its identity stands in for a modification time.
    private val times = java.util.IdentityHashMap<ByteArray, Long>()
    // Like CloudVaultAdapter: the conflict copies as the last list() passed them.
    private var listedCopies = emptySet<String>()
    override fun list(): Map<String, CloudLocalFile> { listedCopies = copies.keys.toSet(); return files.mapValues { (_, bytes) -> CloudLocalFile(bytes.size.toLong(), times.getOrPut(bytes) { times.size + 1L }) } }
    override fun hasConflictCopy(path: String, revision: Int): Boolean = "$path:$revision" in listedCopies
    // Like CloudVaultAdapter for a shared group's folder: it names no copies, so a sync leaves them where they are.
    var group = false
    override fun conflictCopies(): Set<String> = if (group) emptySet() else listedCopies.mapTo(mutableSetOf()) { it.substringBeforeLast(':') }
    // The file whose copies cannot be moved now, as when the folder refuses.
    var stuck: String? = null
    override fun read(path: String): ByteArray { reads++; return requireNotNull(files[path]) { "Expected a local file" }.copyOf() }
    override fun compareAndSet(path: String, expected: ByteArray?, replacement: ByteArray?): Boolean {
        touched++
        meanwhile?.let { meanwhile = null; it() }
        if (race) { race = false; files[path] = "racing edit".toByteArray(); return false }
        val current = files[path]
        if ((expected == null) != (current == null) || current != null && !current.contentEquals(expected!!)) return false
        if (replacement == null) files.remove(path) else files[path] = replacement.copyOf()
        return true
    }
    override fun conflict(path: String, remoteRevision: Int, remoteBytes: ByteArray) { touched++; copies["$path:$remoteRevision"] = remoteBytes.copyOf() }
    override fun discard(path: String, expected: ByteArray, replacement: ByteArray?): Boolean {
        if (!compareAndSet(path, expected, replacement)) return false
        (if (path.startsWith("notes/")) trash else beside) += expected.copyOf()
        return true
    }
    // Like CloudVaultAdapter: a copy equal to [kept] goes. Of a note's other copies one of each text moves to the trash
    // and a second one with that text only goes; an attachment's stay.
    override fun settle(path: String, kept: ByteArray?): CloudSettled {
        touched++
        check(path != stuck) { "Local deletion failed. The copy was kept" }
        var trashed = 0
        var same = 0
        var doubles = 0
        val moved = mutableSetOf<String>()
        for (key in copies.keys.filter { it.substringBeforeLast(':') == path }) {
            val copy = copies.getValue(key)
            if (kept != null && copy.contentEquals(kept)) { copies.remove(key); same++ }
            else if (!path.startsWith("notes/")) continue
            else if (moved.add(CloudSyncEngine.hash(copy))) { copies.remove(key); trash += copy; trashed++ }
            else { copies.remove(key); doubles++ }
        }
        return CloudSettled(trashed, same, doubles)
    }
}

// A synthetic file carries its own recipe in its first line, so neither side has to keep 300 MB around.
private fun recipeBytes(recipe: String): ByteArray {
    val bytes = ByteArray(recipe.substringAfterLast('#').toInt()) { recipe.length.toByte() }
    "$recipe\n".toByteArray().copyInto(bytes)
    return bytes
}
private fun recipeOf(bytes: ByteArray): String = String(bytes, 0, bytes.indexOf('\n'.code.toByte()))

/** Like the server with v2 objects: a manifest carries the fingerprint, and only a small file's bytes. */
private class ScaleCloud {
    class Stored(val path: String, val revision: Int, val deleted: Boolean, val recipe: String) {
        val hash = CloudSyncEngine.hash(recipeBytes(recipe))
    }
    val objects = linkedMapOf<String, Stored>()
    val feed = mutableListOf<CloudChange>()
    var reads = 0
    var downloads = 0
    fun store(file: Stored) { objects[file.path] = file; feed += CloudChange(file.path, file.revision) }
    fun changes(after: Long): CloudChanges = feed.drop(after.toInt()).take(500).let { CloudChanges(it, after + it.size, after + 500 < feed.size) }
    fun read(id: String): CloudManifest? {
        reads++
        val file = objects[id] ?: return null
        val size = file.recipe.substringAfterLast('#').toInt()
        return CloudManifest(id, file.revision, file.path, file.deleted, size, file.hash, emptyList(), if (size <= CloudCrypto.INLINE_BYTES) recipeBytes(file.recipe) else null)
    }
    fun download(manifest: CloudManifest): ByteArray = manifest.bytes ?: recipeBytes(objects.getValue(manifest.id).recipe).also { downloads++ }
}

/** One device with what it last saved, so a restart goes on from exactly that. */
private class ScaleDevice(val cloud: ScaleCloud) {
    val files = linkedMapOf<String, String>()
    private val times = mutableMapOf<String, Long>()
    private var clock = 0L
    var reads = 0
    var writes = 0
    var tracked = mutableMapOf<String, CloudSyncBase>()
    var seen = mutableMapOf<String, CloudSeenFile>()
    var index = CloudRemoteIndex()
    private var savedTracked = mapOf<String, CloudSyncBase>()
    private var savedSeen = mapOf<String, CloudSeenFile>()
    private var savedIndex = CloudRemoteIndex()
    fun set(path: String, recipe: String) { files[path] = recipe; times[path] = ++clock }
    private fun copy(value: CloudRemoteIndex) = CloudRemoteIndex(value.cursor, LinkedHashMap(value.objects), LinkedHashMap(value.pending))
    val local = object : CloudSyncLocal {
        override fun list(): Map<String, CloudLocalFile> = files.filterKeys { !it.contains(".cloud-") }.mapValues { (path, recipe) -> CloudLocalFile(recipe.substringAfterLast('#').toLong(), times.getValue(path)) }
        override fun read(path: String): ByteArray { reads++; return recipeBytes(files.getValue(path)) }
        override fun compareAndSet(path: String, expected: ByteArray?, replacement: ByteArray?): Boolean {
            val actual = files[path]
            if ((actual == null) != (expected == null) || actual != null && recipeOf(expected!!) != actual) return false
            if (replacement == null) files.remove(path) else set(path, recipeOf(replacement))
            writes++
            return true
        }
        override fun conflict(path: String, remoteRevision: Int, remoteBytes: ByteArray) = set("$path.cloud-conflict-r$remoteRevision", recipeOf(remoteBytes))
        // The scale check makes no choices.
        override fun discard(path: String, expected: ByteArray, replacement: ByteArray?): Boolean = error("No choice is made here")
        override fun settle(path: String, kept: ByteArray?): CloudSettled = error("No choice is made here")
    }
    fun sync(stop: () -> Unit = {}): CloudSyncReport {
        val remote = object : CloudSyncRemote {
            override fun list() = CloudSyncEngine.remoteFiles(index, cloud::changes, cloud::read, cloud::download, stop, { savedIndex = copy(index) })
            // Like the app: what this device wrote goes into its index, so the feed does not bring it back.
            override fun write(path: String, bytes: ByteArray, baseRevision: Int): CloudSyncObject {
                check((cloud.objects[path]?.revision ?: 0) == baseRevision)
                cloud.store(ScaleCloud.Stored(path, baseRevision + 1, false, recipeOf(bytes)))
                index.objects[path] = CloudIndexedFile(path, baseRevision + 1, false, CloudSyncEngine.hash(bytes))
                return CloudSyncObject(path, bytes, baseRevision + 1)
            }
            override fun delete(path: String, baseRevision: Int): CloudSyncObject {
                val old = cloud.objects.getValue(path)
                check(old.revision == baseRevision)
                cloud.store(ScaleCloud.Stored(path, baseRevision + 1, true, old.recipe))
                val bytes = recipeBytes(old.recipe)
                index.objects[path] = CloudIndexedFile(path, baseRevision + 1, true, CloudSyncEngine.hash(bytes))
                return CloudSyncObject(path, bytes, baseRevision + 1, true)
            }
        }
        return engineSync(remote, local, tracked, stop, seen) { savedTracked = it; savedSeen = seen.toMap() }
    }
    fun restart() { tracked = savedTracked.toMutableMap(); seen = savedSeen.toMutableMap(); index = copy(savedIndex) }
}

/** A phone and another device on one cloud, for the choices on a file changed in two places. */
private class ChoiceBench {
    val remote = CheckRemote()
    val phone = CheckLocal()
    val other = CheckLocal()
    private val phoneBase = mutableMapOf<String, CloudSyncBase>()
    private val otherBase = mutableMapOf<String, CloudSyncBase>()
    fun syncOther() = engineSync(remote, other, otherBase) {}
    fun syncPhone(decisions: Map<String, CloudSyncDecision> = emptyMap(), cloud: CloudSyncRemote = remote, maxFileBytes: Long = CloudCrypto.MAX_FILE_BYTES.toLong()) =
        engineSync(cloud, phone, phoneBase, maxFileBytes = maxFileBytes, decisions = decisions) {}
    private val phoneSeen = mutableMapOf<String, CloudSeenFile>()
    /**
     * The phone's sync the way the app runs it: with what it knows of each file from the sync before, so an unchanged
     * file is not read, and with the conflicts that sync left ([CloudSyncReport.waiting]) as [waiting].
     */
    fun again(waiting: List<CloudSyncWaiting> = emptyList(), decisions: Map<String, CloudSyncDecision> = emptyMap(), cloud: CloudSyncRemote = remote) =
        CloudSyncEngine.sync(cloud, phone, phoneBase, seen = phoneSeen, decisions = decisions, waiting = waiting) {}
    /** The work a sync does besides listing both sides: downloads and reads of the shared version in the cloud, reads and changes on the phone. */
    fun work() = listOf(remote.downloads, remote.bases, phone.reads, phone.touched)
    /** The choice for conflicts as a sync reported them, like the app passes it on. */
    fun choose(choice: CloudSyncChoice, vararg conflicts: CloudSyncConflict, cloud: CloudSyncRemote = remote) =
        syncPhone(conflicts.associate { it.path to CloudSyncDecision(choice, it.revision, it.onPhone, it.phoneHash) }, cloud)
    /** The cloud with the connection gone from the [count]th upload or deletion on. */
    fun offlineFrom(count: Int): CloudSyncRemote {
        var sent = 0
        return object : CloudSyncRemote by remote {
            override fun write(path: String, bytes: ByteArray, baseRevision: Int): CloudSyncObject {
                check(++sent < count) { "Offline" }
                return remote.write(path, bytes, baseRevision)
            }
            override fun delete(path: String, baseRevision: Int): CloudSyncObject {
                check(++sent < count) { "Offline" }
                return remote.delete(path, baseRevision)
            }
        }
    }
    /** Both devices have the file; then each changes it its own way (null deletes it) and the phone's sync finds the conflict. */
    fun conflict(path: String, mine: String?, theirs: String?): CloudSyncConflict {
        other.files[path] = "start".toByteArray()
        syncOther()
        syncPhone()
        if (theirs == null) other.files.remove(path) else other.files[path] = theirs.toByteArray()
        syncOther()
        if (mine == null) phone.files.remove(path) else phone.files[path] = mine.toByteArray()
        return syncPhone().conflictFiles.single { it.path == path }
    }
    fun text(side: CheckLocal, path: String): String? = side.files[path]?.let { String(it) }
    fun cloud(path: String): CloudSyncObject = remote.files.getValue(path)
    fun copied(): List<String> = phone.copies.values.map { String(it) }
    fun trashed(): List<String> = phone.trash.map { String(it) }.sorted()
}

/**
 * The choices for a file changed in two places (design A6, part 5): this phone's version, the cloud's or both, one
 * file or all at once. Each choice runs as a sync with that choice, the way the app runs it.
 */
private fun checkChoices() {
    val note = "notes/Plan.md"
    val twin = "notes/Plan (cloud version).md"
    val quiet = CloudSyncReport()
    val phoneWins = CloudSyncChoice.PHONE
    val cloudWins = CloudSyncChoice.CLOUD
    val both = CloudSyncChoice.BOTH

    // 1. A conflict keeps both versions. Without a choice every sync finds it again, and a copy thrown away comes back.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        check(found == CloudSyncConflict(note, 2, cloudDeleted = false, onPhone = true))
        check(text(phone, note) == "phone" && copied() == listOf("cloud") && String(cloud(note).bytes) == "cloud")
        phone.copies.clear()
        check(syncPhone().let { it.conflicts == 1 && it.conflictPaths == listOf(note) && it.conflictFiles == listOf(found) && it.decidedPaths.isEmpty() })
        check(copied() == listOf("cloud") && trashed().isEmpty() && text(phone, note) == "phone")
    }

    // 2. This phone's version: it goes on top of the cloud's, the copy goes to the trash, and nothing comes back.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        val report = choose(phoneWins, found)
        check(report == CloudSyncReport(uploaded = 1) && report.uploadedPaths == listOf(note) && report.conflictFiles.isEmpty() && report.decidedPaths == listOf(note))
        check(cloud(note).let { it.revision == 3 && !it.deleted && String(it.bytes) == "phone" } && text(phone, note) == "phone")
        check(phone.copies.isEmpty() && trashed() == listOf("cloud"))
        check(syncPhone() == quiet && phone.copies.isEmpty() && trashed() == listOf("cloud"))
        // The cloud's version stays in the cloud's history, and the other device gets the phone's.
        check(String(remote.history.getValue(note to 2)) == "cloud")
        check(syncOther() == CloudSyncReport(downloaded = 1) && text(other, note) == "phone" && other.copies.isEmpty())
    }
    // What is on the phone at that moment goes up, also when it was changed again after the conflict was found.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        phone.files[note] = "phone, later".toByteArray()
        check(choose(phoneWins, found) == CloudSyncReport(uploaded = 1) && String(cloud(note).bytes) == "phone, later" && syncPhone() == quiet)
    }
    // A choice made where the note's text was shown (the comparison) is for that text: changed since, the note waits
    // again and nothing is decided, whatever the choice. For the text that is there it counts.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        val shown = found.copy(phoneHash = CloudSyncEngine.hash("phone".toByteArray()))
        phone.files[note] = "phone, later".toByteArray()
        for (choice in listOf(phoneWins, cloudWins, both)) {
            val report = choose(choice, shown)
            check(report.conflictPaths == listOf(note) && report.decidedPaths.isEmpty() && report.uploaded == 0 && report.downloaded == 0) { choice }
            check(text(phone, note) == "phone, later" && String(cloud(note).bytes) == "cloud" && trashed().isEmpty() && phone.files.size == 1) { choice }
        }
        val report = choose(cloudWins, found.copy(phoneHash = CloudSyncEngine.hash("phone, later".toByteArray())))
        check(report == CloudSyncReport(downloaded = 1) && report.decidedPaths == listOf(note))
        check(text(phone, note) == "cloud" && trashed() == listOf("phone, later") && phone.copies.isEmpty())
    }

    // 3. The cloud's version: the phone gets it, and the phone's own version, which no cloud has, goes to the trash.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        check(choose(cloudWins, found) == CloudSyncReport(downloaded = 1))
        check(text(phone, note) == "cloud" && cloud(note).let { it.revision == 2 && String(it.bytes) == "cloud" })
        // The copy is the same as the note now: it goes, and is not kept a second time in the trash.
        check(phone.copies.isEmpty() && trashed() == listOf("phone"))
        check(syncPhone() == quiet && phone.copies.isEmpty() && syncOther() == quiet && text(other, note) == "cloud")
    }

    // 4. Both: the note here stays and goes up, the cloud's version becomes a note of its own, and both are in the cloud.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        val report = choose(both, found)
        check(report == CloudSyncReport(uploaded = 2) && report.uploadedPaths == listOf(note, twin))
        check(text(phone, note) == "phone" && text(phone, twin) == "cloud" && phone.files.size == 2)
        check(cloud(note).let { it.revision == 3 && String(it.bytes) == "phone" } && cloud(twin).let { it.revision == 1 && !it.deleted && String(it.bytes) == "cloud" })
        check(phone.copies.isEmpty() && trashed().isEmpty())
        check(syncPhone() == quiet && phone.files.size == 2)
        check(syncOther() == CloudSyncReport(downloaded = 2) && text(other, note) == "phone" && text(other, twin) == "cloud")
    }
    // A name that is taken, on the phone or in the cloud (also by a note in the cloud's trash), is passed over.
    ChoiceBench().run {
        val second = "notes/Plan (cloud version 2).md"
        val third = "notes/Plan (cloud version 3).md"
        other.files[twin] = "taken".toByteArray()
        other.files[second] = "gone".toByteArray()
        syncOther()
        syncPhone()
        other.files.remove(second)
        syncOther()
        syncPhone()
        val found = conflict(note, "phone", "cloud")
        check(choose(both, found).uploadedPaths == listOf(note, third))
        check(text(phone, third) == "cloud" && text(phone, twin) == "taken" && second !in phone.files && cloud(second).deleted && syncPhone() == quiet)
    }
    // The connection drops after the note went up: the cloud's version is a note here already, and the next sync takes it up.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        check(runCatching { choose(both, found, cloud = offlineFrom(2)) }.isFailure)
        check(text(phone, twin) == "cloud" && phone.copies.isEmpty() && twin !in remote.files && String(cloud(note).bytes) == "phone")
        check(syncPhone() == CloudSyncReport(uploaded = 1) && String(cloud(twin).bytes) == "cloud" && phone.files.size == 2 && syncPhone() == quiet)
    }

    // 5. Throwing the copy's card away and saying yes is the choice for this phone's version, also when the copy is gone already.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        phone.copies.clear()
        check(choose(phoneWins, found) == CloudSyncReport(uploaded = 1) && String(cloud(note).bytes) == "phone")
        check(phone.copies.isEmpty() && syncPhone() == quiet && phone.copies.isEmpty())
    }

    // 6. "Resolve all": three notes at once, either way.
    val three = listOf("notes/A.md", "notes/B.md", "notes/Sub/C.md")
    for (choice in listOf(phoneWins, cloudWins)) ChoiceBench().run {
        val found = three.map { conflict(it, "phone $it", "cloud $it") }
        check(syncPhone().let { it.conflicts == 3 && it.conflictFiles == found })
        val kept = if (choice == phoneWins) "phone" else "cloud"
        val givenUp = if (choice == phoneWins) "cloud" else "phone"
        check(choose(choice, *found.toTypedArray()) == if (choice == phoneWins) CloudSyncReport(uploaded = 3) else CloudSyncReport(downloaded = 3))
        for (path in three) check(text(phone, path) == "$kept $path" && String(cloud(path).bytes) == "$kept $path")
        check(phone.copies.isEmpty() && trashed() == three.map { "$givenUp $it" }.sorted())
        check(syncPhone() == quiet && phone.copies.isEmpty())
    }
    // The connection drops after the first of three: that one is settled, copy and all, and the other two still wait.
    ChoiceBench().run {
        val (a, b, c) = three
        val found = three.map { conflict(it, "phone $it", "cloud $it") }
        check(runCatching { choose(phoneWins, *found.toTypedArray(), cloud = offlineFrom(2)) }.isFailure)
        check(String(cloud(a).bytes) == "phone $a" && String(cloud(b).bytes) == "cloud $b" && trashed() == listOf("cloud $a") && copied() == listOf("cloud $b", "cloud $c"))
        check(syncPhone().let { it.conflictPaths == listOf(b, c) && it.uploaded == 0 } && trashed() == listOf("cloud $a"))
    }
    // A note that changes while the person chooses stays a conflict and is named; the others are settled.
    ChoiceBench().run {
        val (a, b, c) = three
        val found = three.map { conflict(it, "phone $it", "cloud $it") }
        // Meanwhile the cloud gets a newer version of B, and A is thrown away on the phone.
        other.files[b] = "cloud again".toByteArray()
        syncOther()
        phone.files.remove(a)
        val report = choose(phoneWins, *found.toTypedArray())
        check(report.uploaded == 1 && report.uploadedPaths == listOf(c) && report.deleted == 0 && report.downloaded == 0)
        check(report.conflicts == 2 && report.conflictPaths == listOf(a, b) && report.decidedPaths == listOf(c))
        check(report.conflictFiles == listOf(CloudSyncConflict(a, 2, cloudDeleted = false, onPhone = false), CloudSyncConflict(b, 3, cloudDeleted = false, onPhone = true)))
        // Nothing was decided for them: A is still in the cloud, B is as it was on both sides, and their copies are there.
        check(cloud(a).let { !it.deleted && String(it.bytes) == "cloud $a" } && text(phone, b) == "phone $b" && String(cloud(b).bytes) == "cloud again")
        check(copied().sorted() == listOf("cloud again", "cloud $a", "cloud $b") && trashed() == listOf("cloud $c"))
        // The choice for what the person sees now settles them. For A that is its deletion.
        check(choose(phoneWins, *report.conflictFiles.toTypedArray()) == CloudSyncReport(uploaded = 1, deleted = 1))
        check(cloud(a).deleted && String(cloud(b).bytes) == "phone $b" && phone.copies.isEmpty())
        check(trashed() == listOf("cloud again", "cloud $a", "cloud $b", "cloud $c") && syncPhone() == quiet)
    }
    // The note is saved again at the moment of the choice (an editor, another app): nothing is replaced, the conflict stays.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        phone.race = true
        val report = choose(cloudWins, found)
        check(report.conflicts == 1 && report.downloaded == 0 && text(phone, note) == "racing edit" && trashed().isEmpty() && copied() == listOf("cloud"))
    }

    // 7. Deleted on the phone and changed in the cloud: this phone's version is the deletion, and that goes to the cloud.
    ChoiceBench().run {
        val found = conflict(note, null, "cloud")
        check(found == CloudSyncConflict(note, 2, cloudDeleted = false, onPhone = false) && copied() == listOf("cloud"))
        check(choose(phoneWins, found) == CloudSyncReport(deleted = 1))
        check(cloud(note).let { it.deleted && it.revision == 3 } && note !in phone.files && phone.copies.isEmpty() && trashed() == listOf("cloud"))
        check(syncPhone() == quiet && syncOther() == CloudSyncReport(deleted = 1) && note !in other.files)
    }
    // Two such notes and the connection drops after the first: that one is gone from the cloud and its copy is settled, the other still waits.
    ChoiceBench().run {
        val (a, b) = three
        val found = listOf(a, b).map { conflict(it, null, "cloud $it") }
        check(runCatching { choose(phoneWins, *found.toTypedArray(), cloud = offlineFrom(2)) }.isFailure)
        check(cloud(a).deleted && !cloud(b).deleted && trashed() == listOf("cloud $a") && copied() == listOf("cloud $b"))
    }
    // The cloud's version, or both, brings the note back.
    for (choice in listOf(cloudWins, both)) ChoiceBench().run {
        val found = conflict(note, null, "cloud")
        check(choose(choice, found) == CloudSyncReport(downloaded = 1) && text(phone, note) == "cloud" && phone.files.size == 1)
        check(phone.copies.isEmpty() && trashed().isEmpty() && syncPhone() == quiet && !cloud(note).deleted)
    }
    // The other way round, deleted in the cloud and changed on the phone: the cloud's version is the deletion.
    ChoiceBench().run {
        val found = conflict(note, "phone", null)
        check(found == CloudSyncConflict(note, 2, cloudDeleted = true, onPhone = true) && copied() == listOf("start"))
        check(choose(cloudWins, found) == CloudSyncReport(deleted = 1))
        check(note !in phone.files && cloud(note).let { it.deleted && it.revision == 2 } && phone.copies.isEmpty() && trashed() == listOf("phone", "start"))
        check(syncPhone() == quiet)
    }
    for (choice in listOf(phoneWins, both)) ChoiceBench().run {
        val found = conflict(note, "phone", null)
        check(choose(choice, found) == CloudSyncReport(uploaded = 1))
        check(cloud(note).let { !it.deleted && it.revision == 3 && String(it.bytes) == "phone" } && phone.files.size == 1)
        check(phone.copies.isEmpty() && trashed() == listOf("start") && syncPhone() == quiet)
        check(syncOther() == CloudSyncReport(downloaded = 1) && text(other, note) == "phone")
    }

    // The answer to the upload gets lost. The next sync finds the note in the cloud; the choice, asked again, clears the copy.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        remote.loseWrite = true
        check(runCatching { choose(phoneWins, found) }.isFailure && copied() == listOf("cloud") && trashed().isEmpty())
        check(choose(phoneWins, found) == quiet && phone.copies.isEmpty() && trashed() == listOf("cloud") && cloud(note).let { it.revision == 3 && String(it.bytes) == "phone" })
    }
    // The same when a sync without the choice comes first: that one finds the note in no conflict and clears the copy
    // itself (#175, checkExtraCopies), and the choice, asked again, changes nothing.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        remote.loseWrite = true
        check(runCatching { choose(phoneWins, found) }.isFailure && copied() == listOf("cloud") && trashed().isEmpty())
        check(syncPhone() == quiet && phone.copies.isEmpty() && trashed() == listOf("cloud") && String(cloud(note).bytes) == "phone")
        check(choose(phoneWins, found) == quiet && phone.copies.isEmpty() && trashed() == listOf("cloud") && cloud(note).revision == 3)
    }
    // A note that is the same on both sides again when the choice comes: the choice only clears the copy.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        phone.files[note] = "cloud".toByteArray()
        check(choose(phoneWins, found) == quiet && phone.copies.isEmpty() && trashed().isEmpty() && cloud(note).revision == 2)
    }
    // A choice counts for what the person saw, also where the sync alone would not ask: a change made here that has not
    // gone up yet is given up for the cloud's version only on that choice, and then it is in the trash.
    ChoiceBench().run {
        other.files[note] = "cloud".toByteArray()
        syncOther()
        syncPhone()
        phone.files[note] = "phone".toByteArray()
        check(choose(cloudWins, CloudSyncConflict(note, 1, cloudDeleted = false, onPhone = true)) == CloudSyncReport(downloaded = 1))
        check(text(phone, note) == "cloud" && trashed() == listOf("phone") && cloud(note).revision == 1 && syncPhone() == quiet)
    }
    // An attachment changed in two places, such as a drawing, takes the same choices. It has no trash: the version
    // given up stays beside the file, and a copy that is not the file itself stays where it is. Neither syncs.
    val drawing = "attachments/drawing.png"
    ChoiceBench().run {
        val found = conflict(drawing, "phone lines", "cloud lines")
        check(choose(cloudWins, found) == CloudSyncReport(downloaded = 1) && text(phone, drawing) == "cloud lines")
        check(phone.beside.map { String(it) } == listOf("phone lines") && trashed().isEmpty() && phone.copies.isEmpty() && syncPhone() == quiet)
    }
    ChoiceBench().run {
        val found = conflict(drawing, "phone lines", "cloud lines")
        check(choose(phoneWins, found) == CloudSyncReport(uploaded = 1) && String(cloud(drawing).bytes) == "phone lines")
        check(copied() == listOf("cloud lines") && trashed().isEmpty() && phone.beside.isEmpty() && syncPhone() == quiet && copied() == listOf("cloud lines"))
    }
    // A shared group's note is never settled from the own cloud.
    ChoiceBench().run {
        val shared = "notes/Shared/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c/List.md"
        phone.copies["$shared:2"] = "from the group".toByteArray()
        check(syncPhone(mapOf(shared to CloudSyncDecision(phoneWins, 2, true))) == quiet && phone.copies.size == 1 && trashed().isEmpty())
    }

    // Which note a copy belongs to, like conflictOriginal in cloud/shared/sync.mjs, and the name "both" gives the cloud's version.
    check(CloudSyncEngine.conflictOriginal("notes/Plan.cloud-conflict-r5.md") == note)
    check(CloudSyncEngine.conflictOriginal("notes/Sub/a.b.cloud-conflict-r12-3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c.md") == "notes/Sub/a.b.md")
    check(CloudSyncEngine.conflictOriginal("attachments/scan.cloud-conflict-r2") == "attachments/scan")
    // The cloud version a copy holds: only that one's card stands for the conflict of that version.
    check(CloudSyncEngine.conflictRevision("notes/Plan.cloud-conflict-r5.md") == 5 && CloudSyncEngine.conflictRevision("attachments/scan.cloud-conflict-r2") == 2)
    check(CloudSyncEngine.conflictRevision("notes/Sub/a.b.cloud-conflict-r12-3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c.md") == 12 && CloudSyncEngine.conflictRevision("notes/Plan.md") == null)
    for (path in listOf(note, "notes/Plan.cloud-recovery-0123456789ab.md", "notes/Plan.cloud-conflict-rx.md", "notes/Plan.cloud-conflict-r5/x.md", "notes/Plan.cloud-conflict-r5-abc.md")) {
        check(CloudSyncEngine.conflictOriginal(path) == null) { path }
    }
    // The choice a copy stands for (#175): the one for its note, in the cloud version this copy holds. Any other copy is
    // an extra one: an older copy next to a newer one, a copy in another folder than its note, a copy of a note that
    // waits for nothing.
    val waits = listOf(CloudSyncConflict(note, 5, cloudDeleted = false, onPhone = true), CloudSyncConflict("notes/Sub/a.b.md", 12, cloudDeleted = true, onPhone = false))
    check(CloudSyncEngine.conflictOf("notes/Plan.cloud-conflict-r5.md", waits) == waits[0])
    check(CloudSyncEngine.conflictOf("notes/Sub/a.b.cloud-conflict-r12-3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c.md", waits) == waits[1])
    for (path in listOf("notes/Plan.cloud-conflict-r4.md", "notes/Plan.cloud-conflict-r50.md", "notes/Archive/Plan.cloud-conflict-r5.md", "notes/Other.cloud-conflict-r5.md",
        "notes/Sub/a.b.cloud-conflict-r5.md", note, "notes/Plan.cloud-recovery-0123456789ab.md")) {
        check(CloudSyncEngine.conflictOf(path, waits) == null) { path }
    }
    check(CloudSyncEngine.conflictOf("notes/Plan.cloud-conflict-r5.md", emptyList()) == null)
    // One copy for each cloud version. A copy that is here stays as it is, also when it changed since: no sync adds one.
    for (alone in listOf(listOf(true), listOf(false), listOf(false, false))) check(CloudSyncEngine.spareCopies(alone).isEmpty()) { alone }
    // Copies an earlier version made at every sync next to a changed one all go; without a changed one the first stays.
    check(CloudSyncEngine.spareCopies(listOf(false, true, true, true)) == listOf(1, 2, 3) && CloudSyncEngine.spareCopies(listOf(true, false, true, false)) == listOf(0, 2))
    check(CloudSyncEngine.spareCopies(listOf(true, true, true)) == listOf(1, 2) && CloudSyncEngine.spareCopies(emptyList()).isEmpty())
    check(CloudSyncEngine.twinName("notes/Sub/a.b.md", 1) == "notes/Sub/a.b (cloud version).md" && CloudSyncEngine.twinName("attachments/v1.2/scan", 2) == "attachments/v1.2/scan (cloud version 2)")
    // A copy restored from the trash becomes a note that syncs: the cloud's version or this phone's, whatever the trash added to its name.
    for ((copy, own) in listOf("Plan.cloud-conflict-r5.md" to "Plan (cloud version).md", "Plan.cloud-recovery-AbC_dEf-1234.md" to "Plan (phone version).md",
        "a.b.cloud-conflict-r12-3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c.md" to "a.b (cloud version).md", "Plan.cloud-conflict-r5 (2).md" to "Plan (cloud version).md",
        "Plan.cloud-recovery-AbC_dEf-1234-3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c-0f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c.MD" to "Plan (phone version).MD",
        "Plan.cloud-recovery-AbC_dEf-1234.cloud-conflict-r2.md" to "Plan (phone version).md")) {
        check(CloudSyncEngine.ownName(copy, 1) == own) { copy }
        // The name is one the sync takes, and the copy's own name is one it skips.
        check(CloudSyncEngine.path("notes/$own") == "notes/$own" && runCatching { CloudSyncEngine.path("notes/$copy") }.isFailure) { copy }
    }
    check(CloudSyncEngine.ownName("Plan.cloud-conflict-r5.md", 3) == "Plan (cloud version 3).md" && CloudSyncEngine.ownName("Plan.cloud-recovery-AbC_dEf-1234.md", 2) == "Plan (phone version 2).md")
    for (name in listOf("Plan.md", "Plan (cloud version).md", "cloud-conflict-r5.md", "Plan.cloud-conflict.md")) check(CloudSyncEngine.ownName(name, 1) == null) { name }
    println("Native choice checks passed: a conflict without a choice comes back, this phone's version, the cloud's version, both, a copy thrown away first, three at once either way, a note that changes while choosing stays, deletions on either side, lost answers, leftover copies, attachments, shared groups left alone")
}

/**
 * Extra copies (issue #175). A conflict that ended without a choice on this phone (settled on another device, made the
 * same by hand, merged after an edit here) left its copy behind, on a card that stood for no choice. Now the sync that
 * finds a note with copies in no conflict clears them like a choice does: a copy that is the same as the note goes, any
 * other moves to this phone's trash. Whatever the sync decided nothing about keeps its copies.
 */
private fun checkExtraCopies() {
    val note = "notes/Plan.md"
    val quiet = CloudSyncReport()
    fun CloudSyncReport.cleared() = copies.trashed to copies.same

    // a. Another device settles the note with this phone's text: the copy, the cloud's version of then, moves to the trash.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        other.files[note] = "phone".toByteArray()
        syncOther()
        val report = syncPhone()
        check(report == quiet && report.cleared() == 1 to 0 && phone.copies.isEmpty() && trashed() == listOf("cloud") && text(phone, note) == "phone")
        // That was all: the next sync finds nothing to clear.
        check(syncPhone().let { it == quiet && it.cleared() == 0 to 0 } && trashed() == listOf("cloud"))
    }
    // b. The person makes the note on this phone the same as the cloud's by hand: the copy is the note itself and goes.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        phone.files[note] = "cloud".toByteArray()
        val report = syncPhone()
        check(report == quiet && report.cleared() == 0 to 1 && phone.copies.isEmpty() && trashed().isEmpty() && text(phone, note) == "cloud")
    }
    // c. The person changes another part of the note, and the next sync merges both: the copy moves to the trash.
    ChoiceBench().run {
        other.files[note] = "line1\nline2\nline3\n".toByteArray()
        syncOther()
        syncPhone()
        other.files[note] = "line1 cloud\nline2\nline3\n".toByteArray()
        syncOther()
        phone.files[note] = "line1 phone\nline2\nline3\n".toByteArray()
        check(syncPhone().let { it.conflicts == 1 && it.cleared() == 0 to 0 } && copied() == listOf("line1 cloud\nline2\nline3\n"))
        phone.files[note] = "line1\nline2\nline3 phone\n".toByteArray()
        val report = syncPhone()
        check(report.conflicts == 0 && report.uploaded == 1 && report.cleared() == 1 to 0 && text(phone, note) == "line1 cloud\nline2\nline3 phone\n")
        check(phone.copies.isEmpty() && trashed() == listOf("line1 cloud\nline2\nline3\n"))
    }
    // The note is gone on both sides by now: its copy moves to the trash.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        other.files.remove(note)
        syncOther()
        phone.files.remove(note)
        check(syncPhone().let { it.conflicts == 0 && it.cleared() == 1 to 0 } && phone.copies.isEmpty() && trashed() == listOf("cloud"))
    }
    // A copy an earlier version of the app left, next to a note that has been the same on both sides since: the first
    // sync clears it. That costs one read of the note and one look at its copies; without copies a sync does nothing extra.
    ChoiceBench().run {
        other.files[note] = "text".toByteArray()
        syncOther()
        again()
        again()
        var before = work()
        check(again() == quiet && work() == before)
        phone.copies["$note:1"] = "an older text".toByteArray()
        before = work()
        check(again().let { it == quiet && it.cleared() == 1 to 0 } && work() == listOf(before[0], before[1], before[2] + 1, before[3] + 1))
        check(phone.copies.isEmpty() && trashed() == listOf("an older text"))
        before = work()
        check(again().cleared() == 0 to 0 && work() == before)
    }
    // The note changes on the phone while the sync runs, after it was compared. A copy is "the note itself" only when
    // that is the version the cloud has: here it is the same as the person's new text, which no cloud has yet, so it
    // moves to the trash instead of going.
    ChoiceBench().run {
        val (first, later) = listOf("notes/a.md", "notes/b.md")
        other.files[first] = "text".toByteArray()
        syncOther()
        syncPhone()
        phone.copies["$first:1"] = "edited".toByteArray()
        other.files[later] = "new".toByteArray()
        syncOther()
        phone.meanwhile = { phone.files[first] = "edited".toByteArray() }
        check(syncPhone().let { it == CloudSyncReport(downloaded = 1) && it.cleared() == 1 to 0 } && phone.copies.isEmpty() && trashed() == listOf("edited") && text(phone, first) == "edited")
    }
    // Copies with the same text, as an earlier version could leave one at every sync: one of them moves to the trash,
    // the others only go, and each is counted as what became of it, so the message names what is in the trash.
    ChoiceBench().run {
        other.files[note] = "text".toByteArray()
        syncOther()
        syncPhone()
        for (revision in 1..3) phone.copies["$note:$revision"] = "an older text".toByteArray()
        phone.copies["$note:4"] = "another text".toByteArray()
        phone.copies["$note:5"] = "text".toByteArray()
        val report = syncPhone()
        check(report == quiet && report.copies == CloudSettled(trashed = 2, same = 1, doubles = 2) && phone.copies.isEmpty() && trashed() == listOf("an older text", "another text"))
    }
    // Three notes at once: one settled elsewhere, one made the same by hand, one that still waits and keeps its copy.
    ChoiceBench().run {
        val (a, b, c) = listOf("notes/a.md", "notes/b.md", "notes/c.md")
        for (path in listOf(a, b, c)) conflict(path, "phone $path", "cloud $path")
        other.files[a] = "phone $a".toByteArray()
        syncOther()
        phone.files[b] = "cloud $b".toByteArray()
        val report = syncPhone()
        check(report.conflictPaths == listOf(c) && report.cleared() == 1 to 1 && copied() == listOf("cloud $c") && trashed() == listOf("cloud $a"))
    }
    // A choice clears the copy itself, as before; that one is not an extra copy the sync cleared.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        check(choose(CloudSyncChoice.PHONE, found).cleared() == 0 to 0 && phone.copies.isEmpty() && trashed() == listOf("cloud"))
    }

    // What stays. 1. A note that is still in conflict keeps its copies, also the older one when the cloud has a newer
    // version by now. When that conflict ends, both go.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        check(syncPhone().let { it.conflicts == 1 && it.cleared() == 0 to 0 } && copied() == listOf("cloud") && trashed().isEmpty())
        other.files[note] = "cloud again".toByteArray()
        syncOther()
        check(syncPhone().let { it.conflicts == 1 && it.cleared() == 0 to 0 } && copied() == listOf("cloud", "cloud again") && trashed().isEmpty())
        other.files[note] = "phone".toByteArray()
        syncOther()
        check(syncPhone().let { it == quiet && it.cleared() == 2 to 0 } && phone.copies.isEmpty() && trashed() == listOf("cloud", "cloud again"))
    }
    // 2. A note the sync could decide nothing about. It is over the maximum per file now, so the sync leaves it alone.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        phone.files[note] = "cloud".toByteArray()
        check(syncPhone(maxFileBytes = 3).let { it.skipped == listOf(note) && it.cleared() == 0 to 0 } && copied() == listOf("cloud") && trashed().isEmpty())
    }
    // The newest version in the cloud does not open. A change made here goes on top, which repairs the note; only the
    // sync after that, which can compare the note again, clears the copy.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        val unreadable = object : CloudSyncRemote by remote {
            override fun list() = remote.list().map { if (it.path == note) CloudSyncEntry(it.path, it.revision, it.deleted, it.hash, bad = true, bytes = it.bytes) else it }
        }
        check(syncPhone(cloud = unreadable).let { it.conflicts == 0 && it.uploaded == 1 && it.cleared() == 0 to 0 } && copied() == listOf("cloud") && trashed().isEmpty())
        check(syncPhone().let { it == quiet && it.cleared() == 1 to 0 } && phone.copies.isEmpty() && trashed() == listOf("cloud"))
    }
    // It waits for the person's answer about many notes that are gone from this phone (design A10), or the other way
    // about many notes deleted in the cloud: the copy waits with its note.
    val many = (10..21).map { "notes/n$it.md" }
    ChoiceBench().run {
        for (path in many) other.files[path] = "text $path".toByteArray()
        syncOther()
        syncPhone()
        phone.copies["${many[0]}:1"] = "an older text".toByteArray()
        phone.files.clear()
        check(syncPhone().let { it.missing.size == 12 && it.deleted == 0 && it.cleared() == 0 to 0 } && copied() == listOf("an older text") && trashed().isEmpty())
    }
    ChoiceBench().run {
        for (path in many) other.files[path] = "text $path".toByteArray()
        syncOther()
        syncPhone()
        phone.copies["${many[0]}:1"] = "an older text".toByteArray()
        for (path in many) remote.delete(path, 1)
        check(syncPhone().let { it.removed.size == 12 && it.deleted == 0 && it.cleared() == 0 to 0 } && copied() == listOf("an older text") && trashed().isEmpty() && phone.files.size == 12)
    }
    // 4. The sync knows no note where the copy belongs, on this phone or in the cloud: a copy the person moved, to the
    // archive for one. It stays, with the way out on its own card.
    ChoiceBench().run {
        other.files[note] = "text".toByteArray()
        syncOther()
        syncPhone()
        phone.copies["notes/Archive/Plan.md:2"] = "cloud".toByteArray()
        check(syncPhone().let { it == quiet && it.cleared() == 0 to 0 } && copied() == listOf("cloud") && trashed().isEmpty())
    }
    // 5. In the trash nothing is cleared, whatever is in a copy there: it was thrown away with its note, or by a choice.
    ChoiceBench().run {
        val thrown = "notes/Trash/Plan.md"
        phone.files[thrown] = "text".toByteArray()
        phone.copies["$thrown:2"] = "text".toByteArray()
        phone.copies["$thrown:3"] = "another text".toByteArray()
        check(syncPhone().let { it == CloudSyncReport(uploaded = 1) && it.cleared() == 0 to 0 } && phone.copies.size == 2 && trashed().isEmpty())
        check(syncPhone().let { it == quiet && it.cleared() == 0 to 0 } && phone.copies.size == 2 && trashed().isEmpty())
    }
    // 7. A shared group's copies stay. The sync of the own notes does not look at a group's folder, and the group's own
    // sync is told of no copies: the trash they would move to is one the app does not show.
    ChoiceBench().run {
        val shared = "notes/Shared/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c/List.md"
        phone.files[shared] = "list".toByteArray()
        phone.copies["$shared:2"] = "list".toByteArray()
        phone.copies["$shared:3"] = "from the group".toByteArray()
        check(syncPhone().let { it == quiet && it.cleared() == 0 to 0 } && phone.copies.size == 2 && trashed().isEmpty())
    }
    ChoiceBench().run {
        phone.group = true
        conflict(note, "phone", "cloud")
        other.files[note] = "phone".toByteArray()
        syncOther()
        val touched = phone.touched
        check(syncPhone().let { it == quiet && it.cleared() == 0 to 0 } && copied() == listOf("cloud") && trashed().isEmpty() && phone.touched == touched)
    }
    // An attachment has no trash and no card: its copies are left as they are, as before.
    ChoiceBench().run {
        val drawing = "attachments/drawing.png"
        other.files[drawing] = "lines".toByteArray()
        syncOther()
        syncPhone()
        phone.copies["$drawing:1"] = "lines".toByteArray()
        val touched = phone.touched
        check(syncPhone().let { it == quiet && it.cleared() == 0 to 0 } && phone.copies.size == 1 && phone.touched == touched)
    }
    // A copy that cannot be moved now, because the folder refuses, stays as it is and does not stop the sync: the rest
    // syncs, and the next sync tries the copy again.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        other.files[note] = "phone".toByteArray()
        other.files["notes/New.md"] = "new".toByteArray()
        syncOther()
        phone.stuck = note
        check(syncPhone().let { it == CloudSyncReport(downloaded = 1) && it.cleared() == 0 to 0 && it.copiesStuck == 1 } && copied() == listOf("cloud") && trashed().isEmpty() && text(phone, "notes/New.md") == "new")
        phone.stuck = null
        check(syncPhone().let { it == quiet && it.cleared() == 1 to 0 && it.copiesStuck == 0 } && phone.copies.isEmpty() && trashed() == listOf("cloud"))
    }

    // What the sync message says about it; nothing when nothing was cleared.
    check(CloudSyncEngine.copiesSaid(CloudSettled()) == null)
    check(CloudSyncEngine.copiesSaid(CloudSettled(trashed = 1)) == "Moved 1 extra copy to Trash." && CloudSyncEngine.copiesSaid(CloudSettled(trashed = 3)) == "Moved 3 extra copies to Trash.")
    check(CloudSyncEngine.copiesSaid(CloudSettled(same = 1)) == "Removed 1 extra copy that was the same as its note." && CloudSyncEngine.copiesSaid(CloudSettled(same = 2)) == "Removed 2 extra copies that were the same as their notes.")
    check(CloudSyncEngine.copiesSaid(CloudSettled(trashed = 1, doubles = 1)) == "Moved 1 extra copy to Trash. Removed 1 extra copy that was the same as one in Trash.")
    check(CloudSyncEngine.copiesSaid(CloudSettled(trashed = 2, same = 1, doubles = 3)) == "Moved 2 extra copies to Trash. Removed 3 extra copies that were the same as one in Trash. Removed 1 extra copy that was the same as its note.")
    println("Native extra-copy checks passed: a conflict that ended without a choice (settled elsewhere, made the same by hand, merged, the note gone on both sides) and a copy left by an earlier version lose their copies at the next sync, to the trash or gone when the copy is the note itself; a note still in conflict, too big, with a newest version that does not open or waiting for an answer keeps them, and so do a moved copy, the trash, a shared group and an attachment; a copy that cannot be moved does not stop the sync")
}

/**
 * A conflict that waits costs the next sync nothing (issue #156). The app passes the conflicts a sync left after
 * comparing on to the next sync. One that is unchanged, with its copy still there, is reported again without a
 * download, a merge or a touch of the phone's files; anything that differs sends the file through the comparison.
 */
private fun checkWaiting() {
    val note = "notes/Plan.md"
    val drawing = "attachments/drawing.png"
    val quiet = CloudSyncReport()
    fun bytes(text: String) = text.toByteArray()
    fun choice(choice: CloudSyncChoice, found: CloudSyncConflict) = mapOf(found.path to CloudSyncDecision(choice, found.revision, found.onPhone))

    // 1. Every kind of conflict a comparison leaves waits on untouched: changed on both sides, deleted here and changed
    // there, deleted there and changed here, and an attachment. The report is the same, with what a choice needs.
    for ((path, mine, theirs) in listOf(Triple(note, "phone", "cloud"), Triple(note, null, "cloud"), Triple(note, "phone", null), Triple(drawing, "phone lines", "cloud lines"))) ChoiceBench().run {
        val found = conflict(path, mine, theirs)
        val first = again()
        check(first.conflictFiles == listOf(found) && first.waiting.single().let { it.path == path && it.cloud.revision == found.revision && it.cloud.deleted == found.cloudDeleted && (it.phoneHash != null) == found.onPhone }) { path }
        val before = work()
        val copies = copied()
        val next = again(first.waiting)
        check(next == first && next.conflictFiles == listOf(found) && next.waiting == first.waiting && next.decidedPaths.isEmpty() && next.uploadedPaths.isEmpty()) { path }
        check(work() == before && copied() == copies && trashed().isEmpty() && text(phone, path) == mine) { path }
        // Without the list the same sync does that work again, with the same outcome.
        val full = again()
        check(full == first && full.waiting == first.waiting && work() != before && copied() == copies) { path }
    }

    // A note too long to merge is a conflict of the comparison as well: it waits without being downloaded again.
    ChoiceBench().run {
        val long = "x".repeat(CloudSyncEngine.MERGE_BYTES)
        conflict(note, "phone $long", "cloud $long")
        val first = again()
        val before = work()
        check(first.waiting.size == 1 && again(first.waiting).let { it == first && it.waiting == first.waiting } && work() == before)
    }

    // Thirty conflicts wait: the next sync does none of that work, and a choice for one does the work of one.
    ChoiceBench().run {
        val found = (1..30).map { conflict("notes/Note $it.md", "phone $it", "cloud $it") }
        val first = again()
        check(first.conflicts == 30 && first.waiting.size == 30)
        val before = work()
        check(again(first.waiting).let { it == first && it.conflictFiles == first.conflictFiles && it.waiting == first.waiting } && work() == before)
        val one = found[10]
        val report = again(first.waiting, choice(CloudSyncChoice.PHONE, one))
        check(report.uploaded == 1 && report.decidedPaths == listOf(one.path) && report.conflicts == 29 && report.waiting == first.waiting.filter { it.path != one.path })
        // That one note was read to go up, and its copy left for the trash: nothing else.
        check(work() == listOf(before[0], before[1], before[2] + 1, before[3] + 1) && trashed() == listOf("cloud 11") && copied().size == 29)
    }

    // 2. The note changes on the phone: it is compared again. It stays a conflict, kept as what the comparison sees now...
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        val first = again()
        phone.files[note] = bytes("phone, later")
        val before = work()
        val next = again(first.waiting)
        check(next.conflicts == 1 && work() != before && next.waiting != first.waiting && next.waiting.single().phoneHash == CloudSyncEngine.hash(bytes("phone, later")))
        // ...or it is the cloud's text now, and no conflict.
        phone.files[note] = bytes("cloud")
        check(again(next.waiting).let { it == quiet && it.waiting.isEmpty() })
    }
    // Or the two merge now: then they are merged, as without the list.
    val start = "one\ntwo\nthree\n"
    val theirs = "ONE\ntwo\nthree\n"
    val apart = "one\ntwo\nTHREE\n"
    val merged = "ONE\ntwo\nTHREE\n"
    fun ChoiceBench.shared() {
        other.files[note] = bytes(start)
        syncOther()
        check(again() == CloudSyncReport(downloaded = 1))
        other.files[note] = bytes(theirs)
        syncOther()
    }
    ChoiceBench().run {
        shared()
        phone.files[note] = bytes("uno\ntwo\nthree\n")
        val first = again()
        check(first.conflicts == 1 && first.waiting.size == 1 && again(first.waiting).let { it == first && it.waiting == first.waiting })
        phone.files[note] = bytes(apart)
        check(again(first.waiting).let { it == CloudSyncReport(uploaded = 1) && it.waiting.isEmpty() } && text(phone, note) == merged && String(cloud(note).bytes) == merged)
    }

    // 3. The cloud gets a newer version: compared again, with a copy of that version next to the one that was there.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        val first = again()
        other.files[note] = bytes("cloud again")
        syncOther()
        val next = again(first.waiting)
        check(next.conflictFiles == listOf(CloudSyncConflict(note, 3, cloudDeleted = false, onPhone = true)) && copied() == listOf("cloud", "cloud again"))
        check(next.waiting.single().cloud == CloudSyncBase(3, CloudSyncEngine.hash(bytes("cloud again"))) && again(next.waiting).let { it == next && it.waiting == next.waiting })
    }

    // 4. The copy is gone (thrown away without a choice): compared again, and the copy is back.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        val first = again()
        phone.copies.clear()
        val before = work()
        check(again(first.waiting).let { it == first && it.waiting == first.waiting } && copied() == listOf("cloud") && work() != before)
    }

    // 5. A choice for a conflict that waits is applied, whichever it is, and then it waits no more: not in the list the
    // sync leaves, and not when the app still had the old list (a sync cut off before it was kept).
    for (chosen in CloudSyncChoice.entries) ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        val first = again()
        val report = again(first.waiting, choice(chosen, found))
        check(report.decidedPaths == listOf(note) && report.conflicts == 0 && report.waiting.isEmpty() && phone.copies.isEmpty()) { chosen }
        check(text(phone, note) == (if (chosen == CloudSyncChoice.CLOUD) "cloud" else "phone") && String(cloud(note).bytes) == text(phone, note)) { chosen }
        check(again(report.waiting) == quiet && again(first.waiting).let { it == quiet && it.waiting.isEmpty() }) { chosen }
    }
    // A choice that is not for what is there now (the cloud moved on) changes nothing, and the conflict it finds is kept.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        val first = again()
        val report = again(first.waiting, choice(CloudSyncChoice.CLOUD, found.copy(revision = 9)))
        check(report == first && report.decidedPaths.isEmpty() && report.waiting == first.waiting && text(phone, note) == "phone")
    }

    // 6. A conflict left because a file here could not be written or read is not kept: the next sync tries again.
    // A download that finds the note saved again meanwhile:
    ChoiceBench().run {
        shared()
        phone.race = true
        val report = again()
        check(report.conflicts == 1 && report.waiting.isEmpty() && text(phone, note) == "racing edit")
        check(again(report.waiting).let { it.conflicts == 1 && it.waiting.single().phoneHash == CloudSyncEngine.hash(bytes("racing edit")) })
    }
    // Two versions that merge, where the merged note could not be saved. Kept as a conflict, the note would wait for a
    // choice for good; now the next sync, with the same text here, merges them.
    ChoiceBench().run {
        shared()
        phone.files[note] = bytes(apart)
        phone.race = true
        val report = again()
        check(report.conflicts == 1 && report.waiting.isEmpty() && text(phone, note) == "racing edit" && copied() == listOf(theirs))
        phone.files[note] = bytes(apart)
        check(again(report.waiting) == CloudSyncReport(uploaded = 1) && text(phone, note) == merged)
    }
    // The same where the merged note is the cloud's own text, which has this phone's change in it already.
    ChoiceBench().run {
        other.files[note] = bytes(start)
        syncOther()
        check(again() == CloudSyncReport(downloaded = 1))
        other.files[note] = bytes(merged)
        syncOther()
        phone.files[note] = bytes(apart)
        phone.race = true
        val report = again()
        check(report.conflicts == 1 && report.waiting.isEmpty() && text(phone, note) == "racing edit" && copied() == listOf(merged))
        phone.files[note] = bytes(apart)
        check(again(report.waiting) == CloudSyncReport(downloaded = 1) && text(phone, note) == merged)
    }
    // The note is not what it was when the sync looked at the folder (saved in between, same size and time): not compared.
    ChoiceBench().run {
        shared()
        phone.files[note] = bytes("uno\ntwo\nthree\n")
        val first = again()
        other.files[note] = bytes("EEN\ntwo\nthree\n")
        syncOther()
        phone.files.getValue(note)[0] = 'U'.code.toByte()
        val report = again(first.waiting)
        check(report.conflicts == 1 && report.waiting.isEmpty() && text(phone, note) == "Uno\ntwo\nthree\n")
    }
    // A choice that could not be applied, because the note was saved again at that moment.
    ChoiceBench().run {
        val found = conflict(note, "phone", "cloud")
        val first = again()
        phone.race = true
        val report = again(first.waiting, choice(CloudSyncChoice.CLOUD, found))
        check(report.conflicts == 1 && report.waiting.isEmpty() && text(phone, note) == "racing edit" && trashed().isEmpty())
        check(again(report.waiting).let { it.conflicts == 1 && it.waiting.size == 1 })
    }
    // The same for the choice to follow the cloud's deletion: the note could not go to the trash.
    ChoiceBench().run {
        val found = conflict(note, "phone", null)
        val first = again()
        phone.race = true
        val report = again(first.waiting, choice(CloudSyncChoice.CLOUD, found))
        check(report.conflicts == 1 && report.deleted == 0 && report.waiting.isEmpty() && text(phone, note) == "racing edit" && trashed().isEmpty())
        check(again(report.waiting).let { it.conflicts == 1 && it.waiting.single().let { kept -> kept.cloud.deleted && kept.phoneHash == CloudSyncEngine.hash(bytes("racing edit")) } })
    }
    // A new note from the cloud that could not be saved here: a note of that name was made at that moment.
    ChoiceBench().run {
        other.files[note] = bytes("cloud")
        syncOther()
        phone.race = true
        val report = again()
        check(report.conflicts == 1 && report.downloaded == 0 && report.waiting.isEmpty() && text(phone, note) == "racing edit" && copied() == listOf("cloud"))
        check(again(report.waiting).let { it.conflicts == 1 && it.waiting.single().let { kept -> kept.base == null && kept.phoneHash == CloudSyncEngine.hash(bytes("racing edit")) } })
    }
    // A note deleted in the cloud that could not be removed here: it was saved again at that moment.
    ChoiceBench().run {
        other.files[note] = bytes(start)
        syncOther()
        check(again() == CloudSyncReport(downloaded = 1))
        other.files.remove(note)
        syncOther()
        phone.race = true
        val report = again()
        check(cloud(note).deleted && report.conflicts == 1 && report.deleted == 0 && report.waiting.isEmpty() && text(phone, note) == "racing edit")
        check(again(report.waiting).let { it.conflicts == 1 && it.waiting.single().cloud.deleted })
    }
    // A note deleted here whose deletion could not go to the cloud: a note of that name was saved at that moment. It is a
    // note changed here now, and goes up.
    ChoiceBench().run {
        other.files[note] = bytes(start)
        syncOther()
        check(again() == CloudSyncReport(downloaded = 1))
        phone.files.remove(note)
        phone.race = true
        val report = again()
        check(!cloud(note).deleted && report.conflicts == 1 && report.deleted == 0 && report.waiting.isEmpty() && text(phone, note) == "racing edit")
        check(again(report.waiting) == CloudSyncReport(uploaded = 1) && String(cloud(note).bytes) == "racing edit")
    }

    // The version both last shared. When the cloud says it is gone for good (locked behind a plan, or cleared), the two
    // do not merge without it, and that conflict waits like any other, also when the cloud can give the version again...
    ChoiceBench().run {
        shared()
        phone.files[note] = bytes(apart)
        val shared = requireNotNull(remote.history.remove(note to 1))
        val first = again()
        check(first.conflicts == 1 && first.waiting.single().base == CloudSyncBase(1, CloudSyncEngine.hash(bytes(start))) && remote.bases == 1)
        remote.history[note to 1] = shared
        val before = work()
        check(again(first.waiting).let { it == first && it.waiting == first.waiting } && work() == before)
        // ...until the note changes, or the app is updated and its list no longer counts: then they merge.
        check(again() == CloudSyncReport(uploaded = 1) && text(phone, note) == merged && String(cloud(note).bytes) == merged)
    }
    // A failure to get that version that is passed on (which failures those are: [CloudSyncEngine.baseGone], below)
    // stops the sync before anything is left to wait, and the next sync that gets the version merges.
    ChoiceBench().run {
        shared()
        phone.files[note] = bytes(apart)
        val refusing = object : CloudSyncRemote by remote { override fun base(path: String, revision: Int): ByteArray? = error("Refused for now") }
        check(runCatching { again(cloud = refusing) }.exceptionOrNull()?.message == "Refused for now" && text(phone, note) == apart && String(cloud(note).bytes) == theirs)
        check(again() == CloudSyncReport(uploaded = 1) && text(phone, note) == merged && String(cloud(note).bytes) == merged)
    }
    // Which failures mean there is no such version, for the own notes and for a shared group's. Of the cloud's refusals
    // only a version locked behind a plan and one that was cleared: a device on hold (403), signed out (401) or a server
    // error is passed on. So is a connection that failed. A version that does not open is none for a group only.
    for (group in listOf(false, true)) {
        check((300..599).filter { CloudSyncEngine.baseGone(it, offline = false, group = group) } == listOf(402, 404) && !CloudSyncEngine.baseGone(-1, offline = false, group = group)) { group }
        check(!CloudSyncEngine.baseGone(null, offline = true, group = group) && CloudSyncEngine.baseGone(null, offline = false, group = group) == group) { group }
    }

    // 7. Each part of what the comparison saw counts. A list that differs from the conflict in one of them is not this
    // conflict, and the file is compared: another cloud version, another file here, another shared version.
    ChoiceBench().run {
        conflict(note, "phone", "cloud")
        val first = again()
        val kept = first.waiting.single()
        val base = requireNotNull(kept.base)
        val odd = CloudSyncEngine.hash(bytes("something else"))
        check(kept == CloudSyncWaiting(note, CloudSyncBase(2, CloudSyncEngine.hash(bytes("cloud"))), CloudSyncEngine.hash(bytes("phone")), CloudSyncBase(1, CloudSyncEngine.hash(bytes("start")))))
        for (other in listOf(kept.copy(path = "notes/Other.md"), kept.copy(cloud = kept.cloud.copy(revision = 3)), kept.copy(cloud = kept.cloud.copy(hash = odd)), kept.copy(cloud = kept.cloud.copy(deleted = true)),
            kept.copy(phoneHash = odd), kept.copy(phoneHash = null), kept.copy(base = null), kept.copy(base = base.copy(revision = 2)), kept.copy(base = base.copy(hash = odd)), kept.copy(base = base.copy(deleted = true)))) {
            val before = work()
            check(again(listOf(other)).let { it == first && it.waiting == first.waiting } && work() != before) { other }
        }
        // The list of an older sync next to this one changes nothing either.
        val before = work()
        check(again(listOf(kept.copy(cloud = kept.cloud.copy(revision = 1)), kept)).let { it == first && it.waiting == first.waiting } && work() == before)
    }
    // And only this version of the app's own list counts: after an update every conflict is compared once more.
    val list = listOf(CloudSyncWaiting(note, CloudSyncBase(2, "cloud"), "phone", null))
    check(CloudSyncEngine.waitingFor(146, 146, list) == list && CloudSyncEngine.waitingFor(147, 146, list).isEmpty() && CloudSyncEngine.waitingFor(145, 146, list).isEmpty() && CloudSyncEngine.waitingFor(146, null, list).isEmpty())
    println("Native waiting-conflict checks passed: a conflict that waits unchanged costs the next sync no download, merge or touch of the phone's files, for every kind of conflict and for thirty at once; a note or cloud version that changed, a copy that is gone, and a list that differs in any part are compared again; a choice is applied and ends the wait; a conflict left by a failed write, read or deletion is not kept; without the shared version a conflict waits only when that version is gone for good, and a refusal for now stops the sync; another app version's list does not count")
}

/** Undo of an archive puts the note back on its old path: one note, its history goes on, no copy. Before a sync the cloud sees nothing. */
private fun checkUndoMove() {
    val remote = CheckRemote()
    val phone = CheckLocal()
    val desktop = CheckLocal()
    val tp = mutableMapOf<String, CloudSyncBase>()
    val td = mutableMapOf<String, CloudSyncBase>()
    fun syncPhone() = engineSync(remote, phone, tp) {}
    fun syncDesktop() = engineSync(remote, desktop, td) {}
    val note = "notes/Plan.md"
    val archived = "notes/Archive/Plan.md"
    fun move(from: String, to: String) { phone.files[to] = phone.files.remove(from)!! }
    fun quiet(report: CloudSyncReport) = report.uploaded == 0 && report.downloaded == 0 && report.deleted == 0 && report.conflicts == 0
    phone.files[note] = "Plan".toByteArray()
    syncPhone()
    syncDesktop()
    // Archive, sync, Undo, sync: the old path gets a new version on top of its deleted one, the archive copy goes.
    move(note, archived)
    syncPhone()
    check(syncDesktop().let { it.downloaded == 1 && it.deleted == 1 })
    move(archived, note)
    check(syncPhone().let { it.uploaded == 1 && it.deleted == 1 && it.downloaded == 0 && it.conflicts == 0 })
    check(syncDesktop().let { it.downloaded == 1 && it.deleted == 1 && it.uploaded == 0 && it.conflicts == 0 })
    for (side in listOf(phone, desktop)) check(side.files.keys == setOf(note) && String(side.files.getValue(note)) == "Plan" && side.copies.isEmpty())
    check(remote.files.getValue(note).let { it.revision == 3 && !it.deleted } && remote.files.getValue(archived).deleted)
    check(quiet(syncPhone()) && quiet(syncDesktop()))
    // Archive and Undo before a sync: the cloud sees nothing.
    move(note, archived)
    move(archived, note)
    check(quiet(syncPhone()) && quiet(syncDesktop()) && desktop.files.keys == setOf(note))
    println("Native undo check passed: archive and Undo after and before a sync, one note on the old path, history goes on, no copy")
}

/** 5,000 files and about 300 MB; checkCloudSync runs in a 160 MiB heap, so a sync that held them all would fail. */
/** The shared cases of cloud/shared/merge-vectors.json (as base64 lines from the check script), then two devices. */
private fun checkMerge() {
    val input = requireNotNull(System.getenv("JOTDROP_MERGE_INPUT")) { "JOTDROP_MERGE_INPUT is missing" }
    val decode = CloudCrypto::decode
    var cases = 0
    for (line in java.io.File(input).readLines().filter { it.isNotBlank() }) {
        val (name, base, local, cloud, merged) = line.split('\t')
        val result = CloudNoteMerge.merge(if (base == "-") null else decode(base), decode(local), decode(cloud))
        check(if (merged == "-") result == null else result != null && result.contentEquals(decode(merged))) { "Merge case failed: ${String(decode(name))}" }
        cases++
    }
    check(cases >= 3000) { "Too few merge cases" }

    val remote = CheckRemote()
    val desktop = CheckLocal()
    val phone = CheckLocal()
    val td = mutableMapOf<String, CloudSyncBase>()
    val tp = mutableMapOf<String, CloudSyncBase>()
    fun syncDesktop() = engineSync(remote, desktop, td) {}
    fun syncPhone() = engineSync(remote, phone, tp) {}
    val note = "notes/daily.md"
    val body = "# Daily\n\nStretch.\n"
    desktop.files[note] = "---\ntags:\n  - health\nreminder: 2026-10-27T14:00\nreminder_repeat: daily\nreminder_done: 9\n---\n$body".toByteArray()
    syncDesktop()
    syncPhone()
    // 14:00: the reminder goes off on both, each writes the next one its own way; the desktop also sets the card order.
    desktop.files[note] = "---\ntags:\n  - health\nreminder: 2026-10-28T14:00\nreminder_repeat: daily\nreminder_done: 10\norder: -5\n---\n$body".toByteArray()
    phone.files[note] = "---\ntags: [health]\nreminder: \"2026-10-28T14:00\"\nreminder_repeat: daily\nreminder_done: 10\n---\n$body".toByteArray()
    check(syncDesktop().uploaded == 1)
    check(syncPhone().let { it.downloaded == 1 && it.uploaded == 0 && it.conflicts == 0 })
    check(phone.files.getValue(note).contentEquals(desktop.files.getValue(note)) && phone.copies.isEmpty())
    // The phone pins the card while the desktop edits the text: one merged note, both ways.
    val pinned = "---\ntags:\n  - health\nreminder: 2026-10-28T14:00\nreminder_repeat: daily\nreminder_done: 10\norder: -5\npinned: true\n---\n"
    phone.files[note] = "$pinned$body".toByteArray()
    desktop.files[note] = "---\ntags:\n  - health\nreminder: 2026-10-28T14:00\nreminder_repeat: daily\nreminder_done: 10\norder: -5\n---\n# Daily\n\nStretch and walk.\n".toByteArray()
    syncDesktop()
    check(syncPhone().let { it.uploaded == 1 && it.conflicts == 0 })
    val merged = "$pinned# Daily\n\nStretch and walk.\n"
    check(String(phone.files.getValue(note)) == merged && String(remote.files.getValue(note).bytes) == merged)
    check(syncDesktop().downloaded == 1 && String(desktop.files.getValue(note)) == merged)
    check(phone.copies.isEmpty() && desktop.copies.isEmpty())
    // Both change the text: still both versions, as before.
    phone.files[note] = merged.replace("walk", "run").toByteArray()
    desktop.files[note] = merged.replace("walk", "swim").toByteArray()
    syncDesktop()
    check(syncPhone().conflicts == 1 && String(phone.files.getValue(note)) == merged.replace("walk", "run"))
    // Without the shared version (locked or cleared), a field on one side only is not merged.
    phone.files[note] = remote.files.getValue(note).bytes.copyOf()
    syncPhone()
    remote.history.clear()
    phone.files[note] = String(remote.files.getValue(note).bytes).replace("pinned: true\n", "").toByteArray()
    desktop.files[note] = String(remote.files.getValue(note).bytes).replace("order: -5", "order: -6").toByteArray()
    syncDesktop()
    check(syncPhone().conflicts == 1)

    // A list: each device ticks its own lines, both end up with all the ticks and no copy.
    val listRemote = CheckRemote()
    val listDesktop = CheckLocal()
    val listPhone = CheckLocal()
    val tld = mutableMapOf<String, CloudSyncBase>()
    val tlp = mutableMapOf<String, CloudSyncBase>()
    fun syncListDesktop() = engineSync(listRemote, listDesktop, tld) {}
    fun syncListPhone() = engineSync(listRemote, listPhone, tlp) {}
    val list = "notes/Shopping.md"
    listDesktop.files[list] = "- [ ] milk\n- [ ] eggs\n- [ ] milk\n".toByteArray()
    syncListDesktop()
    syncListPhone()
    listDesktop.files[list] = "- [x] milk\n- [ ] eggs\n- [ ] milk\n".toByteArray()
    listPhone.files[list] = "- [ ] milk\n- [x] eggs\n- [ ] milk\n".toByteArray()
    syncListDesktop()
    check(syncListPhone().let { it.uploaded == 1 && it.conflicts == 0 })
    check(syncListDesktop().downloaded == 1)
    check(String(listDesktop.files.getValue(list)) == "- [x] milk\n- [x] eggs\n- [ ] milk\n" && listDesktop.files.getValue(list).contentEquals(listPhone.files.getValue(list)))
    check(listDesktop.copies.isEmpty() && listPhone.copies.isEmpty())
    // At home the list is dragged into the order of the shop while the phone ticks that task: the tick goes along.
    listDesktop.files[list] = "- [ ] milk\n- [ ] eggs\n- [ ] bread\n- [ ] cheese\n".toByteArray()
    syncListDesktop()
    syncListPhone()
    listDesktop.files[list] = "- [ ] eggs\n- [ ] bread\n- [ ] cheese\n- [ ] milk\n".toByteArray()
    listPhone.files[list] = "- [x] milk\n- [ ] eggs\n- [ ] bread\n- [ ] cheese\n".toByteArray()
    syncListDesktop()
    check(syncListPhone().let { it.uploaded == 1 && it.conflicts == 0 })
    check(syncListDesktop().downloaded == 1)
    check(String(listDesktop.files.getValue(list)) == "- [ ] eggs\n- [ ] bread\n- [ ] cheese\n- [x] milk\n" && listDesktop.files.getValue(list).contentEquals(listPhone.files.getValue(list)))
    // Both drag the same task, each to its own place: it is there once, where the cloud has it (the desktop was first).
    listDesktop.files[list] = "- [ ] bread\n- [ ] cheese\n- [x] milk\n- [ ] eggs\n".toByteArray()
    listPhone.files[list] = "- [ ] bread\n- [ ] cheese\n- [ ] eggs\n- [x] milk\n- [ ] tea\n".toByteArray()
    syncListDesktop()
    check(syncListPhone().let { it.uploaded == 1 && it.conflicts == 0 })
    check(syncListDesktop().downloaded == 1)
    check(String(listDesktop.files.getValue(list)) == "- [ ] bread\n- [ ] cheese\n- [x] milk\n- [ ] eggs\n- [ ] tea\n" && listDesktop.files.getValue(list).contentEquals(listPhone.files.getValue(list)))
    // Both tick the same task. One device has "Move checked items to the bottom" on, so there the task moves as well:
    // it is there once, ticked, where that device has it. First the desktop moves it (the phone ticks one more task),
    // then the phone.
    listDesktop.files[list] = "- [ ] bread\n- [x] milk\n- [ ] eggs\n- [ ] tea\n- [x] cheese\n".toByteArray()
    listPhone.files[list] = "- [ ] bread\n- [x] cheese\n- [x] milk\n- [x] eggs\n- [ ] tea\n".toByteArray()
    syncListDesktop()
    check(syncListPhone().let { it.uploaded == 1 && it.conflicts == 0 })
    check(syncListDesktop().downloaded == 1)
    check(String(listDesktop.files.getValue(list)) == "- [ ] bread\n- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] cheese\n" && listDesktop.files.getValue(list).contentEquals(listPhone.files.getValue(list)))
    listDesktop.files[list] = "- [x] bread\n- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] cheese\n".toByteArray()
    listPhone.files[list] = "- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] bread\n- [x] cheese\n".toByteArray()
    syncListDesktop()
    check(syncListPhone().let { it.uploaded == 1 && it.conflicts == 0 })
    check(syncListDesktop().downloaded == 1)
    check(String(listDesktop.files.getValue(list)) == "- [x] milk\n- [x] eggs\n- [ ] tea\n- [x] bread\n- [x] cheese\n" && listDesktop.files.getValue(list).contentEquals(listPhone.files.getValue(list)))
    // Both devices have "Move checked items to the bottom" on and tick the same task; the phone ticks another task too.
    // A task is the same task whatever its tick: it is there once, with the ticks of both (design checklists-77-v2, part 8).
    listDesktop.files[list] = "- [ ] milk\n- [ ] eggs\n- [ ] bread\n- [ ] cheese\n".toByteArray()
    syncListDesktop()
    syncListPhone()
    listDesktop.files[list] = "- [ ] eggs\n- [ ] bread\n- [ ] cheese\n- [x] milk\n".toByteArray()
    listPhone.files[list] = "- [ ] bread\n- [ ] cheese\n- [x] eggs\n- [x] milk\n".toByteArray()
    syncListDesktop()
    check(syncListPhone().let { it.uploaded == 1 && it.conflicts == 0 })
    check(syncListDesktop().downloaded == 1)
    check(String(listDesktop.files.getValue(list)) == "- [ ] bread\n- [ ] cheese\n- [x] milk\n- [x] eggs\n" && listDesktop.files.getValue(list).contentEquals(listPhone.files.getValue(list)))
    check(listDesktop.copies.isEmpty() && listPhone.copies.isEmpty())
    // Without the shared version it is both versions, as before, with nothing lost.
    listRemote.history.clear()
    listDesktop.files[list] = "- [x] milk\n- [x] eggs\n- [x] milk\n".toByteArray()
    listPhone.files[list] = "- [ ] milk\n- [x] eggs\n- [ ] milk\n".toByteArray()
    syncListDesktop()
    check(syncListPhone().conflicts == 1 && String(listPhone.files.getValue(list)) == "- [ ] milk\n- [x] eggs\n- [ ] milk\n")

    // A shared space's folder is not part of the vault, in either direction; an ordinary folder called Shared is.
    val spaceRemote = CheckRemote()
    val spaceDevice = CheckLocal()
    val spaces = mutableMapOf<String, CloudSyncBase>()
    fun syncSpaces() = engineSync(spaceRemote, spaceDevice, spaces) {}
    val spaceNote = "notes/Shared/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c/List.md"
    val ordinary = "notes/Shared/Holiday.md"
    spaceDevice.files[spaceNote] = "From the space\n".toByteArray()
    spaceDevice.files[ordinary] = "My own note\n".toByteArray()
    check(syncSpaces().uploaded == 1 && spaceRemote.files.keys == setOf(ordinary))
    // An old app uploaded the space's note into the vault: it stays there untouched and does not come down.
    val oldCopy = "notes/Shared/3F2A1C9E-8B7D-4E6F-A5C4-1D2E3F4A5B6C/Old.md"
    spaceRemote.write(oldCopy, "Old copy\n".toByteArray(), 0)
    spaces[oldCopy] = CloudSyncBase(1, spaceRemote.files.getValue(oldCopy).hash, false)
    val quiet = syncSpaces()
    check(quiet.uploaded == 0 && quiet.downloaded == 0 && quiet.deleted == 0 && quiet.conflicts == 0)
    check(oldCopy !in spaceDevice.files && !spaceRemote.files.getValue(oldCopy).deleted && oldCopy !in spaces)
    spaceDevice.files.remove(spaceNote)
    check(syncSpaces().deleted == 0 && !spaceRemote.files.getValue(oldCopy).deleted)
    for (path in listOf("notes/Shared/not-an-id/List.md", "notes/Shared/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c.md", "notes/Other/3f2a1c9e-8b7d-4e6f-a5c4-1d2e3f4a5b6c/List.md")) check(!CloudSyncEngine.isSpacePath(path)) { path }

    println("Native merge checks passed: $cases shared cases, a daily reminder on two devices, text and fields from different devices, ticks on different lines, a task dragged here and ticked or dragged there, a task ticked on both and moved on one, a task ticked and moved on both, overlaps keep both versions, shared spaces stay out of the vault")
}

private fun checkScale() {
    val started = System.currentTimeMillis()
    val cloud = ScaleCloud()
    val a = ScaleDevice(cloud)
    val b = ScaleDevice(cloud)
    var total = 0L
    for (n in 0 until 4500) { a.set("notes/Folder ${n % 30}/Note $n.md", "notes/$n#1#2048"); total += 2048 }
    for (n in 0 until 500) {
        val size = if (n < 10) CloudCrypto.MAX_FILE_BYTES else 520 * 1024
        a.set("attachments/photo-$n.jpg", "attachments/$n#1#$size")
        total += size
    }
    check(total > 290L * 1024 * 1024)
    check(a.sync() == CloudSyncReport(uploaded = 5000))
    a.reads = 0
    cloud.reads = 0
    check(a.sync() == CloudSyncReport())
    check(a.reads == 0 && cloud.reads == 0) { "A quiet sync reads and downloads nothing" }

    // A new device, cut off twice: once while it learns the cloud, once while it downloads.
    check(runCatching { b.sync { check(cloud.reads < 2000) { "Cut off" } } }.isFailure)
    b.restart()
    val learned = b.index.objects.size
    check(learned >= 1000) { "Files learned before the cut-off are kept" }
    cloud.reads = 0
    check(runCatching { b.sync { check(b.writes < 1500) { "Cut off" } } }.isFailure)
    b.restart()
    check(cloud.reads - b.writes <= 5000 - learned + 1) { "A resumed listing reads only the files it had not learned" }
    val resumed = b.sync()
    check(resumed.uploaded == 0 && resumed.conflicts == 0)
    check(b.writes == 5000) { "Every file arrives exactly once" }
    check(b.files == a.files)

    // Downloaded files are read once more to learn their time; after that a quiet sync reads nothing.
    b.sync()
    b.reads = 0
    cloud.reads = 0
    check(b.sync() == CloudSyncReport() && b.reads == 0 && cloud.reads == 0)

    // Small changes stay small.
    for (n in 0 until 10) a.set("notes/Folder ${n % 30}/Note $n.md", "notes/$n#2#2100")
    for (n in 10 until 15) a.files.remove("notes/Folder ${n % 30}/Note $n.md")
    a.reads = 0
    check(a.sync() == CloudSyncReport(uploaded = 10, deleted = 5) && a.reads == 10)
    cloud.reads = 0
    check(b.sync() == CloudSyncReport(downloaded = 10, deleted = 5) && cloud.reads <= 15)

    // A device that already has the files learns the cloud from manifests alone: no piece is downloaded.
    val c = ScaleDevice(cloud)
    for ((path, recipe) in a.files) c.set(path, recipe)
    cloud.downloads = 0
    check(c.sync() == CloudSyncReport() && cloud.downloads == 0)
    println("Native sync scale check passed: 5,000 files, ${total / 1024 / 1024} MiB in a ${Runtime.getRuntime().maxMemory() / 1024 / 1024} MiB heap, cut off twice and resumed, ${(System.currentTimeMillis() - started) / 1000} s")
}

/** A phone that has these files and has synced them, its cloud, and another device on that cloud: for the brake on many deletions. */
private class BrakeBench(paths: List<String>) {
    val remote = CheckRemote()
    val phone = CheckLocal()
    val other = CheckLocal()
    val phoneBase = mutableMapOf<String, CloudSyncBase>()
    private val otherBase = mutableMapOf<String, CloudSyncBase>()
    init {
        for (path in paths) put(phone, path)
        check(sync().uploaded == paths.size)
    }
    /**
     * [asked]: what the last sync left waiting, as the app keeps it next to the shared state: the question that is still open.
     * [askedRemoved] and [answers]: the same for files deleted in the cloud that wait on this phone, and the answer for them.
     */
    fun sync(decisions: Map<String, CloudSyncDecision> = emptyMap(), folderMissing: Boolean = false, cloud: CloudSyncRemote = remote, asked: List<CloudSyncMissing> = emptyList(),
        askedRemoved: List<CloudSyncMissing> = emptyList(), answers: Map<String, CloudSyncAnswer> = emptyMap()) =
        engineSync(cloud, phone, phoneBase, decisions = decisions, folderMissing = folderMissing, asked = asked, askedRemoved = askedRemoved, answers = answers) {}
    fun syncOther(askedRemoved: List<CloudSyncMissing> = emptyList(), answers: Map<String, CloudSyncAnswer> = emptyMap()) =
        engineSync(remote, other, otherBase, askedRemoved = askedRemoved, answers = answers) {}
    /** The person's answer for files deleted in the cloud that wait here: back in the cloud, or removed here too. */
    fun answers(removed: List<CloudSyncMissing>, restore: Boolean) = removed.associate { it.path to CloudSyncAnswer(it.revision, restore) }
    /**
     * What another device does in the cloud, one that asks nothing first (an app from before the brake, or the web app):
     * it deletes files, moves one (its content under another name), writes a new version, or the cloud clears a file.
     * [byHand]: it was the web app.
     */
    fun drop(paths: List<String>, byHand: Boolean = false) = paths.forEach { path ->
        remote.files[path] = remote.files.getValue(path).let { it.copy(revision = it.revision + 1, deleted = true) }
        if (byHand) remote.byHand += path else remote.byHand -= path
    }
    fun moveThere(from: String, to: String) { remote.write(to, remote.files.getValue(from).bytes, 0); drop(listOf(from)) }
    fun putThere(path: String, text: String = "Text of $path") { remote.write(path, text.toByteArray(), remote.files[path]?.revision ?: 0) }
    /** The paths this phone has now. */
    fun phonePaths(): List<String> = phone.files.keys.sorted()
    /** The cloud with the connection gone after [count] uploads. */
    fun offlineAfterUploads(count: Int): CloudSyncRemote {
        var left = count
        return object : CloudSyncRemote by remote {
            override fun write(path: String, bytes: ByteArray, baseRevision: Int): CloudSyncObject {
                check(left-- > 0) { "Offline" }
                return remote.write(path, bytes, baseRevision)
            }
        }
    }
    /** The person's answer for what a sync reported as missing, passed on like the app does: back on this phone, or deleted in the cloud too. */
    fun answer(missing: List<CloudSyncMissing>, restore: Boolean, cloud: CloudSyncRemote = remote, asked: List<CloudSyncMissing> = emptyList()) =
        sync(missing.associate { it.path to CloudSyncDecision(if (restore) CloudSyncChoice.CLOUD else CloudSyncChoice.PHONE, it.revision, onPhone = false) }, cloud = cloud, asked = asked)
    fun put(side: CheckLocal, path: String, text: String = "Text of $path") { side.files[path] = text.toByteArray() }
    fun remove(paths: List<String>) = paths.forEach { phone.files.remove(it) }
    fun move(from: String, to: String) { phone.files[to] = phone.files.remove(from)!! }
    fun text(side: CheckLocal, path: String): String? = side.files[path]?.let { String(it) }
    fun cloud(path: String): CloudSyncObject = remote.files.getValue(path)
    /** The paths the cloud has as a file now. */
    fun cloudPaths(): List<String> = remote.files.values.filter { !it.deleted }.map { it.path }.sorted()
    /** The cloud with the connection gone after [count] downloads. */
    fun offlineAfterDownloads(count: Int): CloudSyncRemote {
        var left = count
        return object : CloudSyncRemote by remote {
            override fun list(): List<CloudSyncEntry> = remote.list().map { entry -> CloudSyncEntry(entry.path, entry.revision, entry.deleted, entry.hash, entry.bad, entry.byHand) { check(left-- > 0) { "Offline" }; entry.bytes() } }
        }
    }
    /** The cloud with the connection gone after [count] deletions. */
    fun offlineAfter(count: Int): CloudSyncRemote {
        var left = count
        return object : CloudSyncRemote by remote {
            override fun delete(path: String, baseRevision: Int): CloudSyncObject {
                check(left-- > 0) { "Offline" }
                return remote.delete(path, baseRevision)
            }
        }
    }
}

/**
 * The brake on many deletions (design A10): a sync that would delete many notes in the cloud whose content is nowhere
 * on this phone any more deletes none of them and names them. The same cases as cloud/shared/sync.test.mjs; an answer
 * goes as a choice, the way the app passes it on.
 */
private fun checkBrake() {
    fun numbered(count: Int, folder: String = "notes") = (0 until count).map { "$folder/Note ${it.toString().padStart(3, '0')}.md" }
    fun photos(count: Int) = (0 until count).map { "attachments/photo-${it.toString().padStart(3, '0')}.jpg" }
    fun asked(paths: List<String>, revision: Int = 1) = paths.map { CloudSyncMissing(it, revision) }
    // A report with nothing but these numbers, and exactly these files waiting: in the cloud, and ([leaving]) on this phone.
    fun CloudSyncReport.isJust(expected: CloudSyncReport = CloudSyncReport(), waiting: List<CloudSyncMissing> = emptyList(), leaving: List<CloudSyncMissing> = emptyList()) =
        this == expected && missing == waiting && removed == leaving

    // 1. The limit, the table of the design: notes this device had, notes that would go, asks first.
    for ((known, lost, asks) in listOf(Triple(20, 15, true), Triple(300, 9, false), Triple(300, 10, true), Triple(8, 4, false), Triple(8, 5, true), Triple(3, 3, true), Triple(3, 2, false), Triple(1, 1, false),
        Triple(2, 2, true), Triple(2, 1, false), Triple(9, 4, false), Triple(10, 5, true), Triple(11, 5, false), Triple(300, 0, false), Triple(0, 0, false))) {
        check(CloudSyncEngine.asksFirst(lost, known, 0, 0) == asks) { "$lost of $known notes" }
    }
    // The notes folder itself is gone: one lost note is enough. Nothing lost is nothing to ask.
    check(CloudSyncEngine.asksFirst(1, 300, 0, 0, true) && !CloudSyncEngine.asksFirst(0, 300, 0, 0, true) && !CloudSyncEngine.asksFirst(0, 300, 9, 9, true))
    // Attachments: 10 or more and at least half of them, so a note deleted forever with its photos does not ask.
    for ((known, lost, asks) in listOf(Triple(20, 10, true), Triple(21, 10, false), Triple(9, 9, false), Triple(300, 40, false), Triple(10, 10, true), Triple(12, 11, true))) {
        check(CloudSyncEngine.asksFirst(0, 50, lost, known) == asks) { "$lost of $known attachments" }
    }

    // 2. A sync that would delete many notes in the cloud deletes none of them and names them.
    for ((known, lost, asks) in listOf(Triple(20, 15, true), Triple(300, 9, false), Triple(300, 10, true), Triple(8, 4, false), Triple(8, 5, true), Triple(3, 3, true), Triple(3, 2, false), Triple(1, 1, false))) {
        val paths = numbered(known)
        BrakeBench(paths).run {
            remove(paths.take(lost))
            val report = sync()
            if (asks) check(report.isJust(waiting = asked(paths.take(lost))) && cloudPaths() == paths) { "$lost of $known: nothing is deleted in the cloud" }
            else check(report.isJust(CloudSyncReport(deleted = lost)) && cloudPaths() == paths.drop(lost)) { "$lost of $known" }
        }
    }
    // What was deleted before is no note of this device any more: 4 of 8 go, and then the 4 that are left are all of them.
    BrakeBench(numbered(8)).run {
        remove(numbered(8).take(4))
        check(sync().isJust(CloudSyncReport(deleted = 4)))
        remove(numbered(8).drop(4))
        check(sync().isJust(waiting = asked(numbered(8).drop(4))) && cloudPaths() == numbered(8).drop(4))
    }
    // The trash is not counted either: 3 notes next to a trash with 5, and all 3 are gone.
    BrakeBench(numbered(3) + numbered(5, "notes/Trash")).run {
        remove(numbered(3))
        check(sync().isJust(waiting = asked(numbered(3))))
    }

    // 3. A phone that looks in a new, empty notes folder deletes nothing in the cloud.
    val twenty = numbered(20)
    val gone = twenty.take(15)
    val everything = photos(3) + "notes/Archive/Old.md" + twenty + "notes/Trash/Gone.md"
    BrakeBench(everything).run {
        check(syncOther().downloaded == everything.size)
        // The row of the table: 15 of the 20 notes are not in the folder the phone looks in now.
        remove(gone)
        check(sync().isJust(waiting = asked(gone)))
        // The folder is empty altogether: everything waits, also the photos and what was in the trash.
        phone.files.clear()
        check(sync().isJust(waiting = asked(everything)) && cloudPaths() == everything)
        // Waiting costs nothing: a later sync says the same, nothing was saved about it, and the other device keeps everything.
        check(sync().isJust(waiting = asked(everything)) && phoneBase.values.all { it.revision == 1 && !it.deleted })
        check(syncOther().isJust() && other.files.size == everything.size)
    }

    // 4. With the notes folder itself gone one missing note is enough to ask.
    BrakeBench(numbered(1)).run {
        phone.files.clear()
        check(sync(folderMissing = true).isJust(waiting = asked(numbered(1))) && cloudPaths() == numbered(1))
        // Without that it is one note deleted here, as before.
        check(sync().isJust(CloudSyncReport(deleted = 1)))
    }
    BrakeBench(numbered(300)).run {
        remove(listOf(numbered(300)[7]))
        check(sync(folderMissing = true).isJust(waiting = asked(listOf(numbered(300)[7]))))
    }

    // 5. "Put them back" downloads the missing notes again; "delete them in the cloud too" deletes exactly those.
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        // A copy left over from another note's conflict: an answer about these notes is not about that one. The sync
        // itself clears it, as the extra copy of a note in no conflict that it is (#175), and counts it as that.
        phone.copies["${twenty[19]}:7"] = "another note's copy".toByteArray()
        check(answer(missing, restore = true).let { it.isJust(CloudSyncReport(downloaded = 15)) && it.copies == CloudSettled(trashed = 1) })
        check(phone.files.keys.sorted() == twenty && text(phone, gone[3]) == "Text of ${gone[3]}")
        check(remote.files.values.all { it.revision == 1 && !it.deleted }) { "Nothing changed in the cloud" }
        check(phone.copies.isEmpty() && phone.trash.map { String(it) } == listOf("another note's copy") && sync().isJust())
    }
    BrakeBench(twenty).run {
        syncOther()
        remove(gone)
        val missing = sync().missing
        check(missing == asked(gone))
        phone.copies["${twenty[19]}:7"] = "another note's copy".toByteArray()
        check(answer(missing, restore = false).let { it.isJust(CloudSyncReport(deleted = 15)) && it.copies == CloudSettled(trashed = 1) } && cloudPaths() == twenty.drop(15))
        check(phone.copies.isEmpty() && phone.trash.map { String(it) } == listOf("another note's copy") && sync().isJust())
        // The other device still has them: there the same brake asks the other way, and "remove them here too" follows.
        val removed = syncOther().removed
        check(removed == asked(gone, 2) && other.files.keys.sorted() == twenty)
        check(syncOther(removed, answers(removed, restore = false)).isJust(CloudSyncReport(deleted = 15)) && other.files.keys.sorted() == twenty.drop(15))
    }

    // 6. An answer counts for the cloud version it was about, while the note is still gone, and once.
    for (restore in listOf(false, true)) BrakeBench(twenty).run {
        syncOther()
        remove(gone)
        val missing = sync().missing
        // Meanwhile the other device changes one of them, and one is back on the phone with a change.
        put(other, gone[0], "Changed on the desktop")
        syncOther()
        put(phone, gone[1], "Back, and changed")
        val report = answer(missing, restore)
        // The other 13 follow the answer. The changed one is deleted here and changed there, a conflict as before; the one that is back goes up.
        val expected = if (restore) CloudSyncReport(uploaded = 1, downloaded = 13, conflicts = 1, conflictPaths = mutableListOf(gone[0]))
            else CloudSyncReport(uploaded = 1, deleted = 13, conflicts = 1, conflictPaths = mutableListOf(gone[0]))
        check(report.isJust(expected)) { restore }
        check(cloud(gone[0]).let { !it.deleted && String(it.bytes) == "Changed on the desktop" } && String(cloud(gone[1]).bytes) == "Back, and changed") { restore }
        check(gone[0] !in phone.files && phone.copies["${gone[0]}:2"]?.let { String(it) } == "Changed on the desktop" && phone.trash.isEmpty()) { restore }
        check(cloudPaths() == if (restore) twenty else listOf(gone[0], gone[1]) + twenty.drop(15)) { restore }
    }
    BrakeBench(twenty).run {
        remove(gone)
        // An answer for another cloud version, or for a note that is here, changes nothing.
        val stale = gone.associateWith { CloudSyncDecision(CloudSyncChoice.PHONE, 2, onPhone = false) } + (twenty[19] to CloudSyncDecision(CloudSyncChoice.PHONE, 1, onPhone = false))
        check(sync(stale).isJust(waiting = asked(gone)) && cloudPaths() == twenty && twenty[19] in phone.files)
        // The connection drops after 3 of the 15 deletions: the next sync asks again for the 12 that are left.
        val missing = sync().missing
        check(runCatching { answer(missing, restore = false, cloud = offlineAfter(3)) }.isFailure)
        check(sync().isJust(waiting = asked(gone.drop(3))) && cloudPaths() == twenty.drop(3))
    }
    // What a sync has already deleted is no note of this device any more: the notes that are left are all there are.
    // The answer "delete 15" comes when the other 5 are gone as well: the 15 go, and the 5 are all that is left, so they wait.
    val rest = twenty.drop(15)
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        remove(rest)
        check(answer(missing, restore = false).isJust(CloudSyncReport(deleted = 15), asked(rest)) && cloudPaths() == rest)
    }
    // With "put them back" the phone has 20 notes again, and 5 of 20 gone is an ordinary deletion.
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        remove(rest)
        check(answer(missing, restore = true).isJust(CloudSyncReport(downloaded = 15, deleted = 5)) && cloudPaths() == gone)
    }
    // Another device deleted 15, and here the 5 that are left are gone. The 15 wait on this phone (the brake the other
    // way), and next to them the 5 are all that is left, so they wait in the cloud.
    BrakeBench(twenty).run {
        syncOther()
        gone.forEach { other.files.remove(it) }
        gone.forEach { remote.delete(it, 1) }
        syncOther()
        check(cloudPaths() == rest)
        remove(rest)
        val both = sync()
        check(both.isJust(waiting = asked(rest), leaving = asked(gone, 2)) && cloudPaths() == rest && phonePaths() == gone)
        // "Remove them here too" for the 15: they go from this phone, and the 5 still wait.
        check(sync(asked = both.missing, askedRemoved = both.removed, answers = answers(both.removed, restore = false)).isJust(CloudSyncReport(deleted = 15), asked(rest)))
        check(cloudPaths() == rest && phone.files.isEmpty())
    }

    // 7. Moving notes to the trash, the archive or another folder, and emptying the trash, never asks.
    // 12 notes to the trash and 12 to the archive in one sync.
    BrakeBench(numbered(30)).run {
        numbered(30).take(12).forEachIndexed { n, path -> move(path, "notes/Trash/Thrown $n.md") }
        numbered(30).subList(12, 24).forEachIndexed { n, path -> move(path, "notes/Archive/Kept $n.md") }
        check(sync().isJust(CloudSyncReport(uploaded = 24, deleted = 24)) && cloudPaths().size == 30 && sync().isJust())
    }
    // What moved does not count towards the limit: 12 notes to the trash and 4 others gone is 4 lost, not 16.
    BrakeBench(numbered(30)).run {
        numbered(30).take(12).forEachIndexed { n, path -> move(path, "notes/Trash/Thrown $n.md") }
        remove(numbered(30).subList(12, 16))
        check(sync().isJust(CloudSyncReport(uploaded = 12, deleted = 16)) && cloudPaths().size == 26)
    }
    // 30 notes to another folder inside the notes folder.
    BrakeBench(numbered(40)).run {
        for (path in numbered(40).take(30)) move(path, path.replace("notes/", "notes/Projects/"))
        check(sync().isJust(CloudSyncReport(uploaded = 30, deleted = 30)) && cloudPaths() == (numbered(40).drop(30) + numbered(30, "notes/Projects")).sorted())
    }
    // A trash with 30 notes emptied, next to 4 notes: what was in the trash was thrown away before.
    BrakeBench(numbered(4) + numbered(30, "notes/Trash")).run {
        remove(numbered(30, "notes/Trash"))
        check(sync().isJust(CloudSyncReport(deleted = 30)) && cloudPaths() == numbered(4))
    }
    // The move was cut off after the new places went up: the next sync still sees a move, not a loss.
    BrakeBench(twenty).run {
        for (path in twenty.take(12)) move(path, path.replace("notes/", "notes/Trash/"))
        check(runCatching { sync(cloud = offlineAfter(0)) }.isFailure)
        check(sync().isJust(CloudSyncReport(deleted = 12)))
    }

    // 8. While many notes wait, the rest of the sync goes on: new and changed notes, moves, and what the cloud brings.
    BrakeBench(twenty).run {
        syncOther()
        put(other, "notes/From the desktop.md", "New on the desktop")
        put(other, twenty[19], "Changed on the desktop")
        other.files.remove(twenty[17])
        syncOther()
        remove(twenty.take(12))
        move(twenty[12], "notes/Archive/Moved.md")
        put(phone, "notes/New on the phone.md", "New on the phone")
        put(phone, twenty[18], "Changed on the phone")
        // Up: the moved note's new place, the new note and the changed one. Down: the desktop's new and changed note.
        // Deleted: the moved note's old place in the cloud, and here the note the desktop deleted.
        check(sync().isJust(CloudSyncReport(uploaded = 3, downloaded = 2, deleted = 2), asked(twenty.take(12))))
        check(text(phone, twenty[19]) == "Changed on the desktop" && twenty[17] !in phone.files && String(cloud(twenty[18]).bytes) == "Changed on the phone")
        check(cloud(twenty[12]).deleted && !cloud("notes/Archive/Moved.md").deleted && twenty.take(12).none { cloud(it).deleted })
        // The files are back, like a memory card put in again: the question is gone by itself.
        for (path in twenty.take(12)) put(phone, path)
        check(sync().isJust())
    }

    // 9. Attachments wait along with many missing notes, and on their own only from 10 that are at least half of them.
    // A note deleted forever takes its 9 photos along, most of the photos there are: no question.
    BrakeBench(photos(12) + numbered(3) + "notes/Trash/Trip.md").run {
        remove(photos(9) + "notes/Trash/Trip.md")
        check(sync().isJust(CloudSyncReport(deleted = 10)) && cloudPaths() == photos(12).drop(9) + numbered(3))
    }
    // 10 of 21 photos is under half: no question. 10 of 20 is asked.
    BrakeBench(photos(21) + numbered(3)).run {
        remove(photos(10))
        check(sync().isJust(CloudSyncReport(deleted = 10)))
    }
    BrakeBench(photos(20) + numbered(3)).run {
        remove(photos(10))
        check(sync().isJust(waiting = asked(photos(10))) && cloudPaths() == photos(20) + numbered(3))
    }
    // 20 photos renamed: their content is still here, so that is no loss.
    BrakeBench(photos(20) + numbered(3)).run {
        for (path in photos(20)) move(path, path.replace("photo-", "picture-"))
        check(sync().isJust(CloudSyncReport(uploaded = 20, deleted = 20)))
    }
    // 2 of 8 photos and a note from the trash would go without a question, but 10 notes are missing too: they wait along.
    BrakeBench(photos(8) + twenty + "notes/Trash/Old.md").run {
        val away = photos(2) + twenty.take(10) + "notes/Trash/Old.md"
        remove(away)
        check(sync().isJust(waiting = asked(away)) && cloudPaths() == photos(8) + twenty + "notes/Trash/Old.md")
        // With 9 notes missing nothing waits.
        put(phone, twenty[9])
        check(sync().isJust(CloudSyncReport(deleted = 12)))
    }

    // 10. A group counts on its own: its folder syncs with the group's own cloud and its trash is outside that folder, so a
    // note thrown away is gone from it. 12 of its 15 notes thrown away at once is asked, and "delete" removes them for everyone.
    BrakeBench(numbered(15)).run {
        syncOther()
        remove(numbered(15).take(12))
        val report = sync()
        check(report.isJust(waiting = asked(numbered(15).take(12))) && syncOther().isJust())
        check(answer(report.missing, restore = false).isJust(CloudSyncReport(deleted = 12)))
        // The other member still has them: there the brake asks the other way, and "remove them here too" follows.
        val removed = syncOther().removed
        check(removed == asked(numbered(15).take(12), 2) && other.files.size == 15)
        check(syncOther(removed, answers(removed, restore = false)).isJust(CloudSyncReport(deleted = 12)) && other.files.keys.sorted() == numbered(15).drop(12))
    }

    // 11. What an open question asked about waits for its answer, whatever is left of it.
    // 40 photos are gone at once, next to 3 notes. "Put them back" is cut off after 25: the 15 that are left are under the
    // limit for attachments by themselves. Without the open question they are deleted in the cloud after all.
    for (open in listOf(true, false)) BrakeBench(photos(40) + numbered(3)).run {
        remove(photos(40))
        val missing = sync().missing
        check(missing == asked(photos(40)))
        check(runCatching { answer(missing, restore = true, cloud = offlineAfterDownloads(25), asked = missing) }.exceptionOrNull()?.message == "Offline")
        check(phone.files.size == 28 && cloudPaths() == photos(40) + numbered(3)) { "25 are back, nothing is deleted" }
        val left = photos(40).drop(25)
        if (open) {
            check(sync(asked = missing).isJust(waiting = asked(left)) && cloudPaths() == photos(40) + numbered(3))
            // The answer once more finishes it, and then nothing is open.
            check(answer(asked(left), restore = true, asked = asked(left)).isJust(CloudSyncReport(downloaded = 15)) && sync().isJust())
        } else check(sync().isJust(CloudSyncReport(deleted = 15)) && cloudPaths() == photos(40).take(25) + numbered(3))
    }
    // The same with what was in the trash: everything is gone, the 20 notes come back and the 6 from the trash are left.
    for (open in listOf(true, false)) BrakeBench(twenty + numbered(6, "notes/Trash")).run {
        phone.files.clear()
        val missing = sync().missing
        check(missing == asked(twenty + numbered(6, "notes/Trash")))
        check(runCatching { answer(missing, restore = true, cloud = offlineAfterDownloads(20), asked = missing) }.exceptionOrNull()?.message == "Offline")
        check(phone.files.keys.sorted() == twenty)
        if (open) check(sync(asked = missing).isJust(waiting = asked(numbered(6, "notes/Trash"))) && cloudPaths() == twenty + numbered(6, "notes/Trash"))
        else check(sync().isJust(CloudSyncReport(deleted = 6)) && cloudPaths() == twenty)
    }
    // 5 of 8 notes waited and 3 came back by themselves: the 2 that are left still wait, also after many syncs.
    BrakeBench(numbered(8)).run {
        remove(numbered(8).take(5))
        val missing = sync().missing
        for (path in numbered(8).take(3)) put(phone, path)
        val second = sync(asked = missing)
        check(second.isJust(waiting = asked(numbered(8).subList(3, 5))) && sync(asked = second.missing).isJust(waiting = second.missing) && cloudPaths() == numbered(8))
        // All of them back: the question is gone by itself, and one note deleted after that is an ordinary deletion again.
        for (path in numbered(8).subList(3, 5)) put(phone, path)
        check(sync(asked = second.missing).isJust())
        remove(listOf(numbered(8)[7]))
        check(sync().isJust(CloudSyncReport(deleted = 1)))
    }
    // The question is about a cloud version. A file that waits under another version than the question named is a new loss.
    BrakeBench(twenty + numbered(3, "notes/Trash")).run {
        remove(numbered(3, "notes/Trash"))
        check(sync(asked = asked(numbered(3, "notes/Trash"))).isJust(waiting = asked(numbered(3, "notes/Trash"))))
        check(sync(asked = asked(numbered(3, "notes/Trash"), revision = 2)).isJust(CloudSyncReport(deleted = 3)) && cloudPaths() == twenty)
        // And a note like that is counted as the new loss it is: with a question open, one is enough.
        remove(twenty.take(1))
        check(sync(asked = asked(twenty.take(1), revision = 2)).isJust(waiting = asked(twenty.take(1))) && cloudPaths() == twenty)
    }
    // A file the question is about whose content is here again under another name was moved: its old place goes as always.
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        put(phone, "notes/Archive/Back.md", "Text of ${gone[0]}")
        check(sync(asked = missing).isJust(CloudSyncReport(uploaded = 1, deleted = 1), asked(gone.drop(1))))
        check(cloud(gone[0]).deleted && !cloud("notes/Archive/Back.md").deleted)
    }

    // 12. While a question is open one more lost note is enough, an attachment always joins it, and the trash goes on.
    val mixed = photos(8) + twenty + numbered(5, "notes/Trash")
    fun waiting(paths: List<String> = mixed, then: BrakeBench.(List<CloudSyncMissing>) -> Unit) = BrakeBench(paths).run {
        remove(gone)
        val missing = sync().missing
        check(missing == asked(gone))
        then(missing)
    }
    // The trash is emptied, and a note deleted forever takes its 2 photos along. The notes from the trash were thrown
    // away before, so they go on. The photos join the question: the app drops a photo that no note on this device uses,
    // and a note that is missing may be the one that does.
    waiting { missing ->
        remove(numbered(5, "notes/Trash") + photos(2))
        val second = sync(asked = missing)
        check(second.isJust(CloudSyncReport(deleted = 5), asked(photos(2) + gone)) && cloudPaths() == photos(8) + twenty)
        // They wait on, and "put them back" brings the photos back with the notes.
        check(sync(asked = second.missing).isJust(waiting = second.missing))
        check(answer(second.missing, restore = true, asked = second.missing).isJust(CloudSyncReport(downloaded = 17)) && phone.files.keys.sorted() == photos(8) + twenty)
    }
    // One more note is gone: it joins the question, and what would go with it in that sync waits along.
    waiting { missing ->
        remove(listOf(photos(1)[0], twenty[19], "notes/Trash/Note 000.md"))
        check(sync(asked = missing).isJust(waiting = asked(listOf(photos(1)[0]) + gone + twenty[19] + "notes/Trash/Note 000.md")) && cloudPaths() == mixed)
    }
    // An attachment gone meanwhile always joins the question, also a single one.
    waiting { missing ->
        remove(photos(1))
        check(sync(asked = missing).isJust(waiting = asked(photos(1) + gone)) && cloudPaths() == mixed)
    }
    // 30 of 40 photos are gone, and then the last 10: counted by themselves those are under the limit for attachments.
    BrakeBench(photos(40) + numbered(3)).run {
        remove(photos(30))
        val missing = sync().missing
        check(missing == asked(photos(30)))
        remove(photos(40).drop(30))
        check(sync(asked = missing).isJust(waiting = asked(photos(40))) && cloudPaths() == photos(40) + numbered(3))
    }
    // At the limit for attachments the brake asks by itself, as it does without a question, and then an emptied trash
    // waits too: with 10 of 20 photos the trash waits, with 9 of 20 it goes on.
    for (count in listOf(10, 9)) waiting(photos(20) + twenty + numbered(5, "notes/Trash")) { missing ->
        remove(photos(count) + numbered(5, "notes/Trash"))
        val second = sync(asked = missing)
        if (count == 10) check(second.isJust(waiting = asked(photos(10) + gone + numbered(5, "notes/Trash"))) && cloudPaths() == photos(20) + twenty + numbered(5, "notes/Trash"))
        else check(second.isJust(CloudSyncReport(deleted = 5), asked(photos(9) + gone)) && cloudPaths() == photos(20) + twenty)
    }
    // Three more notes went missing after the window opened, and the answer is "delete": those three were never shown.
    // Without the open question they are 3 of the 5 notes that are left, under the limit, and go too.
    for (open in listOf(true, false)) waiting { missing ->
        val later = twenty.subList(15, 18)
        remove(later)
        val report = answer(missing, restore = false, asked = if (open) missing else emptyList())
        val notes = cloudPaths().filter { it.startsWith("notes/Note") }
        if (open) check(report.isJust(CloudSyncReport(deleted = 15), asked(later)) && notes == twenty.drop(15))
        else check(report.isJust(CloudSyncReport(deleted = 18)) && notes == twenty.drop(18))
    }
    // "Put them back" while 2 photos went missing after the window opened: the notes come back, and the photos, never
    // shown, wait for an answer of their own.
    waiting { missing ->
        remove(photos(2))
        check(answer(missing, restore = true, asked = missing).isJust(CloudSyncReport(downloaded = 15), asked(photos(2))) && cloudPaths() == mixed)
        // That answer is "delete": then they go.
        check(answer(asked(photos(2)), restore = false, asked = asked(photos(2))).isJust(CloudSyncReport(deleted = 2)) && cloudPaths() == mixed - photos(2).toSet())
    }

    // 13. 600 random scenarios follow the rule in the words of the design: the same ones as cloud/shared/sync.test.mjs,
    // from a generator that stays exact in a Long and in a JavaScript number.
    var seed = 20261129L
    fun next(below: Int): Int { seed = seed * 48271 % 2147483647; return (seed % below).toInt() }
    // A second generator for what happens while a question is open, so the first one draws what it always drew.
    var later = 20261130L
    fun again(below: Int): Int { later = later * 48271 % 2147483647; return (later % below).toInt() }
    var openRounds = 0
    var joinedRounds = 0
    var waitingTotal = 0
    fun movedName(path: String) = path.substringBeforeLast('/') + "/moved-" + path.substringAfterLast('/')
    var askedRounds = 0
    var vanishedTotal = 0
    for (round in 0 until 600) {
        val notes = 1 + next(24)
        val trash = next(6)
        val pictures = next(26)
        val all = ((0 until pictures).map { "attachments/P$it.jpg" } + (0 until notes).map { "notes/${if (it % 3 == 0) "Archive/" else ""}N$it.md" } + (0 until trash).map { "notes/Trash/T$it.md" }).sorted()
        BrakeBench(all).run {
            // Each file stays, vanishes, or moves: then its content is still on the phone under another name.
            val vanished = mutableListOf<String>()
            val moved = mutableListOf<String>()
            for (path in all) {
                val what = next(10)
                if (what < round % 5) { phone.files.remove(path); vanished += path }
                else if (what == 5) { move(path, movedName(path)); moved += path }
            }
            val folderMissing = next(8) == 0
            // The rule: what vanished is lost, what moved is not, and the trash is counted nowhere.
            val lostNotes = vanished.count { it.startsWith("notes/") && !it.startsWith("notes/Trash/") }
            val lostPictures = vanished.count { it.startsWith("attachments/") }
            val asks = lostNotes >= 10 || (lostNotes >= 5 && lostNotes * 2 >= notes) || (notes >= 2 && lostNotes == notes) || (folderMissing && lostNotes >= 1) || (lostPictures >= 10 && lostPictures * 2 >= pictures)
            val report = sync(folderMissing = folderMissing)
            check(report.isJust(CloudSyncReport(uploaded = moved.size, deleted = moved.size + if (asks) 0 else vanished.size), if (asks) asked(vanished) else emptyList())) { "round $round" }
            check(cloudPaths() == (all.filter { it !in moved && (asks || it !in vanished) } + moved.map { movedName(it) }).sorted()) { "round $round" }
            if (asks && round % 2 == 0) {
                val restore = round % 4 == 0
                check(answer(report.missing, restore).isJust(if (restore) CloudSyncReport(downloaded = vanished.size) else CloudSyncReport(deleted = vanished.size))) { "round $round" }
                check(vanished.all { (it in phone.files) == restore && cloud(it).deleted == !restore }) { "round $round" }
            }
            if (asks && round % 2 == 1) {
                // The question stays open: of what waits some comes back by itself, and of the rest some vanishes meanwhile.
                val back = mutableListOf<String>()
                val more = mutableListOf<String>()
                for (path in all) {
                    if (path in moved) continue
                    val what = again(10)
                    if (path in vanished) { if (what < 3) { put(phone, path); back += path } }
                    else if (what < round % 3) { phone.files.remove(path); more += path }
                }
                // The rule: what the question asked about waits. Of what is gone since, an attachment always joins it. One note
                // is enough for all of it to wait, and so is the limit for attachments; if not, the notes from the trash go on.
                val morePictures = more.count { it.startsWith("attachments/") }
                val joins = more.any { it.startsWith("notes/") && !it.startsWith("notes/Trash/") } || (morePictures >= 10 && morePictures * 2 >= pictures)
                fun stays(path: String) = joins || path.startsWith("attachments/")
                val waits = all.filter { (it in vanished && it !in back) || (it in more && stays(it)) }
                val second = sync(asked = report.missing)
                check(second.isJust(CloudSyncReport(deleted = more.count { !stays(it) }), asked(waits))) { "round $round, the question open" }
                check(cloudPaths() == (all.filter { it !in moved && (it !in more || stays(it)) } + moved.map { movedName(it) }).sorted()) { "round $round, the question open" }
                // The answer for everything that waits now ends it.
                val restore = round % 4 == 1
                check(answer(second.missing, restore, asked = second.missing).isJust(if (restore) CloudSyncReport(downloaded = waits.size) else CloudSyncReport(deleted = waits.size))) { "round $round, the answer" }
                check(sync().isJust()) { "round $round, after the answer" }
                openRounds++
                if (joins) joinedRounds++
                waitingTotal += waits.size
            }
            if (asks) askedRounds++
            vanishedTotal += vanished.size
        }
    }
    // The JavaScript test counts the same numbers: both engines saw the same scenarios and decided the same.
    check(askedRounds == 85 && vanishedTotal == 3247) { "$askedRounds asked, $vanishedTotal vanished" }
    check(openRounds == 44 && joinedRounds == 22 && waitingTotal == 358) { "$openRounds open, $joinedRounds joined, $waitingTotal waiting" }
    println("Native brake checks passed: the limit of 10, half or all, many missing notes stay in the cloud and are named, a new empty folder, a folder that is gone, both answers, an answer only for what was asked, moves and an emptied trash never ask, the rest of the sync goes on, attachments, a group, an open question keeps what it asked about (attachments and the trash too) and takes one more lost note and every lost attachment while an emptied trash goes on, 600 random scenarios the same as in JavaScript")
}

/**
 * The same brake the other way (design A10, phase R4): another device deleted many files in the cloud, and this phone
 * still has them. A sync removes none of them here and names them. The same cases as cloud/shared/sync.test.mjs;
 * [BrakeBench.drop] is that other device: an app from before the brake, or the web app.
 */
private fun checkBrakeThere() {
    fun numbered(count: Int, folder: String = "notes") = (0 until count).map { "$folder/Note ${it.toString().padStart(3, '0')}.md" }
    fun photos(count: Int) = (0 until count).map { "attachments/photo-${it.toString().padStart(3, '0')}.jpg" }
    fun asked(paths: List<String>, revision: Int = 2) = paths.map { CloudSyncMissing(it, revision) }
    fun CloudSyncReport.isJust(expected: CloudSyncReport = CloudSyncReport(), leaving: List<CloudSyncMissing> = emptyList(), waiting: List<CloudSyncMissing> = emptyList()) =
        this == expected && missing == waiting && removed == leaving
    val twenty = numbered(20)
    val there = twenty.take(15)

    // 1. A sync that would remove many notes here that were deleted in the cloud removes none of them and names them.
    for ((known, lost, asks) in listOf(Triple(20, 15, true), Triple(300, 9, false), Triple(300, 10, true), Triple(8, 4, false), Triple(8, 5, true), Triple(3, 3, true), Triple(3, 2, false), Triple(1, 1, false))) {
        val paths = numbered(known)
        BrakeBench(paths).run {
            drop(paths.take(lost))
            val report = sync()
            if (asks) {
                check(report.isJust(leaving = asked(paths.take(lost))) && phonePaths() == paths) { "$lost of $known: nothing is removed here" }
                // Waiting costs nothing: a later sync says the same, and nothing was saved about them.
                check(sync().isJust(leaving = asked(paths.take(lost))) && paths.take(lost).all { phoneBase.getValue(it).let { base -> base.revision == 1 && !base.deleted } }) { "$lost of $known" }
            } else check(report.isJust(CloudSyncReport(deleted = lost)) && phonePaths() == paths.drop(lost)) { "$lost of $known" }
        }
    }
    // What went before is no note of this device any more: 4 of 8 go, and then the 4 that are left are all of them.
    BrakeBench(numbered(8)).run {
        drop(numbered(8).take(4))
        check(sync().isJust(CloudSyncReport(deleted = 4)))
        drop(numbered(8).drop(4))
        check(sync().isJust(leaving = asked(numbered(8).drop(4))) && phonePaths() == numbered(8).drop(4))
    }
    // The trash is not counted: 3 notes next to a trash with 5, and all 3 were deleted there.
    BrakeBench(numbered(3) + numbered(5, "notes/Trash")).run {
        drop(numbered(3))
        check(sync().isJust(leaving = asked(numbered(3))))
    }
    // A trash that was emptied there goes here too, whatever its size.
    BrakeBench(numbered(40) + numbered(30, "notes/Trash")).run {
        drop(numbered(30, "notes/Trash"))
        check(sync().isJust(CloudSyncReport(deleted = 30)) && phonePaths() == numbered(40))
    }

    // 2. Notes another device moved to the trash, the archive or another folder, and a trash it emptied, never ask here.
    BrakeBench(numbered(40)).run {
        check(syncOther().downloaded == 40)
        // 12 to the trash and 12 to the archive on the other device: their content is in the cloud under another name.
        for ((folder, from) in listOf("Trash" to 0, "Archive" to 12)) for (path in numbered(40).subList(from, from + 12)) other.files[path.replace("notes/", "notes/$folder/")] = other.files.remove(path)!!
        check(syncOther().isJust(CloudSyncReport(uploaded = 24, deleted = 24)))
        check(sync().isJust(CloudSyncReport(downloaded = 24, deleted = 24)) && phonePaths() == other.files.keys.sorted())
        // The other device empties its trash: thrown away before, so it goes here too.
        other.files.keys.removeAll { it.startsWith("notes/Trash/") }
        check(syncOther().isJust(CloudSyncReport(deleted = 12)))
        check(sync().isJust(CloudSyncReport(deleted = 12)) && phone.files.size == 28)
    }
    // 30 notes moved in the cloud to another folder by a device that asks nothing: still a move.
    BrakeBench(numbered(30)).run {
        for (path in numbered(30)) moveThere(path, path.replace("notes/", "notes/Projects/"))
        check(sync().isJust(CloudSyncReport(downloaded = 30, deleted = 30)) && phonePaths() == numbered(30, "notes/Projects"))
    }

    // 3. "Put them back in the cloud" uploads the notes again; "remove them here too" removes exactly those.
    BrakeBench(twenty).run {
        syncOther()
        drop(there)
        check(syncOther().isJust(leaving = asked(there)))
        val removed = sync().removed
        check(removed == asked(there))
        check(sync(askedRemoved = removed, answers = answers(removed, restore = true)).isJust(CloudSyncReport(uploaded = 15)) && cloudPaths() == twenty && phonePaths() == twenty)
        check(there.all { cloud(it).revision == 3 && String(cloud(it).bytes) == "Text of $it" } && sync().isJust())
        // The other device had the same question. The notes are back in the cloud as it has them, so its question is gone.
        check(syncOther(askedRemoved = asked(there)).isJust() && other.files.keys.sorted() == twenty)
    }
    BrakeBench(twenty).run {
        drop(there)
        val removed = sync().removed
        check(sync(askedRemoved = removed, answers = answers(removed, restore = false)).isJust(CloudSyncReport(deleted = 15)) && phonePaths() == twenty.drop(15))
        check(there.all { cloud(it).revision == 2 && cloud(it).deleted }) { "Nothing changed in the cloud" }
        check(phone.trash.isEmpty() && phone.copies.isEmpty() && sync().isJust())
    }
    // What a sync has already removed here is no note of this device any more. The answer "remove 15" comes when the
    // other 5 were deleted there as well: the 15 go, and the 5 are all that is left, so they stay and are named.
    BrakeBench(twenty).run {
        drop(there)
        val removed = sync().removed
        drop(twenty.drop(15))
        check(sync(answers = answers(removed, restore = false)).isJust(CloudSyncReport(deleted = 15), asked(twenty.drop(15))) && phonePaths() == twenty.drop(15))
    }
    // With "put them back" the cloud has 20 notes again, and 5 of 20 deleted there is an ordinary deletion.
    BrakeBench(twenty).run {
        drop(there)
        val removed = sync().removed
        drop(twenty.drop(15))
        check(sync(answers = answers(removed, restore = true)).isJust(CloudSyncReport(uploaded = 15, deleted = 5)) && phonePaths() == there && cloudPaths() == there)
    }

    // 4. An answer counts for the deletion it was about, while the note is still here as it was, and once.
    for (restore in listOf(false, true)) BrakeBench(twenty).run {
        drop(there)
        val removed = sync().removed
        // An answer about another version is no answer.
        check(sync(answers = answers(asked(there, 1), restore)).isJust(leaving = removed) && sync(answers = answers(asked(there, 3), restore)).isJust(leaving = removed)) { restore }
        // Meanwhile one note was written again elsewhere, one was changed here, and one was removed here by hand.
        putThere(there[0], "Written again elsewhere")
        put(phone, there[1], "Changed here")
        remove(listOf(there[2]))
        val answered = sync(askedRemoved = removed, answers = answers(removed, restore))
        // The note written again comes in, the one changed here stays next to a copy, as without any answer.
        val expected = if (restore) CloudSyncReport(uploaded = 12, downloaded = 1, conflicts = 1, conflictPaths = mutableListOf(there[1]))
            else CloudSyncReport(downloaded = 1, deleted = 12, conflicts = 1, conflictPaths = mutableListOf(there[1]))
        check(answered.isJust(expected)) { restore }
        check(text(phone, there[0]) == "Written again elsewhere" && text(phone, there[1]) == "Changed here" && cloud(there[1]).let { it.deleted && it.revision == 2 } && there[2] !in phone.files) { restore }
        check(there.drop(3).all { (it in phone.files) == restore && cloud(it).deleted == !restore }) { restore }
        // The answer is said to have been applied to the notes it was for, and to no other.
        check(answered.decidedPaths.sorted() == there.drop(3)) { restore }
        // The same answer once more changes nothing.
        check(sync(askedRemoved = removed, answers = answers(removed, restore)).isJust(CloudSyncReport(conflicts = 1, conflictPaths = mutableListOf(there[1])))) { restore }
        check(there.drop(3).all { (it in phone.files) == restore && cloud(it).deleted == !restore } && phone.trash.isEmpty()) { restore }
    }
    // The same answer, for the same version, is none for a note that is only gone from this phone: it still waits.
    for (restore in listOf(false, true)) BrakeBench(twenty).run {
        remove(there)
        check(sync(answers = answers(asked(there), restore)).isJust(waiting = asked(there, 1)) && cloudPaths() == twenty) { restore }
    }

    // 5. What an open question asked about stays here until its answer, whatever is left of it.
    val mixed = photos(4) + twenty + numbered(3, "notes/Trash")
    val rest = photos(4) + numbered(3, "notes/Trash")
    // "Put them back in the cloud" is cut off after 11 uploads: the 4 notes that are left are under every limit by themselves.
    BrakeBench(mixed).run {
        drop(there)
        val removed = sync().removed
        check(runCatching { sync(cloud = offlineAfterUploads(11), askedRemoved = removed, answers = answers(removed, restore = true)) }.isFailure)
        val left = there.drop(11)
        check(sync(askedRemoved = removed).isJust(leaving = asked(left)) && left.all { it in phone.files })
        // Without the open question they would go from this phone: 4 of 20.
        check(sync().isJust(CloudSyncReport(deleted = 4)) && left.none { it in phone.files })
    }
    // Everything was deleted there. Another device put the notes back; the photos and the notes from the trash are left.
    BrakeBench(mixed).run {
        drop(mixed)
        val removed = sync().removed
        check(removed == asked(mixed))
        for (path in twenty) putThere(path)
        check(sync(askedRemoved = removed).isJust(leaving = asked(rest)) && rest.all { it in phone.files })
        // One note from the trash came back there and was deleted again: that is another deletion than the question
        // named. A note from the trash goes, so this one does; the others still wait for their answer.
        val again = "notes/Trash/Note 002.md"
        val left = rest - again
        putThere(again)
        drop(listOf(again))
        check(sync(askedRemoved = asked(rest)).isJust(CloudSyncReport(deleted = 1), asked(left)) && again !in phone.files && left.all { it in phone.files })
        // "Remove them here too" for what is left removes exactly that.
        check(sync(askedRemoved = asked(left), answers = answers(asked(left), restore = false)).isJust(CloudSyncReport(deleted = 6)) && phonePaths() == twenty)
    }
    // The same rest without the question: 4 photos are under their limit and the trash is counted nowhere, so they go.
    BrakeBench(mixed).run {
        drop(rest)
        check(sync().isJust(CloudSyncReport(deleted = 7)))
    }

    // 6. While a question is open one more deleted note is enough, an attachment always joins it, and the trash goes on.
    val wide = photos(6) + twenty + numbered(4, "notes/Trash")
    val thrown = numbered(4, "notes/Trash").take(2)
    fun open(then: BrakeBench.(List<CloudSyncMissing>) -> Unit) = BrakeBench(wide).run {
        drop(there)
        val removed = sync().removed
        check(removed == asked(there))
        then(removed)
    }
    // 14 of the 15 came back in the cloud; one more note is deleted there. Both wait.
    open { removed ->
        for (path in there.take(14)) putThere(path)
        drop(listOf(twenty[17]))
        check(sync(askedRemoved = removed).isJust(leaving = asked(listOf(there[14], twenty[17]))) && there[14] in phone.files && twenty[17] in phone.files)
        // Without the question open that is 2 of 20 notes, and they go.
        check(sync().isJust(CloudSyncReport(deleted = 2)))
    }
    // A photo deleted there meanwhile joins the question: a note that waits may be the one that shows it.
    open { removed ->
        drop(listOf(photos(6)[0]))
        check(sync(askedRemoved = removed).isJust(leaving = asked(listOf(photos(6)[0]) + there)) && photos(6)[0] in phone.files)
    }
    // All 15 came back in the cloud, and in that same sync a photo is deleted there: the question was still open
    // when the sync began, so the photo waits, also with nothing left of what the question named.
    open { removed ->
        for (path in there) putThere(path)
        drop(listOf(photos(6)[0]))
        check(sync(askedRemoved = removed).isJust(leaving = asked(listOf(photos(6)[0]))) && photos(6)[0] in phone.files)
    }
    // Notes from the trash were thrown away before: they go here too, and the question stays as it was.
    open { removed ->
        drop(thrown)
        check(sync(askedRemoved = removed).isJust(CloudSyncReport(deleted = 2), asked(there)) && thrown.none { it in phone.files })
    }
    // With one more note in the same sync everything deleted there waits, also the notes from the trash.
    open { removed ->
        drop(listOf(twenty[17]) + thrown)
        check(sync(askedRemoved = removed).isJust(leaving = asked(there + twenty[17] + thrown)))
    }

    // 7. Attachments deleted in the cloud wait along with many notes, and on their own only from 10 that are at least half of them.
    BrakeBench(photos(6) + twenty + numbered(2, "notes/Trash")).run {
        val dropped = photos(6).take(3) + there + "notes/Trash/Note 000.md"
        drop(dropped)
        check(sync().isJust(leaving = asked(dropped)) && phonePaths() == (photos(6) + twenty + numbered(2, "notes/Trash")).sorted())
    }
    for ((known, lost, asks) in listOf(Triple(20, 9, false), Triple(20, 10, true), Triple(21, 10, false), Triple(12, 12, true))) BrakeBench(photos(known) + numbered(30)).run {
        drop(photos(known).take(lost))
        check(sync().let { if (asks) it.isJust(leaving = asked(photos(known).take(lost))) else it.isJust(CloudSyncReport(deleted = lost)) }) { "$lost of $known attachments" }
    }
    // One brake: when it asks for the attachments, the two notes deleted there wait too.
    BrakeBench(photos(12) + numbered(30)).run {
        drop(photos(12) + numbered(30).take(2))
        check(sync().isJust(leaving = asked(photos(12) + numbered(30).take(2))))
    }

    // 8. Both ways in one sync: each is measured against the notes the other one leaves.
    // Notes this device had, gone here, deleted in the cloud, asks about the ones gone here, asks about the ones deleted there.
    for ((numbers, asksHere, asksThere) in listOf(Triple(Triple(8, 2, 3), false, false), Triple(Triple(12, 2, 4), false, false), Triple(Triple(6, 3, 3), true, true), Triple(Triple(10, 4, 6), true, true),
        Triple(Triple(9, 4, 5), true, true), Triple(Triple(30, 3, 12), false, true), Triple(Triple(30, 12, 3), true, false))) {
        val (known, here, away) = numbers
        val paths = numbered(known)
        val gone = paths.take(here)
        val dropped = paths.subList(here, here + away)
        BrakeBench(paths).run {
            remove(gone)
            drop(dropped)
            val expected = CloudSyncReport(deleted = (if (asksHere) 0 else here) + if (asksThere) 0 else away)
            check(sync().isJust(expected, if (asksThere) asked(dropped) else emptyList(), if (asksHere) asked(gone, 1) else emptyList())) { "$here gone here and $away deleted there, of $known" }
            check(cloudPaths() == paths.filter { it !in dropped && (asksHere || it !in gone) }) { "$here and $away of $known" }
            check(phonePaths() == paths.filter { it !in gone && (asksThere || it !in dropped) }) { "$here and $away of $known" }
        }
    }

    // 9. A note the open question is about that a full cloud cleared since goes up again as a new file.
    BrakeBench(twenty).run {
        drop(there)
        val removed = sync().removed
        // A full free cloud clears notes that were deleted 30 days ago: nothing of them is left there.
        there.forEach { remote.files.remove(it) }
        // A device that only was away stops there, as before.
        check(runCatching { sync() }.exceptionOrNull()?.message == "A tracked cloud object disappeared. Local files were kept")
        // With the question open the notes are still here, and now only here: they go up, and the question is over.
        check(sync(askedRemoved = removed).isJust(CloudSyncReport(uploaded = 15)))
        check(there.all { cloud(it).revision == 1 && !cloud(it).deleted && it in phone.files } && sync().isJust())
    }

    // 10. An app that runs the sync twice in a row gives the second run the questions the first one left. The app does
    // that after list links: what the first run sent up or brought in must not make the files it left waiting look few
    // enough to go after all.
    // All 3 notes were deleted in the cloud and a new note was made here: the first run asks and sends the new note up.
    BrakeBench(numbered(3)).run {
        drop(numbered(3))
        put(phone, "notes/New.md", "Made here")
        val first = sync()
        check(first.isJust(CloudSyncReport(uploaded = 1), asked(numbered(3))))
        check(sync(askedRemoved = first.removed).isJust(leaving = asked(numbered(3))) && phone.files.size == 4)
        // Without what the first run left, the second one measures them anew: 3 of 4, and they go.
        check(sync().isJust(CloudSyncReport(deleted = 3)))
    }
    // All 3 notes are gone here and the cloud brings a new note: the first run asks and brings the note in.
    BrakeBench(numbered(3)).run {
        remove(numbered(3))
        putThere("notes/New.md", "Made elsewhere")
        val first = sync()
        check(first.isJust(CloudSyncReport(downloaded = 1), waiting = asked(numbered(3), 1)))
        check(sync(asked = first.missing).isJust(waiting = asked(numbered(3), 1)) && cloudPaths() == (numbered(3) + "notes/New.md").sorted())
        check(sync().isJust(CloudSyncReport(deleted = 3)))
    }

    // 11. 600 random scenarios follow the same rule: the same ones as cloud/shared/sync.test.mjs, from a generator that
    // stays exact in a Long and in a JavaScript number.
    var seed = 20261201L
    fun next(below: Int): Int { seed = seed * 48271 % 2147483647; return (seed % below).toInt() }
    var later = 20261202L
    fun again(below: Int): Int { later = later * 48271 % 2147483647; return (later % below).toInt() }
    fun movedName(path: String) = path.substringBeforeLast('/') + "/moved-" + path.substringAfterLast('/')
    var askedRounds = 0
    var droppedTotal = 0
    var openRounds = 0
    var joinedRounds = 0
    var waitingTotal = 0
    for (round in 0 until 600) {
        val notes = 1 + next(24)
        val trash = next(6)
        val pictures = next(26)
        val all = ((0 until pictures).map { "attachments/P$it.jpg" } + (0 until notes).map { "notes/${if (it % 3 == 0) "Archive/" else ""}N$it.md" } + (0 until trash).map { "notes/Trash/T$it.md" }).sorted()
        BrakeBench(all).run {
            // Another device, in the cloud: each file stays, is deleted, or moves: then its content is still in the cloud under another name.
            val dropped = mutableListOf<String>()
            val moved = mutableListOf<String>()
            for (path in all) {
                val what = next(10)
                if (what < round % 5) { drop(listOf(path)); dropped += path }
                else if (what == 5) { moveThere(path, movedName(path)); moved += path }
            }
            // The rule: what was deleted there is lost, what moved is not, and the trash is counted nowhere.
            val lostNotes = dropped.count { it.startsWith("notes/") && !it.startsWith("notes/Trash/") }
            val lostPictures = dropped.count { it.startsWith("attachments/") }
            val asks = lostNotes >= 10 || (lostNotes >= 5 && lostNotes * 2 >= notes) || (notes >= 2 && lostNotes == notes) || (lostPictures >= 10 && lostPictures * 2 >= pictures)
            val report = sync()
            check(report.isJust(CloudSyncReport(downloaded = moved.size, deleted = moved.size + if (asks) 0 else dropped.size), if (asks) asked(dropped) else emptyList())) { "round $round" }
            check(phonePaths() == (all.filter { it !in moved && (asks || it !in dropped) } + moved.map { movedName(it) }).sorted()) { "round $round" }
            if (asks && round % 2 == 0) {
                val restore = round % 4 == 0
                check(sync(askedRemoved = report.removed, answers = answers(report.removed, restore)).isJust(if (restore) CloudSyncReport(uploaded = dropped.size) else CloudSyncReport(deleted = dropped.size))) { "round $round" }
                check(dropped.all { (it in phone.files) == restore && cloud(it).deleted == !restore }) { "round $round" }
            }
            if (asks && round % 2 == 1) {
                // The question stays open: of what waits some comes back in the cloud by itself, and of the rest some is deleted there meanwhile.
                val back = mutableListOf<String>()
                val more = mutableListOf<String>()
                for (path in all) {
                    if (path in moved) continue
                    val what = again(10)
                    if (path in dropped) { if (what < 3) { putThere(path); back += path } }
                    else if (what < round % 3) { drop(listOf(path)); more += path }
                }
                // The rule: what the question asked about stays here. Of what was deleted since, an attachment always joins it.
                // One note is enough for all of it to wait, and so is the limit for attachments; if not, the notes from the trash go.
                val morePictures = more.count { it.startsWith("attachments/") }
                val joins = more.any { it.startsWith("notes/") && !it.startsWith("notes/Trash/") } || (morePictures >= 10 && morePictures * 2 >= pictures)
                fun stays(path: String) = joins || path.startsWith("attachments/")
                val waits = all.filter { (it in dropped && it !in back) || (it in more && stays(it)) }
                val second = sync(askedRemoved = report.removed)
                check(second.isJust(CloudSyncReport(deleted = more.count { !stays(it) }), asked(waits))) { "round $round, the question open" }
                check(phonePaths() == (all.filter { it !in moved && (it !in more || stays(it)) } + moved.map { movedName(it) }).sorted()) { "round $round, the question open" }
                // The answer for everything that waits now ends it.
                val restore = round % 4 == 1
                check(sync(askedRemoved = second.removed, answers = answers(second.removed, restore)).isJust(if (restore) CloudSyncReport(uploaded = waits.size) else CloudSyncReport(deleted = waits.size))) { "round $round, the answer" }
                check(sync().isJust()) { "round $round, after the answer" }
                openRounds++
                if (joins) joinedRounds++
                waitingTotal += waits.size
            }
            if (asks) askedRounds++
            droppedTotal += dropped.size
        }
    }
    // The JavaScript test counts the same numbers: both engines saw the same scenarios and decided the same.
    check(askedRounds == 36 && droppedTotal == 3241) { "$askedRounds asked, $droppedTotal deleted in the cloud" }
    check(openRounds == 18 && joinedRounds == 4 && waitingTotal == 179) { "$openRounds open, $joinedRounds joined, $waitingTotal waiting" }

    // 12. Notes deleted by hand in the web app are removed here as always, however many, and nobody is asked.
    // 15 of 20 thrown away in the web app, then the other 5: they go here, as before the brake.
    BrakeBench(twenty).run {
        drop(there, byHand = true)
        check(sync().isJust(CloudSyncReport(deleted = 15)) && phonePaths() == twenty.drop(15))
        drop(twenty.drop(15), byHand = true)
        check(sync().isJust(CloudSyncReport(deleted = 5)) && phone.files.isEmpty())
    }
    // What went by hand is no note of this device any more. 10 by hand and 5 by an app that asks nothing: the 5 are
    // half of the 10 that are left, so they stay and are named. Without the 10, 5 of 20 is an ordinary deletion.
    BrakeBench(twenty).run {
        drop(twenty.take(10), byHand = true)
        drop(twenty.subList(10, 15))
        check(sync().isJust(CloudSyncReport(deleted = 10), asked(twenty.subList(10, 15))) && phonePaths() == twenty.drop(10))
    }
    BrakeBench(twenty).run {
        drop(twenty.subList(10, 15))
        check(sync().isJust(CloudSyncReport(deleted = 5)))
    }
    // A note changed here meanwhile is kept as always: a copy of the deletion next to it, and no question.
    BrakeBench(twenty).run {
        put(phone, twenty[0], "Changed here")
        drop(there, byHand = true)
        check(sync().isJust(CloudSyncReport(deleted = 14, conflicts = 1, conflictPaths = mutableListOf(twenty[0]))) && text(phone, twenty[0]) == "Changed here")
    }
    // A question is open about 15 notes an app deleted. In the web app the person throws 3 of them away again (they
    // had been put back there), and one more note and a photo: those go, and the 12 stay for the answer. Deleted by an
    // app, the note and the photo would have joined the question.
    BrakeBench(twenty + photos(2)).run {
        drop(there)
        val removed = sync().removed
        check(removed == asked(there))
        twenty.take(3).forEach { putThere(it) }
        drop(twenty.take(3), byHand = true)
        drop(listOf(twenty[15], photos(2)[0]), byHand = true)
        check(sync(askedRemoved = removed).isJust(CloudSyncReport(deleted = 5), asked(twenty.subList(3, 15))))
        check(phonePaths() == (twenty.subList(3, 15) + twenty.drop(16) + photos(2)[1]).sorted())
        drop(listOf(twenty[16], photos(2)[1]))
        check(sync(askedRemoved = asked(twenty.subList(3, 15))).removed.size == 14)
    }
    // The person's answer for a deletion counts first, also for one made by hand.
    BrakeBench(twenty).run {
        drop(there, byHand = true)
        check(sync(answers = answers(asked(there), restore = true)).isJust(CloudSyncReport(uploaded = 15)) && cloudPaths() == twenty)
    }
    // Attachments the same: all 12 photos deleted by hand go.
    BrakeBench(numbered(3) + photos(12)).run {
        drop(photos(12), byHand = true)
        check(sync().isJust(CloudSyncReport(deleted = 12)) && phonePaths() == numbered(3))
    }
    println("Native brake checks the other way passed: notes deleted by hand in the web app go without a question, many notes deleted in the cloud stay on this phone and are named, moves and an emptied trash never ask, both answers, an answer only for the deletion that was asked about, an open question keeps what it asked about and takes one more deleted note and every deleted attachment while the trash goes on, attachments, both ways in one sync, a deletion the cloud cleared, 600 random scenarios the same as in JavaScript")
}

/**
 * Which deletion the web app made by hand (design A10, phase R4): [CloudSyncEngine.remoteFiles] marks a file from what
 * its encrypted manifest says, never from the device the server names. And a file under a path the sync does not take
 * is left out, in your own cloud too. The same cases as cloud/shared/sync.test.mjs.
 */
private fun checkDeleters() {
    // What remoteFiles reads, in memory: the changes feed and the newest version of each file. `byHand` is what the
    // encrypted manifest of a version says: the revision the web app made it as when it threw the file away (0: this
    // one). `purged` is what the server says next to it.
    class Feed {
        val changes = mutableListOf<CloudChange>()
        val files = mutableMapOf<String, CloudManifest>()
        var reads = 0
        var closed = false
        fun change(id: String, deleted: Boolean, byHand: Int? = null, purged: Boolean = false, path: String = "notes/$id.md") {
            val revision = (files[id]?.revision ?: 0) + 1
            files[id] = CloudManifest(id, revision, path, deleted, 0, "h", emptyList(), null, if (byHand == 0) revision else byHand, purged)
            changes += CloudChange(id, revision)
        }
        /** Each file as remoteFiles gives it: revision, deleted, and whether the web app threw it away. */
        fun marks(index: CloudRemoteIndex, skipBad: ((String) -> Boolean)? = null): Map<String, Triple<Int, Boolean, Boolean>> = CloudSyncEngine.remoteFiles(index,
            { after -> CloudChanges(changes.drop(after.toInt()), changes.size.toLong(), false) },
            { id -> reads++; check(!closed) { "Does not open" }; files.getValue(id) }, { error("No file is downloaded") }, skipBad = skipBad,
        ).associate { it.path.removePrefix("notes/").removeSuffix(".md") to Triple(it.revision, it.deleted, it.byHand) }
    }
    fun mark(revision: Int, deleted: Boolean, byHand: Boolean = false) = Triple(revision, deleted, byHand)
    val six = listOf("a", "b", "c", "d", "e", "f")

    // 1. A file the web app threw away is marked from what its manifest says for this version, and from nothing else.
    Feed().run {
        val index = CloudRemoteIndex()
        for (id in six) change(id, false)
        check(marks(index) == six.associateWith { mark(1, false) })
        // a: thrown away in the web app, and its manifest says so for this version.
        change("a", true, byHand = 0)
        // b: deleted without those words. Whatever the server says about the device that did it does not count.
        change("b", true)
        // c: the manifest of an earlier deletion by hand, offered again as a later deletion.
        change("c", true, byHand = 1)
        // d: deleted forever, whatever its manifest says. e and f: deleted by another app.
        change("d", true, byHand = 0, purged = true)
        change("e", true)
        change("f", true)
        check(marks(index) == six.associateWith { mark(2, true, it == "a") })
        check(index.objects.getValue("a").byHand && !index.objects.getValue("b").byHand && index.pending.isEmpty())
        // It is kept with the index: a sync that reads nothing new says the same.
        check(marks(index).getValue("a") == mark(2, true, true))
        // Put back by the server from the deleted version, the note carries the old words along: a file like any other.
        change("a", false, byHand = 2)
        check(marks(index).getValue("a") == mark(3, false) && !index.objects.getValue("a").byHand)
        // Also when the words name this very version: a file that is not deleted was not thrown away.
        change("f", false, byHand = 0)
        check(marks(index).getValue("f") == mark(3, false) && !index.objects.getValue("f").byHand)
        // Deleted then by another app, which keeps the manifest it found: not the web app's deletion.
        change("a", true, byHand = 2)
        check(marks(index).getValue("a") == mark(4, true))
        // The version that is read counts. Deleted by another app, then put back and thrown away in the web app: by hand.
        change("e", false)
        change("e", true, byHand = 0)
        check(marks(index).getValue("e") == mark(4, true, true))
        // Deleted forever on top of it is never marked.
        change("e", true, byHand = 4, purged = true)
        check(marks(index).getValue("e") == mark(5, true) && !index.objects.getValue("e").byHand)
    }

    // 2. A shared space marks nothing: another person writes the manifests there.
    Feed().run {
        val index = CloudRemoteIndex()
        change("a", false)
        marks(index) { false }
        change("a", true, byHand = 0)
        check(marks(index) { false } == mapOf("a" to mark(2, true)) && !index.objects.getValue("a").byHand)
    }

    // 3. A file whose path the sync does not take is left out of your own cloud too, and never stops the sync: a mail
    // turned into a note and an attachment under names like the copies a device keeps for itself, a hidden file, a
    // note that is no Markdown file and a file outside the two folders.
    Feed().run {
        val index = CloudRemoteIndex()
        val refused = mapOf("mail" to "notes/Mail/2026-12-01 Re x.cloud-conflict-y 0123ab.md", "part" to "attachments/mail-0123ab-1 a.cloud-recovery-b.pdf",
            "hidden" to "notes/.hidden.md", "plain" to "notes/list.txt", "outside" to "other/note.md")
        change("good", false)
        for ((id, path) in refused) { check(runCatching { CloudSyncEngine.path(path) }.isFailure); change(id, false, path = path) }
        check(marks(index) == mapOf("good" to mark(1, false)) && index.objects.keys == setOf("good") && index.pending.isEmpty())
        // Nothing waits to be read again: the next sync reads no file.
        val before = reads
        check(marks(index) == mapOf("good" to mark(1, false)) && reads == before)
        // Thrown away or changed later, such a file is still none of this device's.
        change("mail", true, byHand = 0, path = refused.getValue("mail"))
        change("part", false, path = refused.getValue("part"))
        check(marks(index) == mapOf("good" to mark(1, false)) && index.objects.keys == setOf("good") && index.pending.isEmpty() && reads == before + 2)
        // A device that was stuck on one of them (read before, still waiting) gets past it.
        val stuck = CloudRemoteIndex(0, LinkedHashMap(), LinkedHashMap(mapOf("mail" to 1)))
        check(marks(stuck) == mapOf("good" to mark(1, false)) && stuck.pending.isEmpty())
        // Your own cloud still stops at a file that does not open: there the key may be the wrong one.
        closed = true
        check(runCatching { marks(CloudRemoteIndex()) }.exceptionOrNull()?.message == "Does not open")
    }
    println("Native web app deletion checks passed: a file the web app threw away is marked from what its encrypted manifest says for that version and never from the device the server names, one deleted forever or in a shared space never, and a file under a path the sync does not take is left out of your own cloud without stopping the sync")
}

/**
 * The brake on many deletions outside the engine (design A10, part 6.2): which answers the app passes on to a sync
 * ([CloudMissing.answers]), and what it says about the files that wait ([CloudMissing.words]).
 */
private fun checkMissing() {
    fun numbered(count: Int, folder: String = "notes") = (0 until count).map { "$folder/Note ${it.toString().padStart(3, '0')}.md" }
    fun photos(count: Int) = (0 until count).map { "attachments/photo-${it.toString().padStart(3, '0')}.jpg" }
    fun asked(paths: List<String>, revision: Int = 1) = paths.map { CloudSyncMissing(it, revision) }
    fun put(choice: CloudSyncChoice, revision: Int = 1) = CloudSyncDecision(choice, revision, onPhone = false)
    val twenty = numbered(20)
    val gone = twenty.take(15)

    // 1. An answer becomes a choice for a file that is gone here: back from the cloud, or deleted there too.
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        check(CloudMissing.answers(missing, missing, phoneBase, restore = true) == gone.associateWith { put(CloudSyncChoice.CLOUD) })
        check(CloudMissing.answers(missing, missing, phoneBase, restore = false) == gone.associateWith { put(CloudSyncChoice.PHONE) })
        // The sync that carries it does what was answered.
        val report = sync(CloudMissing.answers(missing, missing, phoneBase, restore = true))
        check(report == CloudSyncReport(downloaded = 15) && report.missing.isEmpty() && report.decidedPaths.sorted() == gone && phone.files.keys.sorted() == twenty)
    }
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        val report = sync(CloudMissing.answers(missing, missing, phoneBase, restore = false))
        check(report == CloudSyncReport(deleted = 15) && report.decidedPaths.sorted() == gone && cloudPaths() == twenty.drop(15))
    }

    // 2. The answer is for what the person saw, and only for what the last sync still asked about.
    BrakeBench(twenty).run {
        remove(gone)
        val seen = sync().missing
        // Three more went missing after the window opened: the last sync asked about 18, the answer is for the 15.
        remove(twenty.subList(15, 18))
        val waiting = sync().missing
        check(waiting == asked(twenty.take(18)))
        check(CloudMissing.answers(seen, waiting, phoneBase, restore = false).keys.sorted() == gone)
        // Five came back by themselves: the last sync asked about 10, and only those follow the answer.
        check(CloudMissing.answers(seen, waiting.drop(5).take(10), phoneBase, restore = false).keys.sorted() == gone.drop(5))
        // The last sync asked about another version of a note than the window showed: no answer for that one.
        check(CloudMissing.answers(seen, asked(gone.take(1), revision = 2) + waiting.drop(1), phoneBase, restore = false).keys.sorted() == gone.drop(1))
        // The last sync asked nothing: nothing is answered.
        check(CloudMissing.answers(seen, emptyList(), phoneBase, restore = false).isEmpty() && CloudMissing.answers(emptyList(), waiting, phoneBase, restore = false).isEmpty())
    }

    // 3. No answer for a file this phone has no shared state of. The engine would take "delete in the cloud too" as a
    //    choice for a file changed in two places and delete a note that a sync simply brings in.
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        // The shared state starts over (another folder, or sync set up again) and the old question is still on the screen.
        phoneBase.clear()
        phone.files.clear()
        check(CloudMissing.answers(missing, missing, phoneBase, restore = false).isEmpty())
        check(sync(CloudMissing.answers(missing, missing, phoneBase, restore = false)) == CloudSyncReport(downloaded = 20) && cloudPaths() == twenty && phone.files.keys.sorted() == twenty)
    }
    // The same choices without that guard do delete: this is what it is there for.
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        phoneBase.clear()
        phone.files.clear()
        check(sync(missing.associate { it.path to put(CloudSyncChoice.PHONE) }).deleted == 15 && cloudPaths() == twenty.drop(15))
    }
    // The shared state has another version of the note by now, or has it as deleted: no answer either.
    BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        val moved = phoneBase.toMutableMap()
        moved[gone[0]] = moved.getValue(gone[0]).copy(revision = 2)
        moved[gone[1]] = moved.getValue(gone[1]).copy(deleted = true)
        moved.remove(gone[2])
        check(CloudMissing.answers(missing, missing, moved, restore = false).keys.sorted() == gone.drop(3))
        check(CloudMissing.answers(missing, missing, moved, restore = true).keys.sorted() == gone.drop(3))
    }

    // 4. While a question is open nothing it asked about goes without an answer: the app gives the engine the list the
    // last sync left (the way CloudSyncManager does, from the shared state of the folder).
    // "Put them back" cut off after 11 of the 15 notes: the 4 that are left are under the limit by themselves.
    for (guarded in listOf(true, false)) BrakeBench(twenty).run {
        remove(gone)
        val missing = sync().missing
        check(runCatching { sync(CloudMissing.answers(missing, missing, phoneBase, restore = true), cloud = offlineAfterDownloads(11)) }.exceptionOrNull()?.message == "Offline")
        check(phone.files.size == 16 && cloudPaths() == twenty) { "11 are back, nothing is deleted yet" }
        // The list the app kept is still the one of before the answer: the question is open.
        val report = sync(asked = if (guarded) missing else emptyList())
        if (guarded) {
            check(report == CloudSyncReport() && report.missing == asked(gone.drop(11)) && cloudPaths() == twenty) { "the 4 that are left wait" }
            // The answer once more finishes it, and then nothing is open.
            val again = sync(CloudMissing.answers(report.missing, report.missing, phoneBase, restore = true), asked = report.missing)
            check(again == CloudSyncReport(downloaded = 4) && again.missing.isEmpty() && phone.files.keys.sorted() == twenty)
            check(sync(asked = again.missing) == CloudSyncReport())
        } else {
            // Without it the person who chose "put them back" loses those 4 in the cloud: this is what the rule is there for.
            check(report == CloudSyncReport(deleted = 4) && cloudPaths() == twenty.take(11) + twenty.drop(15))
        }
    }
    // Three more notes went missing after the window opened, and the answer is "delete": those three were never shown.
    for (guarded in listOf(true, false)) BrakeBench(twenty).run {
        remove(gone)
        val seen = sync().missing
        remove(twenty.subList(15, 18))
        val report = sync(CloudMissing.answers(seen, seen, phoneBase, restore = false), asked = if (guarded) seen else emptyList())
        if (guarded) check(report == CloudSyncReport(deleted = 15) && report.missing == asked(twenty.subList(15, 18)) && cloudPaths() == twenty.drop(15))
        else check(report == CloudSyncReport(deleted = 18) && cloudPaths() == twenty.drop(18))
    }
    // One note, asked about while the notes folder was gone; the app made the folder again before the answer.
    BrakeBench(numbered(1)).run {
        phone.files.clear()
        val waiting = sync(folderMissing = true).missing
        check(waiting == asked(numbered(1)))
        check(sync(asked = waiting).missing == waiting && cloudPaths() == numbered(1)) { "the question stays open" }
        // Had the folder been made again before any sync saw it gone, one note of one is under the limit (design 4.3).
        check(sync() == CloudSyncReport(deleted = 1))
    }
    // An open question does not hold back what is no loss: a note moved to the trash goes as always, the lost ones wait.
    BrakeBench(twenty).run {
        remove(gone)
        val waiting = sync().missing
        move(twenty[19], "notes/Trash/Note 019.md")
        val report = sync(asked = waiting)
        check(report == CloudSyncReport(uploaded = 1, deleted = 1) && report.missing == waiting && cloudPaths() == (twenty.take(19) + "notes/Trash/Note 019.md").sorted())
    }

    // 5. What the app says. The heading counts the notes; attachments and what was in the trash wait under the same answer.
    val fifteen = CloudMissing.words(asked(gone), "Mini Notes", "Mini Notes/.attachments")!!
    check(fifteen.title == "15 notes are missing on this phone" && fifteen.card == "They are still in your cloud. Choose what should happen.")
    check(fifteen.body == "They were in \"Mini Notes\" at the last sync and are not there now. They are still in your cloud.")
    check(fifteen.names == "Note 000, Note 001, Note 002, Note 003, Note 004 and 10 more" && fifteen.also == null)
    check(fifteen.restore == "Put them back on this phone" && fifteen.delete == "Delete 15 from the cloud too")
    check(fifteen.status == "15 notes are missing on this phone. They are still in your cloud: tap Review to choose.")
    val single = CloudMissing.words(asked(listOf("notes/Work/Plan.MD")), "JotDrop", "JotDrop/.attachments")!!
    check(single.title == "1 note is missing on this phone" && single.names == "Plan" && single.restore == "Put it back on this phone" && single.delete == "Delete 1 from the cloud too")
    check(single.body == "It was in \"JotDrop\" at the last sync and is not there now. It is still in your cloud." && single.card == "It is still in your cloud. Choose what should happen.")
    check(CloudMissing.words(asked(numbered(5)), "N", "A")!!.names == "Note 000, Note 001, Note 002, Note 003, Note 004")
    check(CloudMissing.words(asked(numbered(6)), "N", "A")!!.names == "Note 000, Note 001, Note 002, Note 003, Note 004 and 1 more")
    check(CloudMissing.words(emptyList(), "N", "A") == null)
    // The notes folder itself is gone.
    val folder = CloudMissing.words(asked(twenty), "Mini Notes", "Mini Notes/.attachments", folderGone = true)!!
    check(folder.title == "Your notes folder is missing on this phone" && folder.delete == "Delete 20 from the cloud too")
    check(folder.body == "\"Mini Notes\" was there at the last sync and is gone now. Your 20 notes are still in your cloud.")
    check(folder.status == "Your notes folder is missing on this phone. Your 20 notes are still in your cloud: tap Review to choose." && folder.card == "Your 20 notes are still in your cloud. Choose what should happen.")
    check(CloudMissing.words(asked(numbered(1)), "Mini Notes", "A", folderGone = true)!!.let {
        it.body == "\"Mini Notes\" was there at the last sync and is gone now. Your note is still in your cloud." && it.card == "Your note is still in your cloud. Choose what should happen." && it.delete == "Delete 1 from the cloud too" })
    // Notes with attachments and notes from the trash: the heading and the names are the notes'; the delete button counts every file it deletes.
    val mixed = CloudMissing.words(asked(photos(3) + gone + numbered(1, "notes/Trash")), "JotDrop", "Files")!!
    check(mixed.title == "15 notes are missing on this phone" && mixed.names == fifteen.names && mixed.delete == "Delete all 19 files from the cloud too" && mixed.restore == "Put them back on this phone")
    check(mixed.also == "Also missing: 3 attached files and 1 note from the trash. The same choice goes for them." && mixed.body == fifteen.body.replace("Mini Notes", "JotDrop"))
    check(CloudMissing.words(asked(photos(1) + numbered(1)), "JotDrop", "Files")!!.let { it.also == "Also missing: 1 attached file. The same choice goes for it." && it.restore == "Put them back on this phone" && it.title == "1 note is missing on this phone" && it.delete == "Delete all 2 files from the cloud too" })
    check(CloudMissing.words(asked(numbered(12) + numbered(2, "notes/Trash")), "JotDrop", "Files")!!.let { it.also == "Also missing: 2 notes from the trash. The same choice goes for them." && it.delete == "Delete all 14 files from the cloud too" })
    // Only attachments, with or without notes from the trash: the folder of attachments is gone or empty.
    val files = CloudMissing.words(asked(photos(12) + numbered(2, "notes/Trash")), "JotDrop", "Files")!!
    check(files.title == "12 attached files are missing on this phone" && files.delete == "Delete all 14 files from the cloud too")
    check(files.body == "They were in \"Files\" at the last sync and are not there now. They are still in your cloud. Notes that show them lose them if you delete them.")
    check(files.names == "photo-000.jpg, photo-001.jpg, photo-002.jpg, photo-003.jpg, photo-004.jpg and 7 more" && files.also == "Also missing: 2 notes from the trash. The same choice goes for them.")
    check(CloudMissing.words(asked(photos(12)), "JotDrop", "Files", folderGone = true)!!.let { it.title == "12 attached files are missing on this phone" && it.also == null && it.delete == "Delete 12 from the cloud too" && it.card == "They are still in your cloud. Choose what should happen." })
    check(CloudMissing.words(asked(photos(1)), "JotDrop", "Files")!!.body == "It was in \"Files\" at the last sync and is not there now. It is still in your cloud. Notes that show it lose it if you delete it.")
    // A shared group: the answer is for everyone, and a folder that is gone is the group's own rule.
    val group = CloudMissing.words(asked(numbered(12)), "", "", folderGone = true, group = "Family")!!
    check(group.title == "12 notes of \"Family\" are missing on this phone" && group.card == "They are still in the group. Choose what should happen.")
    check(group.body == "They were in this group's folder at the last sync and are not there now. They are still in the group." && group.delete == "Delete 12 for everyone")
    check(group.status == "12 notes of \"Family\" are missing on this phone. They are still in the group: tap Review to choose.")
    check(CloudMissing.words(asked(numbered(1)), "", "", group = "")!!.let { it.title == "1 note of a shared group is missing on this phone" && it.card == "It is still in the group. Choose what should happen." })
    check(CloudMissing.words(asked(photos(3) + numbered(12)), "", "", group = "Family")!!.let { it.delete == "Delete all 15 files for everyone" && it.also == "Also missing: 3 attached files. The same choice goes for them." })

    // 6. What an answer did, and what still waits after it.
    check(CloudMissing.done(asked(gone), restore = true, inGroup = false) == "15 notes are back on this phone.")
    check(CloudMissing.done(asked(numbered(1)), restore = true, inGroup = false) == "1 note is back on this phone.")
    check(CloudMissing.done(asked(photos(3) + gone + numbered(1, "notes/Trash")), restore = true, inGroup = false) == "15 notes and 4 other files are back on this phone.")
    check(CloudMissing.done(asked(gone), restore = false, inGroup = false) == "Deleted 15 notes in the cloud too. You can bring them back from the cloud's trash for 30 days.")
    check(CloudMissing.done(asked(numbered(1)), restore = false, inGroup = false) == "Deleted 1 note in the cloud too. You can bring it back from the cloud's trash for 30 days.")
    check(CloudMissing.done(asked(photos(12)), restore = false, inGroup = false) == "Deleted 12 files in the cloud too. You can bring them back from the cloud's trash for 30 days.")
    check(CloudMissing.done(asked(numbered(2, "notes/Trash")), restore = true, inGroup = false) == "2 files are back on this phone.")
    check(CloudMissing.done(asked(numbered(12)), restore = false, inGroup = true) == "Deleted 12 notes for everyone." && CloudMissing.done(asked(numbered(12)), restore = true, inGroup = true) == "12 notes are back on this phone.")
    check(CloudMissing.done(emptyList(), restore = false, inGroup = false) == "Nothing was changed: the files you saw do not wait for an answer any more." && CloudMissing.done(emptyList(), restore = true, inGroup = true) == CloudMissing.done(emptyList(), restore = false, inGroup = false))
    check(CloudMissing.done(asked(gone), restore = true, inGroup = false, left = 3) == "15 notes are back on this phone. 3 files still wait: tap Review.")
    check(CloudMissing.done(asked(gone), restore = false, inGroup = true, left = 1) == "Deleted 15 notes for everyone. 1 file still waits: tap Review.")
    check(CloudMissing.done(emptyList(), restore = false, inGroup = false, left = 15) == "Nothing was changed. 15 files still wait: tap Review.")

    // 7. The question the other way (phase R4): the answer for files deleted in the cloud that wait on this phone is for
    // what the person saw, and only for what the last sync still asked about, with that deletion.
    BrakeBench(twenty).run {
        drop(gone)
        val seen = sync().removed
        check(seen == asked(gone, 2))
        check(CloudMissing.removedAnswers(seen, seen, restore = true) == gone.associateWith { CloudSyncAnswer(2, true) })
        check(CloudMissing.removedAnswers(seen, seen, restore = false) == gone.associateWith { CloudSyncAnswer(2, false) })
        // Three more were deleted there after the window opened: the last sync asked about 18, the answer is for the 15.
        drop(twenty.subList(15, 18))
        val waiting = sync(askedRemoved = seen).removed
        check(waiting == asked(twenty.take(18), 2))
        check(CloudMissing.removedAnswers(seen, waiting, restore = false).keys.sorted() == gone)
        // Five came back in the cloud by themselves: the last sync asked about 10, and only those follow the answer.
        check(CloudMissing.removedAnswers(seen, waiting.drop(5).take(10), restore = false).keys.sorted() == gone.drop(5))
        // The last sync asked about another deletion of a note than the window showed: no answer for that one.
        check(CloudMissing.removedAnswers(seen, asked(gone.take(1), revision = 4) + waiting.drop(1), restore = false).keys.sorted() == gone.drop(1))
        check(CloudMissing.removedAnswers(seen, emptyList(), restore = false).isEmpty() && CloudMissing.removedAnswers(emptyList(), waiting, restore = false).isEmpty())
        // The sync that carries the answer removes the 15 that were shown, and the three that were not still wait.
        val report = sync(askedRemoved = waiting, answers = CloudMissing.removedAnswers(seen, waiting, restore = false))
        check(report == CloudSyncReport(deleted = 15) && report.removed == asked(twenty.subList(15, 18), 2) && report.decidedPaths.sorted() == gone && phonePaths() == twenty.drop(15))
    }
    // The shared state started over (another folder, or sync set up again) with the old question still on the screen:
    // the engine takes no answer for a file it shares no version of, whatever the app passes on.
    for (restore in listOf(false, true)) BrakeBench(twenty).run {
        drop(gone)
        val seen = sync().removed
        phoneBase.clear()
        val report = sync(askedRemoved = seen, answers = CloudMissing.removedAnswers(seen, seen, restore))
        // The 15 are files on this phone that the cloud has as deleted: both versions are kept, as for any such file.
        check(report.conflicts == 15 && report.uploaded == 0 && report.deleted == 0 && report.decidedPaths.isEmpty() && phonePaths() == twenty && gone.all { cloud(it).deleted }) { restore }
    }

    // 8. What the app says the other way. The safe answer puts the notes back; the other button counts what it removes here.
    val deleted = CloudMissing.words(asked(gone, 2), "Mini Notes", "Mini Notes/.attachments", removed = true)!!
    check(deleted.title == "15 notes were deleted in your cloud" && deleted.card == "They are still on this phone. Choose what should happen.")
    check(deleted.body == "They were in your cloud at the last sync and were deleted there since. They are still on this phone.")
    check(deleted.names == "Note 000, Note 001, Note 002, Note 003, Note 004 and 10 more" && deleted.also == null)
    check(deleted.restore == "Put them back in the cloud" && deleted.delete == "Remove 15 from this phone too")
    check(deleted.status == "15 notes were deleted in your cloud. They are still on this phone: tap Review to choose.")
    // The notes folder being there or not says nothing about what the cloud deleted.
    check(CloudMissing.words(asked(gone, 2), "Mini Notes", "A", folderGone = true, removed = true)!!.title == deleted.title)
    val lone = CloudMissing.words(asked(listOf("notes/Work/Plan.MD"), 2), "JotDrop", "JotDrop/.attachments", removed = true)!!
    check(lone.title == "1 note was deleted in your cloud" && lone.names == "Plan" && lone.restore == "Put it back in the cloud" && lone.delete == "Remove 1 from this phone too")
    check(lone.body == "It was in your cloud at the last sync and was deleted there since. It is still on this phone." && lone.card == "It is still on this phone. Choose what should happen.")
    check(CloudMissing.words(emptyList(), "N", "A", removed = true) == null)
    val both = CloudMissing.words(asked(photos(3) + gone + numbered(1, "notes/Trash"), 2), "JotDrop", "Files", removed = true)!!
    check(both.title == deleted.title && both.names == deleted.names && both.delete == "Remove all 19 files from this phone too" && both.restore == "Put them back in the cloud" && both.body == deleted.body)
    check(both.also == "Also deleted there: 3 attached files and 1 note from the trash. The same choice goes for them.")
    check(CloudMissing.words(asked(photos(1) + numbered(1), 2), "JotDrop", "Files", removed = true)!!.let { it.also == "Also deleted there: 1 attached file. The same choice goes for it." && it.restore == "Put them back in the cloud" && it.title == "1 note was deleted in your cloud" && it.delete == "Remove all 2 files from this phone too" })
    val pictures = CloudMissing.words(asked(photos(12) + numbered(2, "notes/Trash"), 2), "JotDrop", "Files", removed = true)!!
    check(pictures.title == "12 attached files were deleted in your cloud" && pictures.delete == "Remove all 14 files from this phone too")
    check(pictures.body == "They were in your cloud at the last sync and were deleted there since. They are still on this phone. Notes that show them lose them if you remove them.")
    check(pictures.names == "photo-000.jpg, photo-001.jpg, photo-002.jpg, photo-003.jpg, photo-004.jpg and 7 more" && pictures.also == "Also deleted there: 2 notes from the trash. The same choice goes for them.")
    check(CloudMissing.words(asked(photos(1), 2), "JotDrop", "Files", removed = true)!!.body == "It was in your cloud at the last sync and was deleted there since. It is still on this phone. Notes that show it lose it if you remove it.")
    check(CloudMissing.words(asked(numbered(2, "notes/Trash"), 2), "JotDrop", "Files", removed = true)!!.let { it.title == "2 notes were deleted in your cloud" && it.also == null && it.delete == "Remove 2 from this phone too" })
    // A shared group: putting them back is for everyone, removing them is for this phone.
    val family = CloudMissing.words(asked(numbered(12), 2), "", "", group = "Family", removed = true)!!
    check(family.title == "12 notes of \"Family\" were deleted in the group" && family.card == "They are still on this phone. Choose what should happen.")
    check(family.body == "They were in the group at the last sync and were deleted there since. They are still on this phone.")
    check(family.restore == "Put them back for everyone" && family.delete == "Remove 12 from this phone too")
    check(family.status == "12 notes of \"Family\" were deleted in the group. They are still on this phone: tap Review to choose.")
    check(CloudMissing.words(asked(numbered(1), 2), "", "", group = "", removed = true)!!.let { it.title == "1 note of a shared group was deleted in the group" && it.restore == "Put it back for everyone" })

    // 9. What an answer the other way did, and what still waits after it.
    check(CloudMissing.done(asked(gone, 2), restore = true, inGroup = false, removed = true) == "15 notes are back in the cloud.")
    check(CloudMissing.done(asked(numbered(1), 2), restore = true, inGroup = false, removed = true) == "1 note is back in the cloud.")
    check(CloudMissing.done(asked(photos(3) + gone + numbered(1, "notes/Trash"), 2), restore = true, inGroup = false, removed = true) == "15 notes and 4 other files are back in the cloud.")
    check(CloudMissing.done(asked(gone, 2), restore = false, inGroup = false, removed = true) == "Removed 15 notes from this phone too. The cloud's trash may still have them.")
    check(CloudMissing.done(asked(numbered(1), 2), restore = false, inGroup = false, removed = true) == "Removed 1 note from this phone too. The cloud's trash may still have it.")
    check(CloudMissing.done(asked(photos(12), 2), restore = false, inGroup = false, removed = true) == "Removed 12 files from this phone too. The cloud's trash may still have them.")
    check(CloudMissing.done(asked(numbered(12), 2), restore = false, inGroup = true, removed = true) == "Removed 12 notes from this phone too." && CloudMissing.done(asked(numbered(12), 2), restore = true, inGroup = true, removed = true) == "12 notes are back in the group.")
    check(CloudMissing.done(emptyList(), restore = false, inGroup = false, removed = true) == "Nothing was changed: the files you saw do not wait for an answer any more.")
    check(CloudMissing.done(asked(gone, 2), restore = true, inGroup = false, left = 3, removed = true) == "15 notes are back in the cloud. 3 files still wait: tap Review.")
    check(CloudMissing.done(asked(gone, 2), restore = false, inGroup = true, left = 1, removed = true) == "Removed 15 notes from this phone too. 1 file still waits: tap Review.")
    check(CloudMissing.done(emptyList(), restore = true, inGroup = false, left = 15, removed = true) == "Nothing was changed. 15 files still wait: tap Review.")
    println("Native missing-notes checks passed: an answer becomes a choice for a file that is gone, only for what the person saw and the last sync still asked, never for a file without shared state, the open question goes to the sync as the list the last one left (an answer cut off, more gone since, a folder made again), and what the app says for notes, attachments, the trash, a folder that is gone and a group; the same the other way, for files deleted in the cloud that wait on this phone")
}

fun main() {
    checks()
    // Once more, every sync now with the conflicts its device's sync before left, as the app runs it: all of it ends the same.
    passOn = true
    checks()
    check(waitedOn > 0) { "No sync of the second pass left a waiting conflict as it was: the passing on is not tested" }
    println("Native sync checks passed a second time, with waiting conflicts passed on to each next sync ($waitedOn times a sync left one as it was without comparing it)")
}

private fun checks() {
    val uploadBytes = ByteArray(CloudCrypto.MAX_FILE_BYTES) { (it * 31).toByte() }
    val uploadKey = CloudCrypto.token()
    val uploadPayload = """{"path":"attachments/max.bin","content":"${CloudCrypto.encode(uploadBytes)}","modifiedAt":"2026-10-19T00:00:00Z"}""".toByteArray(Charsets.UTF_8)
    val prepared = CloudPreparedUpload("a".repeat(64), 7, CloudCrypto.encrypt(uploadKey, uploadPayload, "synthetic upload"))
    val uploadWire = CloudCrypto.decode(prepared.envelope.iv) + CloudCrypto.decode(prepared.envelope.ciphertext)
    val receipt = CloudUploadReceipt(prepared.id, 8, 1)
    var received = ByteArray(0)
    var committed = false
    val lost = mutableSetOf<String>()
    val chunks = mutableListOf<Pair<String, ByteArray>>()
    var route = ""
    val transport: (String, String, ByteArray?, Boolean) -> CloudUploadReply = { path, method, body, binary ->
        when {
            path == "/status" -> CloudUploadReply(version = 1, chunkBytes = 65536)
            method == "POST" && !path.endsWith("/commit") -> {
                if (route.isNotEmpty()) check(route == path)
                route = path
                check(!binary && String(requireNotNull(body)) == """{"size":${uploadWire.size}}""")
                if (lost.add("start")) throw java.io.EOFException("Lost start response")
                if (committed) CloudUploadReply(committed = receipt) else CloudUploadReply(received.size, uploadWire.size)
            }
            method == "PUT" -> {
                check(binary)
                val bytes = requireNotNull(body)
                check(bytes.size in 1..65536)
                chunks += path to bytes.copyOf()
                val offset = path.substringAfter("?offset=").toInt()
                if (offset == received.size) received += bytes
                else check(received.copyOfRange(offset, offset + bytes.size).contentEquals(bytes))
                if (lost.add("chunk")) throw java.io.EOFException("Lost chunk response")
                CloudUploadReply(received.size, uploadWire.size)
            }
            else -> {
                check(path == "$route/commit" && received.contentEquals(uploadWire))
                committed = true
                if (lost.add("commit")) throw java.io.EOFException("Lost commit response")
                CloudUploadReply(committed = receipt)
            }
        }
    }
    check(runCatching { CloudUpload.commit(prepared, { if (chunks.size >= 2) error("Synthetic process interruption") }, transport) }.isFailure)
    check(received.size == 65536 && !committed)
    val restart = prepared.copy(envelope = prepared.envelope.copy())
    check(CloudUpload.commit(restart, send = transport) == 8)
    check(received.contentEquals(uploadWire) && CloudCrypto.decrypt(uploadKey, restart.envelope, "synthetic upload").contentEquals(uploadPayload))
    check(chunks[0].first == chunks[1].first && chunks[0].second.contentEquals(chunks[1].second))
    val sent = chunks.size
    check(CloudUpload.commit(restart, send = transport) == 8 && chunks.size == sent)
    check(lost == setOf("start", "chunk", "commit"))
    check(runCatching { CloudUpload.commit(prepared) { _, _, _, _ -> CloudUploadReply() } }.isFailure)
    for (invalid in listOf(CloudUploadReply(-1, uploadWire.size), CloudUploadReply(uploadWire.size + 1, uploadWire.size),
        CloudUploadReply(0, uploadWire.size - 1), CloudUploadReply(committed = receipt.copy(id = "b".repeat(64))),
        CloudUploadReply(committed = receipt.copy(revision = 9)), CloudUploadReply(committed = receipt.copy(sequence = 0)))) {
        check(runCatching { CloudUpload.commit(prepared) { path, _, _, _ ->
            if (path == "/status") CloudUploadReply(version = 1, chunkBytes = 65536) else invalid
        } }.isFailure)
    }
    var attempts = 0
    check(runCatching { CloudUpload.commit(prepared) { _, _, _, _ -> attempts++; throw java.io.IOException("Offline") } }.isFailure && attempts == 2)
    var regressed = 0
    check(runCatching { CloudUpload.commit(prepared) { path, method, _, _ ->
        when {
            path == "/status" -> CloudUploadReply(version = 1, chunkBytes = 65536)
            method == "POST" -> CloudUploadReply(0, uploadWire.size)
            else -> { regressed++; CloudUploadReply(0, uploadWire.size) }
        }
    } }.isFailure && regressed == 1)
    check(runCatching { CloudUpload.commit(prepared) { path, _, _, _ ->
        if (path == "/status") CloudUploadReply(version = 1, chunkBytes = 65536) else CloudUploadReply(uploadWire.size, uploadWire.size)
    } }.isFailure)
    println("Native upload checks passed: 4 MiB, identical lost-response retries, interruption/resume, receipts, capability and acknowledgment limits")

    val sensitive = "Bearer synthetic-secret https://private.invalid/notes/personal.md?token=secret\nprivate note"
    val failures = listOf(
        java.net.SocketTimeoutException(sensitive) to "timeout",
        javax.net.ssl.SSLHandshakeException(sensitive) to "tls",
        java.net.UnknownHostException(sensitive) to "dns",
        java.net.ConnectException(sensitive) to "connect",
        java.io.EOFException(sensitive) to "truncated",
        java.net.SocketException(sensitive) to "socket",
        java.io.IOException(sensitive, Exception(sensitive)) to "io",
        SecurityException(sensitive) to "permission",
        java.security.GeneralSecurityException(sensitive) to "crypto",
        IllegalArgumentException(sensitive) to "validation",
        IllegalStateException(sensitive) to "validation",
        object : Exception() {
            override val message: String get() = error("Diagnostic accessed exception text")
            override fun toString(): String = error("Diagnostic rendered exception")
        } to "other",
    )
    for ((failure, category) in failures) {
        for (phase in CloudDiagnostics.Phase.entries) {
            check(CloudDiagnostics.failure(failure, phase, 123, 8192) ==
                "[DEBUG:error] phase=$phase category=$category elapsedMs=123 receivedBytes=8192")
        }
    }
    check(CloudDiagnostics.failure(java.io.IOException(sensitive), CloudDiagnostics.Phase.RECONCILE, 0) ==
        "[DEBUG:error] phase=RECONCILE category=io elapsedMs=0")
    println("Native diagnostic checks passed: fixed categories/phases, numeric timing/bytes, no exception text or causes")

    val remote = CheckRemote()
    val a = CheckLocal()
    val b = CheckLocal()
    val ta = mutableMapOf<String, CloudSyncBase>()
    val tb = mutableMapOf<String, CloudSyncBase>()
    var savedA: Map<String, CloudSyncBase> = emptyMap()
    var savedB: Map<String, CloudSyncBase> = emptyMap()
    fun syncA() = engineSync(remote, a, ta) { savedA = it.toMap() }
    fun syncB() = engineSync(remote, b, tb) { savedB = it.toMap() }
    val note = "notes/test.md"
    a.files[note] = "first".toByteArray()
    a.files["attachments/binary.bin"] = ByteArray(256) { it.toByte() }
    check(syncA().uploaded == 2)
    check(syncB().downloaded == 2)
    check(b.files.getValue(note).contentEquals(a.files.getValue(note)))
    check(savedA == ta && savedB == tb)

    a.files[note] = "from A".toByteArray()
    check(syncA().uploaded == 1)
    b.files[note] = "from B offline".toByteArray()
    check(syncB().let { it.conflicts == 1 && it.conflictPaths == listOf(note) })
    check(String(b.files.getValue(note)) == "from B offline")
    check(b.copies.values.any { String(it) == "from A" })
    check(String(remote.files.getValue(note).bytes) == "from A")
    b.files[note] = "from A".toByteArray()
    check(syncB().conflicts == 0)

    a.files[note] = "next A".toByteArray()
    syncA()
    b.race = true
    check(syncB().conflicts == 1 && String(b.files.getValue(note)) == "racing edit")
    b.files[note] = remote.files.getValue(note).bytes.copyOf()
    syncB()

    a.files.remove(note)
    check(syncA().deleted == 1 && remote.files.getValue(note).deleted)
    check(syncB().deleted == 1 && !b.files.containsKey(note))
    check(ta.getValue(note).deleted && tb.getValue(note).deleted)
    b.files[note] = "explicit recreation".toByteArray()
    check(syncB().uploaded == 1 && !remote.files.getValue(note).deleted)
    check(syncA().downloaded == 1 && String(a.files.getValue(note)) == "explicit recreation")

    val beforeLost = remote.files.getValue(note).revision
    a.files[note] = "lost write response".toByteArray()
    remote.loseWrite = true
    check(runCatching { syncA() }.isFailure)
    check(ta.getValue(note).revision == beforeLost)
    check(syncA().uploaded == 0 && ta.getValue(note).revision == beforeLost + 1)
    a.files.remove(note)
    remote.loseDelete = true
    check(runCatching { syncA() }.isFailure)
    val deletedRevision = remote.files.getValue(note).revision
    check(syncA().deleted == 0 && ta.getValue(note).deleted && remote.files.getValue(note).revision == deletedRevision)

    val stale = CheckLocal().also { it.files[note] = "unsynced local".toByteArray() }
    check(engineSync(remote, stale, mutableMapOf()) {}.conflicts == 1)
    check(String(stale.files.getValue(note)) == "unsynced local" && remote.files.getValue(note).deleted)
    b.files[note] = "edited before remote delete".toByteArray()
    check(syncB().conflicts == 1 && String(b.files.getValue(note)) == "edited before remote delete")

    remote.write(note, "restored history".toByteArray(), deletedRevision)
    check(syncA().downloaded == 1 && String(a.files.getValue(note)) == "restored history")
    val pending = CheckLocal().also { it.files["notes/new.md"] = "persist failure".toByteArray() }
    val tracked = mutableMapOf<String, CloudSyncBase>()
    check(runCatching { engineSync(remote, pending, tracked) { error("Disk full") } }.isFailure)
    check(tracked.isEmpty())
    check(engineSync(remote, pending, tracked) {}.conflicts == 0)

    remote.files.remove(note)
    check(runCatching { syncA() }.isFailure)
    check(String(a.files.getValue(note)) == "restored history")
    val resumedRemote = CheckRemote()
    val newerLocal = CheckLocal().also { it.files[note] = "newer local edit".toByteArray() }
    val acknowledgedSnapshot = resumedRemote.write(note, "older sealed snapshot".toByteArray(), 0)
    val resumedBase = mutableMapOf(note to CloudSyncBase(acknowledgedSnapshot.revision, CloudSyncEngine.hash(acknowledgedSnapshot.bytes)))
    check(engineSync(resumedRemote, newerLocal, resumedBase) {}.uploaded == 1)
    check(resumedRemote.files.getValue(note).revision == 2 && String(resumedRemote.files.getValue(note).bytes) == "newer local edit")
    newerLocal.files[note] = "second offline edit".toByteArray()
    resumedRemote.write(note, "newer remote edit".toByteArray(), 2)
    check(engineSync(resumedRemote, newerLocal, resumedBase) {}.conflicts == 1)
    check(String(newerLocal.files.getValue(note)) == "second offline edit" && String(resumedRemote.files.getValue(note).bytes) == "newer remote edit")
    // A full free cloud clears a note that sat in the trash for 30 days; its name can be used again.
    val clearing = CheckRemote()
    val c = CheckLocal().also { it.files[note] = "old".toByteArray() }
    val d = CheckLocal()
    val tc = mutableMapOf<String, CloudSyncBase>()
    val td = mutableMapOf<String, CloudSyncBase>()
    var savedC: Map<String, CloudSyncBase> = emptyMap()
    engineSync(clearing, c, tc) {}
    engineSync(clearing, d, td) {}
    c.files.remove(note)
    check(engineSync(clearing, c, tc) {}.deleted == 1 && engineSync(clearing, d, td) {}.deleted == 1)
    clearing.files.remove(note)
    check(engineSync(clearing, c, tc) { savedC = it.toMap() }.conflicts == 0 && tc.isEmpty() && savedC.isEmpty())
    clearing.write(note, "new note, same name".toByteArray(), 0)
    check(engineSync(clearing, d, td) {}.downloaded == 1 && String(d.files.getValue(note)) == "new note, same name")
    // Time machine: one step per minute with a change, and a restore plan like the web app's.
    check(CloudTimeMachine.steps(listOf("2026-10-23T08:00:05.000Z", "2026-10-23T08:00:40.000Z", "2026-10-22T07:00:00.000Z", "2026-10-23T08:01:00.000Z")) ==
        listOf("2026-10-22T07:00:00.000Z", "2026-10-23T08:00:40.000Z", "2026-10-23T08:01:00.000Z"))
    val now = listOf(CloudCurrentFile("same", 2, false), CloudCurrentFile("edited", 3, false), CloudCurrentFile("trashed", 2, true),
        CloudCurrentFile("later", 1, false), CloudCurrentFile("laterTrashed", 2, true), CloudCurrentFile("wasTrashed", 4, false))
    val then = listOf(CloudMomentFile("same", 2, false, false, false), CloudMomentFile("edited", 1, false, false, false),
        CloudMomentFile("trashed", 1, false, false, false), CloudMomentFile("wasTrashed", 2, true, false, false))
    check(CloudTimeMachine.restorePlan(now, then) == listOf(CloudMomentStep.Restore("edited", 1, 3), CloudMomentStep.Restore("trashed", 1, 2),
        CloudMomentStep.Delete("later", 1), CloudMomentStep.Delete("wasTrashed", 4)))
    // Locked or cleared files from then block the moment, unless that version is still the current one.
    val inTrashLongAgo = CloudMomentFile("trashed", 2, true, true, false)
    check(CloudTimeMachine.unavailable(now, listOf(inTrashLongAgo)).isEmpty())
    val locked = CloudMomentFile("edited", 1, false, true, false)
    val cleared = CloudMomentFile("same", null, false, true, true)
    check(CloudTimeMachine.unavailable(now, listOf(locked, cleared)) == listOf(locked, cleared))
    check(runCatching { CloudTimeMachine.restorePlan(now, listOf(locked)) }.isFailure)
    for (path in listOf("../x", "notes/../x", ".obsidian/key", "notes/.stfolder/x.md", "notes/x.cloud-conflict-r1.md", "attachments/.git/x", "notes/file.exe")) {
        check(runCatching { CloudSyncEngine.path(path) }.isFailure)
    }
    check(CloudSyncEngine.path("notes/x.cloud-conflict-r1.md", allowPreserved = true) == "notes/x.cloud-conflict-r1.md")
    check(CloudSyncEngine.path("attachments/x.cloud-recovery-hash.bin", allowPreserved = true) == "attachments/x.cloud-recovery-hash.bin")
    // A file over 4 MiB stays on its device and the rest syncs; a synced file that grows past it is never deleted elsewhere.
    val bigRemote = CheckRemote()
    val oversized = CheckLocal().also { it.files[note] = ByteArray(CloudCrypto.MAX_FILE_BYTES + 1); it.files["attachments/small.bin"] = ByteArray(10) }
    val bigTracked = mutableMapOf<String, CloudSyncBase>()
    val bigReport = engineSync(bigRemote, oversized, bigTracked) {}
    check(bigReport == CloudSyncReport(uploaded = 1, skipped = mutableListOf(note)))
    // The report names what went up, for the "Sealed" stamp; never a file that stayed on the device.
    check(bigReport.uploadedPaths == listOf("attachments/small.bin"))
    check(note !in bigRemote.files)
    oversized.files["attachments/small.bin"] = ByteArray(CloudCrypto.MAX_FILE_BYTES + 1)
    check(engineSync(bigRemote, oversized, bigTracked) {} == CloudSyncReport(skipped = mutableListOf("attachments/small.bin", note)))
    check(!bigRemote.files.getValue("attachments/small.bin").deleted && bigRemote.files.getValue("attachments/small.bin").bytes.size == 10)
    // The plan's maximum replaces 4 MiB: a 5 MiB photo goes along, a file over the maximum stays.
    val planRemote = CheckRemote()
    val planLocal = CheckLocal().also { it.files["attachments/photo.jpg"] = ByteArray(5 * 1024 * 1024); it.files["attachments/video.mp4"] = ByteArray(7 * 1024 * 1024) }
    check(engineSync(planRemote, planLocal, mutableMapOf(), maxFileBytes = 6L * 1024 * 1024) {} == CloudSyncReport(uploaded = 1, skipped = mutableListOf("attachments/video.mp4")))
    val stopped = CheckRemote()
    val unsent = CheckLocal().also { it.files[note] = "retained after pause".toByteArray() }
    check(runCatching { engineSync(stopped, unsent, mutableMapOf(), { error("Paused") }) {} }.isFailure)
    check(stopped.files.isEmpty() && String(unsent.files.getValue(note)) == "retained after pause")
    // A quiet sync reads no unchanged local file again.
    val quiet = CheckLocal().also { it.files["notes/quiet.md"] = "quiet".toByteArray() }
    val quietSeen = mutableMapOf<String, CloudSeenFile>()
    val quietRemote = CheckRemote()
    val quietTracked = mutableMapOf<String, CloudSyncBase>()
    engineSync(quietRemote, quiet, quietTracked, seen = quietSeen) {}
    quiet.reads = 0
    quietRemote.downloads = 0
    check(engineSync(quietRemote, quiet, quietTracked, seen = quietSeen) {} == CloudSyncReport() && quiet.reads == 0 && quietRemote.downloads == 0)
    // In a shared space a bad newest version stops nobody: the note stays, and a change on top of it repairs it.
    val badPath = "notes/List.md"
    val badHash = CloudSyncEngine.hash("mine".toByteArray())
    val badIndex = CloudRemoteIndex(0, linkedMapOf("good" to CloudIndexedFile(badPath, 1, false, badHash)))
    val badEntries = CloudSyncEngine.remoteFiles(badIndex, { CloudChanges(listOf(CloudChange("good", 2), CloudChange("new", 1)), 2, false) }, { throw CloudBadFile() }, { error("Must not be read") }, skipBad = { false })
    check(badEntries.single().let { it.path == badPath && it.revision == 2 && it.bad } && badIndex.pending.isEmpty() && "new" !in badIndex.objects)
    val badWrites = mutableListOf<Pair<String, Int>>()
    val badRemote = object : CloudSyncRemote {
        override fun list() = badEntries
        override fun write(path: String, bytes: ByteArray, baseRevision: Int) = CloudSyncObject(path, bytes, baseRevision + 1).also { badWrites += path to baseRevision }
        override fun delete(path: String, baseRevision: Int): CloudSyncObject = error("Nothing is deleted")
    }
    val badLocal = CheckLocal().also { it.files[badPath] = "mine".toByteArray() }
    val badTracked = mutableMapOf(badPath to CloudSyncBase(1, badHash))
    check(engineSync(badRemote, badLocal, badTracked) {} == CloudSyncReport() && badWrites.isEmpty() && badTracked.getValue(badPath).revision == 2)
    badLocal.files[badPath] = "changed here".toByteArray()
    check(engineSync(badRemote, badLocal, badTracked) {}.uploaded == 1 && badWrites == listOf(badPath to 2))
    // Changed here at the moment the bad version arrives: the same, without reading what does not open.
    val badTrackedOld = mutableMapOf(badPath to CloudSyncBase(1, badHash))
    check(engineSync(badRemote, badLocal, badTrackedOld) {}.uploaded == 1 && badWrites.last() == badPath to 2)
    println("Native sync checks passed: two devices,binary attachments, offline conflicts, CAS races, delete/recreate/restore, lost responses, persisted baselines and fail-closed limits")
    checkMerge()
    checkUndoMove()
    checkChoices()
    checkExtraCopies()
    checkWaiting()
    checkBrake()
    checkBrakeThere()
    checkDeleters()
    checkMissing()
    checkScale()
}
