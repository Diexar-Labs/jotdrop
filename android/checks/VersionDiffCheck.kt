package com.diexar.keepcapture

import com.diexar.keepcapture.CloudVersionDiff.Kind

// The same cases as cloud/shared/diff.test.mjs, so the website and the app show the same difference.
private fun kinds(lines: List<CloudVersionDiff.Line>?) = lines!!.map { "${it.kind.name.first().lowercase()}:${it.text}" }

fun main() {
    check(kinds(CloudVersionDiff.lines("milk\nbread\neggs", "milk\nbutter\neggs")) == listOf("s:milk", "r:bread", "a:butter", "s:eggs"))
    check(kinds(CloudVersionDiff.lines("one", "zero\none\ntwo")) == listOf("a:zero", "s:one", "a:two"))
    check(kinds(CloudVersionDiff.lines("zero\none\ntwo", "one")) == listOf("r:zero", "s:one", "r:two"))
    check(CloudVersionDiff.lines("a\nb", "a\r\nb")!!.all { it.kind == Kind.SAME })
    check(kinds(CloudVersionDiff.lines("", "a")) == listOf("r:", "a:a"))

    fun many(prefix: String) = (0 until 3000).joinToString("\n") { "$prefix$it" }
    check(CloudVersionDiff.lines(many("a"), many("b")) == null)
    check(CloudVersionDiff.lines(many("a"), many("a") + "\nextra") != null)

    val before = (0 until 20).joinToString("\n") { "line $it" }
    val folded = CloudVersionDiff.fold(CloudVersionDiff.lines(before, before.replace("line 10", "changed"))!!)
    check(folded.map { it.kind } == listOf(Kind.GAP, Kind.SAME, Kind.SAME, Kind.REMOVED, Kind.ADDED, Kind.SAME, Kind.SAME, Kind.GAP))
    check(folded[0].count == 8 && folded[7].count == 7)
    check(CloudVersionDiff.fold(CloudVersionDiff.lines("a\nb", "a\nb")!!) == listOf(CloudVersionDiff.Line(Kind.GAP, count = 2)))

    // Two versions under each other (a note changed in two places): each whole and in its own order, what the other
    // does not have marked, and only a long stretch both have folded.
    fun shown(lines: List<CloudVersionDiff.Shown>) = lines.map { if (it.gap > 0) "gap ${it.gap}@${it.at}" else (if (it.differs) "!" else " ") + it.text }
    val shopping = CloudVersionDiff.lines("milk\nbread\neggs", "milk\nbutter\neggs\ntea")!!
    check(shown(CloudVersionDiff.side(shopping, second = false)) == listOf(" milk", "!bread", " eggs"))
    check(shown(CloudVersionDiff.side(shopping, second = true)) == listOf(" milk", "!butter", " eggs", "!tea"))
    val long = CloudVersionDiff.lines(before, before.replace("line 10", "changed"))!!
    check(shown(CloudVersionDiff.side(long, second = false)) == listOf(" line 0", " line 1", "gap 6@0", " line 8", " line 9", "!line 10", " line 11", " line 12", "gap 5@11", " line 18", " line 19"))
    check(shown(CloudVersionDiff.side(long, second = true))[5] == "!changed")
    // A tapped stretch opens; the other stays folded. Nothing is ever left out: the lines and the folded counts add up to the version.
    val opened = CloudVersionDiff.side(long, second = false, open = setOf(0))
    check(shown(opened).take(11) == (0..9).map { " line $it" } + "!line 10" && opened.count { it.gap > 0 } == 1)
    for (open in listOf(emptySet(), setOf(0), setOf(0, 11))) check(CloudVersionDiff.side(long, false, open).sumOf { if (it.gap > 0) it.gap else 1 } == 20)
    // A stretch of exactly the limit stays whole, one more folds.
    fun same(count: Int) = (0 until count).joinToString("\n") { "s$it" }
    check(CloudVersionDiff.side(CloudVersionDiff.lines(same(CloudVersionDiff.SIDE_FOLD) + "\nx", same(CloudVersionDiff.SIDE_FOLD) + "\ny")!!, false).none { it.gap > 0 })
    check(CloudVersionDiff.side(CloudVersionDiff.lines(same(CloudVersionDiff.SIDE_FOLD + 1) + "\nx", same(CloudVersionDiff.SIDE_FOLD + 1) + "\ny")!!, false).single { it.gap > 0 }.gap == CloudVersionDiff.SIDE_FOLD + 1 - 2 * CloudVersionDiff.SIDE_KEEP)
    println("Version compare checks passed")
}
