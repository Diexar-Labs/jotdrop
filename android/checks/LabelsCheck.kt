package com.diexar.keepcapture

import java.io.File
import java.util.Base64

// Labels that stay: CloudLabels.kt against cloud/shared/label-vectors.json, the lists JavaScript sealed, and the label
// round against a server of its own (run through npm run check:labels-android).

private var checks = 0
private fun expect(condition: Boolean, what: () -> String) {
    checks++
    if (!condition) throw AssertionError(what())
}
private fun text(value: String) = String(Base64.getDecoder().decode(value), Charsets.UTF_8)
private fun encoded(value: String) = Base64.getEncoder().encodeToString(value.toByteArray(Charsets.UTF_8))
private fun copyOf(value: Map<String, Any?>): Map<String, Any?> = AiJson.parse(AiJson.stringify(value)).obj()!!
private fun change(value: Any?, index: Int): LabelChange {
    val item = value.obj()!!
    return LabelChange("q$index", item["op"] as String, item["name"] as? String, item["to"] as? String, item["hard"] == true)
}

/** A server as cloud/server.mjs answers /labels: a number, a sealed blob, 409 on an old number, 404 no-labels without one. */
private class FakeServer(override val vaultKey: String, override val vaultId: String) : LabelsServer {
    var revision = 0L
    var sealed = ""
    var reads = 0
    var writes = 0
    /** Before the next write: this other device's list goes in first (the write then loses the race). */
    val before = ArrayDeque<Map<String, Any?>>()
    var failRead: Exception? = null
    var failWrite: Exception? = null
    var answer: ((Long) -> Map<String, Any?>)? = null
    fun store(list: Map<String, Any?>) {
        revision++
        sealed = CloudLabels.seal(vaultKey, vaultId, LinkedHashMap(list).also { it["revision"] = revision })
    }
    fun list(): Map<String, Any?>? = CloudLabels.open(vaultKey, vaultId, sealed, revision)
    override fun read(): Map<String, Any?> {
        reads++
        failRead?.let { throw it }
        if (revision == 0L) throw LabelsRefused(404, "no-labels")
        return linkedMapOf("revision" to revision, "sealed" to sealed)
    }
    override fun write(baseRevision: Long, sealed: String): Map<String, Any?> {
        writes++
        before.removeFirstOrNull()?.let(::store)
        failWrite?.let { throw it }
        if (baseRevision != revision) throw LabelsRefused(409, "labels-changed")
        answer?.let { return it(revision + 1) }
        revision++
        this.sealed = sealed
        return linkedMapOf("revision" to revision)
    }
}

private fun labelsOf(list: Map<String, Any?>?) = (list?.get("labels") as? List<*>)?.map { it as String }
private fun list(labels: List<String>, removed: Map<String, String> = emptyMap(), revision: Long = 1): Map<String, Any?> =
    linkedMapOf("v" to 1L, "revision" to revision, "labels" to labels, "removed" to removed)

private fun vectors(path: String) {
    val vectors = AiJson.parse(File(path).readText()).obj()!!
    val now = vectors["now"] as String
    for (item in vectors.items("keys")) {
        val case = item.obj()!!
        expect(CloudLabels.key(case["name"] as String) == case["key"]) { "key of ${case["name"]}: ${CloudLabels.key(case["name"] as String)}" }
    }
    for (item in vectors.items("valid")) {
        val case = item.obj()!!
        expect(CloudLabels.valid(case["name"]) == case["valid"]) { "valid: ${case["name"].toString().take(40)}" }
    }
    var cases = 0
    for (item in vectors.items("cases")) {
        val case = item.obj()!!
        val name = case["name"] as String
        val list = LinkedHashMap<String, Any?>().apply { put("v", 1L); put("revision", 1L); putAll(case.child("list")!!) }
        val before = copyOf(list)
        val queue = case.items("queue").mapIndexed { index, value -> change(value, index) }
        val notes = case.items("notes").map { it as String }
        val result = CloudLabels.apply(list, queue + CloudLabels.fromNotes(list, queue, notes), now)
        expect(result.filterKeys { it != "v" && it != "revision" } == case.child("expect")) { "vector: $name\n  got ${AiJson.stringify(result)}" }
        expect(list == before) { "pure: $name" }
        val keys = labelsOf(result)!!.map(CloudLabels::key)
        val removed = result["removed"].obj()!!
        expect(keys.none(removed::containsKey)) { "a key in labels and removed: $name" }
        expect(keys.toSet().size == keys.size) { "one label per key: $name" }
        case["visible"]?.let { visible ->
            expect(CloudLabels.visible(list, queue, notes) == visible) { "visible: $name: ${CloudLabels.visible(list, queue, notes)}" }
        }
        cases++
    }
    expect(cases == vectors.items("cases").size && cases >= 47) { "every case played" }
    expect(CloudLabels.apply(list(listOf("Books"), mapOf("trips" to "2026-12-01T09:00:00.000Z")), emptyList(), now) == list(listOf("Books"), mapOf("trips" to "2026-12-01T09:00:00.000Z"))) { "no changes: the same list" }
    // Times as JavaScript writes them: a time of this phone and one of the web app in the same second sort right.
    expect(CloudLabels.now(java.time.Instant.parse("2026-12-20T10:00:00Z")) == "2026-12-20T10:00:00.000Z") { "now: .000 stays" }
    expect(CloudLabels.now(java.time.Instant.ofEpochSecond(1797760800, 123456789)) == "2026-12-20T10:00:00.123Z") { "now: milliseconds only: ${CloudLabels.now(java.time.Instant.ofEpochSecond(1797760800, 123456789))}" }
    expect(Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$").matches(CloudLabels.now())) { "now: the form of toISOString: ${CloudLabels.now()}" }
    val full = (0 until 500).associate { "old $it" to "2026-12-20T10:00:00.500Z" }
    val older = CloudLabels.apply(list(emptyList(), full), listOf(LabelChange("t", "remove", "Garden")), CloudLabels.now(java.time.Instant.parse("2026-12-20T10:00:00Z")))
    expect(older["removed"].obj()!!.size == 500 && !older["removed"].obj()!!.containsKey("garden")) { "now: a remove half a second older than the web app's 500 is the one that goes" }
    expect(CloudLabels.empty() == linkedMapOf("v" to 1L, "revision" to 0L, "labels" to emptyList<String>(), "removed" to emptyMap<String, String>())) { "the empty list" }
}

private fun sealing(input: String, output: String) {
    var key = ""
    var vaultId = ""
    for (line in File(input).readLines().filter { it.isNotEmpty() }) {
        val (why, vaultKey, workspace, revision, sealed, expected) = line.split('\t').let { Six(it[0], it[1], it[2], it[3], it[4], it[5]) }
        val opened = CloudLabels.open(vaultKey, workspace, text(sealed), revision.toLong())
        if (expected == "-") expect(opened == null) { "refuses: ${text(why)}" }
        else expect(opened == AiJson.parse(text(expected))) { "opens: ${text(why)}: ${opened?.let(AiJson::stringify)}" }
        key = vaultKey
        if (vaultId.isEmpty() && workspace.all { !it.isUpperCase() }) vaultId = workspace
    }
    // What Android seals: JavaScript must open each to the same list (scripts/check-labels-android.mjs reads this).
    val lists = listOf(
        "a list" to list(listOf("Garden", "İzmir", "ΟΔΟΣ", "Paper drawer/Work"), mapOf("trips" to "2026-12-01T09:00:00.000Z"), 2),
        "fields this version does not know" to LinkedHashMap(list(listOf("Books"), revision = 7)).apply { put("colors", linkedMapOf("books" to "blue", "n" to 2.5, "on" to true, "none" to null, "deep" to listOf(1L, linkedMapOf("x" to "y")))) },
        "an empty list" to list(emptyList(), revision = 1),
    )
    File(output).writeText(lists.joinToString("\n") { (why, value) ->
        val sealed = CloudLabels.seal(key, vaultId, value)
        expect(CloudLabels.open(key, vaultId, sealed, value["revision"]) == value) { "opens its own: $why" }
        expect(CloudLabels.open(key, vaultId, sealed, (value["revision"] as Long) + 1) == null) { "another number: $why" }
        listOf(encoded(why), key, vaultId, value["revision"].toString(), encoded(sealed), encoded(AiJson.stringify(value))).joinToString("\t")
    })
    expect(runCatching { CloudLabels.seal(key, vaultId.uppercase(), lists[0].second) }.isFailure) { "a workspace in capitals is refused when sealing" }
}
private data class Six(val a: String, val b: String, val c: String, val d: String, val e: String, val f: String)

private fun round(key: String, vaultId: String) {
    val now = "2026-12-20T10:00:00.000Z"
    fun server() = FakeServer(key, vaultId)
    // Step 1: when the status names another number, the server's list replaces the copy.
    run {
        val s = server()
        s.store(list(listOf("Garden")))
        for (bad in listOf(null, "1", -1L, 1.5, 9007199254740992.0, true)) {
            val pulled = CloudLabels.pull(s, null, bad)
            expect(pulled.outcome == "unavailable" && pulled.copy == null && s.reads == 0) { "pull: no usable number in the status ($bad)" }
        }
        val copy = CloudLabels.pull(s, null, 1L)
        expect(copy.outcome == "updated" && labelsOf(copy.copy) == listOf("Garden")) { "pull: a new list" }
        expect(CloudLabels.pull(s, copy.copy, 1L).let { it.outcome == "unchanged" && it.copy === copy.copy } && s.reads == 1) { "pull: the same number reads nothing" }
        expect(CloudLabels.pull(s, copy.copy, 1.0).outcome == "unchanged") { "pull: 1.0 is 1" }
        expect(CloudLabels.pull(s, list(listOf("X"), revision = 2), 1L).let { it.outcome == "refused" && labelsOf(it.copy) == listOf("X") }) { "pull: a lower number than the copy's is refused" }
        s.store(list(listOf("Garden", "Books")))
        val wrong = CloudLabels.pull(s, copy.copy, 3L)
        expect(wrong.outcome == "updated" && labelsOf(wrong.copy) == listOf("Garden", "Books")) { "pull: the number the server gives counts, not the status's" }
    }
    run {
        val s = server()
        expect(CloudLabels.pull(s, null, 1L).let { it.outcome == "unchanged" && it.copy == null }) { "pull: no list yet (no-labels) keeps no copy" }
        expect(CloudLabels.pull(s, list(listOf("X"), revision = 1), 2L).outcome == "refused") { "pull: no-labels after a list was seen is refused" }
        s.failRead = LabelsRefused(404, null)
        expect(CloudLabels.pull(s, null, 1L).outcome == "unavailable") { "pull: a plain 404 is an older server" }
        s.failRead = java.io.IOException("offline")
        expect(CloudLabels.pull(s, null, 1L).outcome == "unavailable") { "pull: offline" }
        s.failRead = RuntimeException("anything")
        expect(CloudLabels.pull(s, null, 1L).outcome == "unavailable") { "pull: never throws" }
    }
    run {
        val s = server()
        s.store(list(listOf("Garden")))
        s.sealed = CloudLabels.seal(key, vaultId, list(listOf("Garden"), revision = 5))
        expect(CloudLabels.pull(s, null, 1L).outcome == "refused") { "pull: another number inside than the server names" }
        s.sealed = CloudLabels.seal(key, "00000000-0000-4000-8000-0000000000cc", list(listOf("Garden"), revision = 1))
        expect(CloudLabels.pull(s, null, 1L).outcome == "refused") { "pull: a list of another workspace" }
    }
    // Step 3: R6, the queue, and the list written under the copy's number.
    run {
        val s = server()
        val nothing = CloudLabels.push(s, null, emptyList(), emptyList(), now)
        expect(nothing.outcome == "unchanged" && nothing.done.isEmpty() && s.writes == 0) { "push: nothing to say writes nothing" }
        val queue = listOf(LabelChange("a", "add", "Garden", hard = true), LabelChange("b", "add", "Books", hard = false))
        val first = CloudLabels.push(s, null, queue, listOf("Trips", "Paper drawer", "Garden"), now)
        expect(first.outcome == "saved" && first.done == listOf("a", "b")) { "push: saved, both queue entries done" }
        expect(labelsOf(first.copy) == listOf("Garden", "Books", "Trips") && first.copy!!["revision"] == 1L) { "push: queue, then R6 (${labelsOf(first.copy)})" }
        expect(labelsOf(s.list()) == listOf("Garden", "Books", "Trips")) { "push: the server has it" }
        val again = CloudLabels.push(s, first.copy, listOf(LabelChange("c", "add", "garden", hard = true)), listOf("Trips"), now)
        expect(again.outcome == "unchanged" && again.done == listOf("c") && s.writes == 1) { "push: a change that changes nothing leaves the queue, unsent" }
        val removed = CloudLabels.push(s, first.copy, listOf(LabelChange("d", "remove", "Trips")), listOf("Trips"), now)
        expect(removed.outcome == "saved" && labelsOf(removed.copy) == listOf("Garden", "Books") && removed.copy!!.child("removed")!!["trips"] == now) { "push: a remove in the queue beats R6" }
    }
    run {
        // The 409 case of 15 Dec: another device deleted Garden and wrote its list first. This device still has Garden
        // on its notes; after the 409 only the queue is applied again, so Garden does not come back.
        val s = server()
        s.store(list(listOf("Garden", "Books")))
        val copy = CloudLabels.pull(s, null, 1L).copy
        s.before.addLast(LinkedHashMap(list(listOf("Books"), mapOf("garden" to "2026-12-19T10:00:00.000Z"))))
        val pushed = CloudLabels.push(s, copy, listOf(LabelChange("e", "add", "Trips", hard = true)), listOf("Garden", "Books", "Old"), now)
        expect(pushed.outcome == "saved" && labelsOf(pushed.copy) == listOf("Books", "Trips") && pushed.done == listOf("e")) { "push: after a 409 only the queue (${labelsOf(pushed.copy)})" }
        expect(s.writes == 2 && s.reads == 2 && pushed.copy!!["revision"] == 3L) { "push: read again and written once more" }
        val next = CloudLabels.push(s, pushed.copy, emptyList(), listOf("Books", "Old"), now)
        expect(next.outcome == "saved" && labelsOf(next.copy) == listOf("Books", "Trips", "Old")) { "push: R6 at the next sync" }
    }
    run {
        val s = server()
        s.store(list(listOf("Garden")))
        val copy = CloudLabels.pull(s, null, 1L).copy
        repeat(3) { s.before.addLast(list(listOf("Garden", "N$it"))) }
        val lost = CloudLabels.push(s, copy, listOf(LabelChange("f", "add", "Trips", hard = true)), emptyList(), now)
        expect(lost.outcome == "failed" && lost.done.isEmpty() && labelsOf(lost.copy) == listOf("Garden", "N2")) { "push: three lost races fail, with the list read last (${labelsOf(lost.copy)})" }
    }
    run {
        val s = server()
        val queue = listOf(LabelChange("g", "add", "Garden", hard = true))
        s.failWrite = LabelsRefused(500, null)
        expect(CloudLabels.push(s, null, queue, emptyList(), now).let { it.outcome == "failed" && it.copy == null && it.done.isEmpty() }) { "push: a refused write keeps copy and queue" }
        s.failWrite = java.io.IOException("offline")
        expect(CloudLabels.push(s, null, queue, emptyList(), now).outcome == "failed") { "push: offline" }
        s.failWrite = LabelsRefused(409, "something-else")
        expect(CloudLabels.push(s, null, queue, emptyList(), now).outcome == "failed") { "push: a 409 with another code" }
        s.failWrite = null
        s.answer = { linkedMapOf("revision" to it + 1) }
        expect(CloudLabels.push(s, null, queue, emptyList(), now).let { it.outcome == "failed" && it.done.isEmpty() }) { "push: another number in the answer" }
        s.answer = null
        s.before.addLast(list(listOf("Books")))
        s.failRead = java.io.IOException("offline")
        expect(CloudLabels.push(s, null, queue, emptyList(), now).outcome == "failed") { "push: a 409 and the list cannot be read" }
    }
    run {
        val s = server()
        val later = linkedMapOf<String, Any?>("v" to 2L, "revision" to 4L, "labels" to listOf("Garden", "Books"))
        val pushed = CloudLabels.push(s, later, listOf(LabelChange("h", "add", "Trips", hard = true)), listOf("Old"), now)
        expect(pushed.outcome == "later-version" && pushed.copy === later && pushed.done.isEmpty() && s.writes == 0) { "push: a later version is never written" }
        expect(CloudLabels.visible(later, listOf(LabelChange("h", "add", "Trips", hard = true)), listOf("Old")) == listOf("Garden", "Books", "Trips", "Old")) { "a later version is shown with the queue and the notes" }
        expect(CloudLabels.fromNotes(later, emptyList(), listOf("Garden", "Old")) == listOf(LabelChange("", "add", "Old", hard = true))) { "R6 knows a later version's labels" }
    }
}

/** The phone's own state (LabelList.kt): the start, keeping, the queue around a sync, and the state as text. */
private fun device(key: String, vaultId: String) {
    val now = "2026-12-20T10:00:00.000Z"
    var next = 0
    val id = { "id${next++}" }
    // 5.7: the register goes in soft, once; what is not a label of the list stays out.
    val started = CloudLabels.start(listOf("Garden", " Books ", "Paper drawer", "", "garden", "x\u0001"), id)
    expect(started.copy == null && started.queue.all { it.op == "add" && !it.hard } && started.queue.map { it.id }.toSet().size == started.queue.size) { "start: soft adds with their own ids" }
    expect(CloudLabels.listed(started) == listOf("Garden", "Books")) { "start: the register as a list (${CloudLabels.listed(started)})" }
    val deleted = list(listOf("Books"), mapOf("garden" to "2026-12-19T10:00:00.000Z"))
    expect(CloudLabels.listed(LabelState(deleted, started.queue)) == listOf("Books")) { "start: a label deleted elsewhere does not come back from the register" }
    // R2: only what the list does not have, never the Paper drawer itself, and soft.
    val state = LabelState(list(listOf("Garden")), listOf(LabelChange("q", "add", "Books", hard = true)))
    val kept = CloudLabels.keeping(state, listOf("garden", "Books", "Trips", "Paper drawer", "x\u0001", "trips", "y".repeat(201)), id)
    expect(kept.map { it.name } == listOf("Trips") && kept.all { it.op == "add" && !it.hard && it.id.isNotEmpty() }) { "keeping: one soft add for Trips (${kept.map { it.name }})" }
    expect(CloudLabels.keeping(state, listOf("Garden", "Paper drawer"), id).isEmpty()) { "keeping: nothing new, nothing kept" }
    val away = LabelState(list(listOf("Garden"), mapOf("trips" to now)), emptyList())
    expect(CloudLabels.listed(LabelState(away.copy, CloudLabels.keeping(away, listOf("Trips"), id))) == listOf("Garden")) { "keeping: a label deleted elsewhere stays deleted" }
    // What R6 reads again, and what it may not bring back.
    val given = LabelState(list(listOf("Garden")), listOf(LabelChange("r", "remove", "Old"), LabelChange("s", "rename", "Was", "Now")))
    expect(!CloudLabels.worthReading(given, listOf("Garden", "Paper drawer", "y".repeat(201), "old", "was", "now"))) { "worthReading: nothing to add" }
    expect(CloudLabels.worthReading(given, listOf("Garden", "Trips"))) { "worthReading: a label the list does not have" }
    expect(CloudLabels.ungiven(given.queue, listOf("Trips", "old", "Was", "Garden")) == listOf("Trips", "Garden")) { "ungiven: names a delete or rename gives up" }
    // The queue around one sync: a change made while it runs waits; only what was sent leaves.
    run {
        val s = FakeServer(key, vaultId)
        val queue = listOf(LabelChange("a", "add", "Garden", hard = true), LabelChange("b", "remove", "Old"))
        val asked = queue.map { it.id }.toSet()
        val live = queue + LabelChange("c", "add", "Later", hard = true)
        val pushed = CloudLabels.push(s, null, CloudLabels.asked(live, asked), emptyList(), now)
        expect(pushed.outcome == "saved" && labelsOf(s.list()) == listOf("Garden")) { "asked: only the changes from before the sync went up (${labelsOf(s.list())})" }
        val left = CloudLabels.settled(live, pushed.done)
        expect(left.map { it.id } == listOf("c")) { "settled: what the person did meanwhile stays (${left.map { it.id }})" }
        expect(CloudLabels.listed(LabelState(pushed.copy, left)) == listOf("Garden", "Later")) { "settled: shown with the copy" }
        expect(CloudLabels.settled(live, emptyList()) == live) { "settled: nothing sent, nothing leaves" }
    }
    // The state as text: the copy exactly as read, also fields this version does not know.
    run {
        val copy = AiJson.parse("""{"v":1,"revision":7,"labels":["Garden"],"removed":{"old":"2026-12-19T10:00:00.000Z"},"order":[1,2.5,"x",null],"more":{"a":true}}""").obj()!!
        val queue = listOf(LabelChange("a", "rename", "Old", "New"), LabelChange("b", "add", "Trips", hard = true), LabelChange("c", "add", "Soft"))
        val text = CloudLabels.writeState(LabelState(copy, queue))
        val back = CloudLabels.readState(text)
        expect(AiJson.stringify(back.copy) == AiJson.stringify(copy) && back.queue == queue) { "state: back as it went in ($text)" }
        expect(CloudLabels.writeState(back) == text) { "state: written the same twice" }
        expect(CloudLabels.readState(CloudLabels.writeState(LabelState(null, emptyList()))).let { it.copy == null && it.queue.isEmpty() }) { "state: no copy yet" }
        expect(runCatching { CloudLabels.readState("""{"copy":[],"queue":[]}""") }.isFailure && runCatching { CloudLabels.readState("{}") }.isFailure) { "state: a broken state is refused" }
    }
}

fun main(args: Array<String>) {
    vectors(System.getenv("JOTDROP_LABELS_VECTORS") ?: error("Run through npm run check:labels-android"))
    sealing(System.getenv("JOTDROP_LABELS_INPUT")!!, System.getenv("JOTDROP_LABELS_OUTPUT")!!)
    val first = File(System.getenv("JOTDROP_LABELS_INPUT")!!).readLines().first().split('\t')
    round(first[1], first[2])
    device(first[1], first[2])
    println("CloudLabels.kt: $checks checks passed (vectors, sealing, label round, the phone's state).")
}
