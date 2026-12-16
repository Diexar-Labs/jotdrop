package com.diexar.keepcapture

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.CancellationException

/**
 * One change in a device's queue of label changes: add (hard or soft), remove, or rename [name] to [to]. [id] is how
 * the queue knows which entries the server has; the changes R6 makes have none.
 */
data class LabelChange(val id: String, val op: String, val name: String?, val to: String? = null, val hard: Boolean = false)

/** A refusal by the server, with its status and its own code (null when it gave none). */
class LabelsRefused(val status: Int, val code: String?) : Exception("Label list request refused ($status)")

/** The server's /labels for one cloud: what [CloudLabels.pull] and [CloudLabels.push] need. Errors are [LabelsRefused]. */
interface LabelsServer {
    val vaultKey: String
    val vaultId: String
    /** GET /labels: `{ revision, sealed }`. */
    fun read(): Map<String, Any?>
    /** PUT /labels with `{ baseRevision, sealed }`: `{ revision }`. */
    fun write(baseRevision: Long, sealed: String): Map<String, Any?>
}

/** [outcome]: unchanged, updated, refused or unavailable. */
data class LabelsPulled(val copy: Map<String, Any?>?, val outcome: String)

/** [done]: the ids of the queue entries that are now in the server's list (or changed nothing). [outcome]: saved, unchanged, later-version or failed. */
data class LabelsPushed(val copy: Map<String, Any?>?, val done: List<String>, val outcome: String)

/** This device's part of the list of its own cloud (design 5.4): the list as last read ([copy]), and its own changes not in it yet. */
class LabelState(val copy: Map<String, Any?>?, val queue: List<LabelChange>)

/**
 * Labels that stay (Hand-off/ontwerp-labels-blijven-bestaan.md), as cloud/shared/labels.mjs: a label lives from when
 * you make it until you delete it in "Edit labels", also without notes, and every device on the same JotDrop Cloud
 * shows the same ones. The list is sealed with the workspace key and kept by the server at /labels, never as a file in
 * the notes. Design part 5.9 gives the rules; cloud/shared/label-vectors.json the cases every app must get right
 * (android/checks/LabelsCheck.kt plays them). A list is a JSON object as [AiJson] reads it, so fields this version does
 * not know stay when it is written again. Plain Kotlin: no Android, no org.json.
 */
object CloudLabels {
    const val VERSION = 1L
    const val MAX_LABEL_LENGTH = 200
    const val MAX_LABELS = 2000
    const val MAX_REMOVED = 500
    /** The server takes 256 KiB at most. */
    const val MAX_SEALED = 256 * 1024
    /** A write that loses the race reads the list again and tries again this often; after that, at the next sync. */
    private const val ATTEMPTS = 3
    private const val MAX_SAFE = 9007199254740991L
    private val DRAWER = PaperDrawer.LABEL.lowercase()
    // As the server writes ids, lower case only: the workspace is part of the AAD, so another spelling opens nowhere.
    private val ID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

    private fun aad(vaultId: String): String {
        require(ID.matches(vaultId)) { "Invalid workspace ID." }
        return "jotdrop:labels:v1:$vaultId"
    }

    // JavaScript's String.trim: white space and line ends, the same set (Kotlin's trim keeps the BOM, U+FEFF).
    private fun jsSpace(char: Char): Boolean = when (char.code) {
        0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF -> true
        in 0x2000..0x200A -> true
        else -> false
    }
    private fun jsTrim(value: String) = value.trim(::jsSpace)

    // JavaScript's toISOString: always milliseconds and Z. Times in removed are compared as text on every platform, and
    // Instant.toString leaves out ".000" (then "10:00:00Z" sorts after "10:00:00.500Z", because Z comes after the dot).
    private val TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)

    /** The time for a remove or rename, written as JavaScript writes it. */
    fun now(at: Instant = Instant.now()): String = TIME.format(at)

    /** One label per key: the name without the spaces around it, in small letters (Locale.ROOT, as JavaScript's toLowerCase). */
    fun key(name: String): String = jsTrim(name).lowercase()

    /** A name the list takes: text, not empty, no control characters, at most 200 characters (without the spaces around it). */
    fun valid(name: Any?): Boolean {
        if (name !is String) return false
        val text = jsTrim(name)
        return text.isNotEmpty() && text.length <= MAX_LABEL_LENGTH && text.none { it.code <= 0x1f }
    }

    fun empty(): Map<String, Any?> = linkedMapOf("v" to VERSION, "revision" to 0L, "labels" to emptyList<String>(), "removed" to emptyMap<String, String>())

    /** A whole number that JavaScript holds exactly, or null. */
    private fun safe(value: Any?): Long? = when (value) {
        is Long -> value.takeIf { it in -MAX_SAFE..MAX_SAFE }
        is Int -> value.toLong()
        is Double -> if (value.isFinite() && value == Math.floor(value) && value >= -MAX_SAFE && value <= MAX_SAFE) value.toLong() else null
        else -> null
    }

    fun revision(list: Map<String, Any?>?): Long = safe(list?.get("revision")) ?: 0L
    fun names(list: Map<String, Any?>?): List<String> = (list?.get("labels") as? List<*>)?.filterIsInstance<String>().orEmpty()

    private fun writable(list: Map<String, Any?>) = safe(list["v"]) == VERSION
    /** A list of a later version as this version can apply its queue to it: its labels, nothing removed. */
    private fun shown(list: Map<String, Any?>): Map<String, Any?> = if (writable(list)) list else linkedMapOf("labels" to names(list), "removed" to emptyMap<String, String>())

    // Working form: the labels and the removed keys with their times, in order.
    private class State(val rest: Map<String, Any?>, val labels: MutableList<String>, val removed: LinkedHashMap<String, String>)
    private fun working(list: Map<String, Any?>): State {
        val removed = LinkedHashMap<String, String>()
        list["removed"].obj()?.forEach { (key, time) -> if (time is String) removed[key] = time }
        return State(list, names(list).toMutableList(), removed)
    }
    private fun finished(state: State): Map<String, Any?> {
        // The 500 newest; on the same time the first keys in order stay (the same on every platform: compared as text).
        val kept = state.removed.entries.sortedWith { a, b ->
            when {
                a.value < b.value -> 1
                a.value > b.value -> -1
                else -> a.key.compareTo(b.key)
            }
        }.take(MAX_REMOVED).map { it.key }.toSet()
        val result = LinkedHashMap(state.rest)
        result["labels"] = state.labels.toList()
        result["removed"] = LinkedHashMap(state.removed.filterKeys { it in kept })
        return result
    }
    private fun has(state: State, key: String) = state.labels.any { key(it) == key }

    private fun add(state: State, name: String?, hard: Boolean) {
        if (name == null || !valid(name)) return
        val key = key(name)
        if (key == DRAWER || has(state, key)) return
        if (!hard && state.removed.containsKey(key)) return
        if (state.labels.size >= MAX_LABELS) return
        state.labels.add(jsTrim(name))
        state.removed.remove(key)
    }
    private fun remove(state: State, name: String?, now: String) {
        if (name == null || !valid(name)) return
        val key = key(name)
        state.labels.removeAll { key(it) == key }
        state.removed[key] = now
    }
    private fun rename(state: State, from: String?, to: String?, now: String) {
        if (from != null && to != null && valid(from) && valid(to) && key(from) == key(to)) {
            val index = state.labels.indexOfFirst { key(it) == key(to) }
            if (index >= 0) state.labels[index] = jsTrim(to) else add(state, to, true)
            return
        }
        remove(state, from, now)
        add(state, to, true)
    }

    /** The list after these [changes], in order, at [now]. Pure: [list] and [changes] stay as they are. */
    fun apply(list: Map<String, Any?>, changes: List<LabelChange>, now: String): Map<String, Any?> {
        val state = working(list)
        for (change in changes) when (change.op) {
            "add" -> add(state, change.name, change.hard)
            "remove" -> remove(state, change.name, now)
            "rename" -> rename(state, change.name, change.to, now)
        }
        return finished(state)
    }

    /**
     * R6, after a complete and clean sync: each label on a note that the list with the queue does not have becomes a hard
     * add, except a name that a remove or rename in the queue gives up. [notes] are the labels on the device's own notes in
     * Notes and Archive; the app leaves out the trash, shared spaces and conflict copies.
     */
    fun fromNotes(list: Map<String, Any?>, queue: List<LabelChange>, notes: List<String>): List<LabelChange> {
        val known = names(apply(shown(list), queue, "")).map(::key).toMutableSet()
        val given = queue.filter { it.op == "remove" || it.op == "rename" }.mapNotNull { it.name?.let(::key) }.toSet()
        val result = mutableListOf<LabelChange>()
        for (name in notes) {
            if (!valid(name)) continue
            val key = key(name)
            if (key == DRAWER || key in known || key in given) continue
            known += key
            result += LabelChange("", "add", name, hard = true)
        }
        return result
    }

    /** What a device shows: the list with its queue applied, then the labels on its notes that are not in it. */
    fun visible(list: Map<String, Any?>, queue: List<LabelChange>, notes: List<String>): List<String> {
        val names = names(apply(shown(list), queue, "")).toMutableList()
        val keys = names.map(::key).toMutableSet()
        for (name in notes) if (keys.add(key(name))) names += name
        return names
    }

    /** The list as another device must have written it, or null. A later version only needs labels to show. */
    private fun checked(value: Any?, revision: Long): Map<String, Any?>? {
        val list = value.obj() ?: return null
        val v = safe(list["v"]) ?: return null
        if (v < 1) return null
        val own = safe(list["revision"]) ?: return null
        val labels = list["labels"] as? List<*> ?: return null
        if (own < 1 || own != revision) return null
        if (v > VERSION) return if (labels.all { it is String }) list else null
        if (labels.size > MAX_LABELS || !labels.all { it is String && valid(it) && it == jsTrim(it) && key(it) != DRAWER }) return null
        val keys = labels.map { key(it as String) }.toSet()
        if (keys.size != labels.size) return null
        val removed = list["removed"].obj() ?: return null
        if (removed.size > MAX_REMOVED || !removed.all { (key, time) -> time is String && key !in keys }) return null
        return list
    }

    /** The sealed list for the server, as text: bound to this purpose and this workspace. */
    fun seal(vaultKey: String, vaultId: String, list: Map<String, Any?>): String {
        val envelope = CloudCrypto.encrypt(vaultKey, AiJson.stringify(list).toByteArray(Charsets.UTF_8), aad(vaultId))
        return AiJson.stringify(linkedMapOf("v" to 1L, "iv" to envelope.iv, "ciphertext" to envelope.ciphertext))
    }

    /**
     * The list from a sealed blob, or null when it does not open or is not one: made for another workspace or purpose,
     * changed on the way, broken, or with another number inside than [revision], the one the server names (a server
     * must not pass an old list off as new). Never throws.
     */
    fun open(vaultKey: String, vaultId: String, sealed: Any?, revision: Any?): Map<String, Any?>? = try {
        val number = safe(revision)
        if (sealed !is String || sealed.length > MAX_SEALED || number == null) null else {
            val envelope = AiJson.parse(sealed).obj()
            val iv = envelope?.get("iv") as? String
            val ciphertext = envelope?.get("ciphertext") as? String
            if (envelope == null || safe(envelope["v"]) != 1L || iv == null || ciphertext == null) null
            else checked(AiJson.parse(String(CloudCrypto.decrypt(vaultKey, CloudEnvelope(iv, ciphertext), aad(vaultId)), Charsets.UTF_8)), number)
        }
    } catch (error: CancellationException) { throw error } catch (_: Exception) { null }

    private class Read(val list: Map<String, Any?>?, val failed: String?)

    /** The server's list, opened: a list (null when there is none), or why it cannot be used. */
    private fun fetch(server: LabelsServer, seen: Long): Read = try {
        val answer = server.read()
        val number = safe(answer["revision"])
        if (number == null || number < seen) Read(null, "refused")
        else open(server.vaultKey, server.vaultId, answer["sealed"], number)?.let { Read(it, null) } ?: Read(null, "refused")
    } catch (error: CancellationException) { throw error } catch (error: Exception) {
        // "No list" needs the server's own code: an older server answers this address with a plain 404.
        if (error is LabelsRefused && error.status == 404 && error.code == "no-labels") { if (seen > 0) Read(null, "refused") else Read(null, null) }
        else Read(null, "unavailable")
    }

    /**
     * Step 1 of the label round (5.5), right after the status at the start of a sync: when the status names another number
     * ([status], its `labels`) than the copy's, the server's list replaces the copy. A lower number than the copy's, a
     * list that does not open, or no number in the status (an older server) leave the copy as it is. Never throws.
     */
    fun pull(server: LabelsServer, copy: Map<String, Any?>?, status: Any?): LabelsPulled {
        val number = safe(status)
        val seen = revision(copy)
        if (number == null || number < 0) return LabelsPulled(copy, "unavailable")
        if (number == seen) return LabelsPulled(copy, "unchanged")
        if (number < seen) return LabelsPulled(copy, "refused")
        val read = fetch(server, seen)
        if (read.failed != null) return LabelsPulled(copy, read.failed)
        return if (read.list != null) LabelsPulled(read.list, "updated") else LabelsPulled(copy, "unchanged")
    }

    private fun same(a: Map<String, Any?>, b: Map<String, Any?>): Boolean =
        names(a) == names(b) && a["removed"].obj().orEmpty().entries.map { it.key to it.value }.sortedBy { it.first } ==
            b["removed"].obj().orEmpty().entries.map { it.key to it.value }.sortedBy { it.first }

    /**
     * Step 3 of the label round (5.5), only after a complete and clean sync: R6 for [notes], the [queue] applied to the
     * copy, and the list written under the copy's number. On a 409 the list is read again and only the queue applied
     * again: R6 runs in the first attempt only, because the list read then is newer than the notes, and a label deleted
     * elsewhere must not come back from them. Only the entries in [LabelsPushed.done] leave the queue; whatever the user did
     * meanwhile stays. Never throws: a failing label round never stops the sync of notes.
     */
    fun push(server: LabelsServer, copy: Map<String, Any?>?, queue: List<LabelChange>, notes: List<String>, now: String): LabelsPushed {
        var base = copy
        repeat(ATTEMPTS) { attempt ->
            val current = base ?: empty()
            if (!writable(current)) return LabelsPushed(base, emptyList(), "later-version")
            val next = apply(current, if (attempt == 0) queue + fromNotes(current, queue, notes) else queue, now)
            if (same(current, next)) return LabelsPushed(base, queue.map { it.id }, "unchanged")
            try {
                val revision = revision(current) + 1
                val saved = LinkedHashMap(next).also { it["revision"] = revision }
                val answer = server.write(revision(current), seal(server.vaultKey, server.vaultId, saved))
                if (safe(answer["revision"]) != revision) return LabelsPushed(base, emptyList(), "failed")
                return LabelsPushed(saved, queue.map { it.id }, "saved")
            } catch (error: CancellationException) { throw error } catch (error: Exception) {
                if (error !is LabelsRefused || error.status != 409 || error.code != "labels-changed") return LabelsPushed(base, emptyList(), "failed")
                val read = fetch(server, revision(current))
                if (read.failed != null || read.list == null) return LabelsPushed(base, emptyList(), "failed")
                base = read.list
            }
        }
        return LabelsPushed(base, emptyList(), "failed")
    }

    // This device's state (LabelList.kt keeps it per cloud).

    private fun newId() = java.util.UUID.randomUUID().toString()

    /** The first time a device has a state for a cloud (5.7): the labels it had go in soft, so one deleted elsewhere stays deleted. */
    fun start(register: List<String>, id: () -> String = ::newId): LabelState =
        LabelState(null, register.filter(::valid).map { LabelChange(id(), "add", it) })

    /** The labels of the list as this device has it: the copy with the queue applied. The register on the phone follows it. */
    fun listed(state: LabelState): List<String> = visible(state.copy ?: empty(), state.queue, emptyList())

    /**
     * R2: labels that left a note (unticked, thrown away, moved out of the notes) stay, as soft adds (5.4), only for a name
     * the list does not have yet. The Paper drawer itself is built in, and a name the list does not take stays on its notes.
     */
    fun keeping(state: LabelState, left: List<String>, id: () -> String = ::newId): List<LabelChange> {
        val known = listed(state).map(::key).toMutableSet().also { it += DRAWER }
        return left.filter { valid(it) && known.add(key(it)) }.map { LabelChange(id(), "add", it) }
    }

    /** Step 3 sends only the changes made before the sync began ([ids], taken at its start): the notes they changed went up in it. */
    fun asked(queue: List<LabelChange>, ids: Set<String>): List<LabelChange> = queue.filter { it.id in ids }

    /** The queue as it is now, after a push: only the changes in [done] leave it; what the person did meanwhile stays. */
    fun settled(queue: List<LabelChange>, done: List<String>): List<LabelChange> = done.toSet().let { sent -> queue.filter { it.id !in sent } }

    private fun given(queue: List<LabelChange>) = queue.filter { it.op == "remove" || it.op == "rename" }.mapNotNull { it.name?.let(::key) }.toSet()

    /** R6 reads a note again only when one of its [labels] can still go into the list (V2 of PR #222: not every paper at every sync). */
    fun worthReading(state: LabelState, labels: List<String>): Boolean {
        val known = listed(state).map(::key).toSet() + given(state.queue) + DRAWER
        return labels.any { valid(it) && key(it) !in known }
    }

    /** A name a remove or rename in the queue gives up does not count for R6, also when that change goes up in a later sync. */
    fun ungiven(queue: List<LabelChange>, names: List<String>): List<String> = given(queue).let { gone -> names.filter { key(it) !in gone } }

    /** The state as text, for the phone's sealed storage: the copy exactly as read (fields this version does not know stay). */
    fun writeState(state: LabelState): String = AiJson.stringify(linkedMapOf("copy" to state.copy, "queue" to state.queue.map { change ->
        linkedMapOf<String, Any?>("id" to change.id, "op" to change.op, "name" to change.name).also { if (change.to != null) it["to"] = change.to; if (change.hard) it["hard"] = true }
    }))

    fun readState(text: String): LabelState {
        val value = requireNotNull(AiJson.parse(text).obj()) { "Invalid label state" }
        val queue = requireNotNull(value["queue"] as? List<*>) { "Invalid label state" }.map {
            val item = requireNotNull(it.obj()) { "Invalid label state" }
            LabelChange(item["id"] as String, item["op"] as String, item["name"] as? String, item["to"] as? String, item["hard"] == true)
        }
        return LabelState(value["copy"]?.let { requireNotNull(it.obj()) { "Invalid label state" } }, queue)
    }
}
