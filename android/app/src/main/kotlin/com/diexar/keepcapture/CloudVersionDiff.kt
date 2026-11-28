package com.diexar.keepcapture

/** What changed between two versions of a note, the same way as cloud/shared/diff.mjs. Runs here: the server cannot read notes. */
object CloudVersionDiff {
    enum class Kind { SAME, ADDED, REMOVED, GAP }
    data class Line(val kind: Kind, val text: String = "", val count: Int = 0)

    private const val MAX_CELLS = 4_000_000L

    /** Null when a note is too long to compare on a phone. */
    fun lines(before: String, after: String): List<Line>? {
        val a = before.replace("\r\n", "\n").split('\n')
        val b = after.replace("\r\n", "\n").split('\n')
        var start = 0
        while (start < a.size && start < b.size && a[start] == b[start]) start++
        var endA = a.size
        var endB = b.size
        while (endA > start && endB > start && a[endA - 1] == b[endB - 1]) { endA--; endB-- }
        val rows = endA - start
        val columns = endB - start
        if ((rows + 1L) * (columns + 1L) > MAX_CELLS) return null
        val width = columns + 1
        val lengths = IntArray((rows + 1) * width)
        for (row in rows - 1 downTo 0) for (column in columns - 1 downTo 0) {
            lengths[row * width + column] = if (a[start + row] == b[start + column]) lengths[(row + 1) * width + column + 1] + 1
            else maxOf(lengths[(row + 1) * width + column], lengths[row * width + column + 1])
        }
        val out = a.take(start).mapTo(mutableListOf()) { Line(Kind.SAME, it) }
        var row = 0
        var column = 0
        while (row < rows || column < columns) {
            if (row < rows && column < columns && a[start + row] == b[start + column]) {
                out += Line(Kind.SAME, a[start + row]); row++; column++
            } else if (row < rows && (column == columns || lengths[(row + 1) * width + column] >= lengths[row * width + column + 1])) {
                out += Line(Kind.REMOVED, a[start + row]); row++
            } else {
                out += Line(Kind.ADDED, b[start + column]); column++
            }
        }
        a.drop(endA).mapTo(out) { Line(Kind.SAME, it) }
        return out
    }

    /** A line of one of two versions shown under each other. [differs]: the other version does not have it. [gap] above zero: that many lines, the same in both, folded away from line [at]. */
    data class Shown(val text: String = "", val differs: Boolean = false, val gap: Int = 0, val at: Int = 0)

    /** A stretch that is the same in both versions folds when it is longer than this, down to [SIDE_KEEP] lines at each end. */
    const val SIDE_FOLD = 8
    const val SIDE_KEEP = 2

    /**
     * One of the two versions of [lines] (`lines(first, second)`), whole and in its own order, for a note changed in
     * two places: the lines the other version does not have are marked, and a long stretch both have folds until its
     * place is in [open].
     */
    fun side(lines: List<Line>, second: Boolean, open: Set<Int> = emptySet()): List<Shown> {
        val own = lines.filter { it.kind == Kind.SAME || it.kind == (if (second) Kind.ADDED else Kind.REMOVED) }
        val out = mutableListOf<Shown>()
        var index = 0
        while (index < own.size) {
            if (own[index].kind != Kind.SAME) { out += Shown(own[index].text, differs = true); index++; continue }
            var end = index
            while (end < own.size && own[end].kind == Kind.SAME) end++
            val same = own.subList(index, end).map { Shown(it.text) }
            if (same.size <= SIDE_FOLD || index in open) out += same
            else { out += same.take(SIDE_KEEP); out += Shown(gap = same.size - 2 * SIDE_KEEP, at = index); out += same.takeLast(SIDE_KEEP) }
            index = end
        }
        return out
    }

    /** Keeps a few lines around each change and folds the rest. */
    fun fold(lines: List<Line>, around: Int = 2): List<Line> {
        val keep = HashSet<Int>()
        lines.forEachIndexed { index, line -> if (line.kind != Kind.SAME) for (near in index - around..index + around) keep += near }
        val folded = mutableListOf<Line>()
        var gap = 0
        lines.forEachIndexed { index, line ->
            if (index in keep) {
                if (gap > 0) folded += Line(Kind.GAP, count = gap)
                gap = 0
                folded += line
            } else gap++
        }
        if (gap > 0) folded += Line(Kind.GAP, count = gap)
        return folded
    }
}
