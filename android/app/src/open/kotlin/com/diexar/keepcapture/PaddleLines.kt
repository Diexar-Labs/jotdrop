package com.diexar.keepcapture

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * The arithmetic around PaddleOCR's two models, without anything from Android: from the finder's map of "here is
 * text" to a box per line, from the reader's scores to letters, and from separate lines to text in reading order.
 * Follows what PaddleOCR and RapidOCR (both Apache 2.0) do, with their thresholds.
 */
internal object PaddleLines {
    private const val TEXT = 0.3f        // a point of the map counts as text from here
    private const val SURE = 0.5f        // a box, and later a line, needs this on average
    private const val GROW = 1.6f        // the map marks the heart of a line; the box is made this much roomier
    private const val MOST_BOXES = 1000

    /** One line of text on the photo. [corners] is x, y of top left, top right, bottom right and bottom left. */
    class Line(val text: String, val score: Float, val corners: FloatArray)

    /** The boxes on a [width] x [height] map, in the measure of a photo of [photoWidth] x [photoHeight]. */
    fun boxes(map: FloatArray, width: Int, height: Int, photoWidth: Int, photoHeight: Int): List<FloatArray> {
        val seen = BooleanArray(width * height)
        val queue = IntArray(width * height)
        val left = IntArray(height)
        val right = IntArray(height)
        val found = ArrayList<FloatArray>()
        for (start in map.indices) {
            if (seen[start] || map[start] <= TEXT) continue
            // One blob: every text point that touches another one, also diagonally. Its outermost points per row are enough.
            var top = start / width
            var bottom = top
            left[top] = start % width
            right[top] = left[top]
            seen[start] = true
            queue[0] = start
            var next = 0
            var end = 1
            while (next < end) {
                val at = queue[next++]
                val x = at % width
                val y = at / width
                for (ny in max(0, y - 1)..min(height - 1, y + 1)) for (nx in max(0, x - 1)..min(width - 1, x + 1)) {
                    val to = ny * width + nx
                    if (seen[to] || map[to] <= TEXT) continue
                    seen[to] = true
                    queue[end++] = to
                    if (ny > bottom) { bottom = ny; left[ny] = nx; right[ny] = nx }
                    else if (ny < top) { top = ny; left[ny] = nx; right[ny] = nx }
                    else { if (nx < left[ny]) left[ny] = nx; if (nx > right[ny]) right[ny] = nx }
                }
            }
            box(map, width, height, left, right, top, bottom, photoWidth, photoHeight)?.let(found::add)
            if (found.size == MOST_BOXES) break
        }
        return found
    }

    private fun box(map: FloatArray, width: Int, height: Int, left: IntArray, right: IntArray, top: Int, bottom: Int, photoWidth: Int, photoHeight: Int): FloatArray? {
        val hull = hull(left, right, top, bottom)
        // The smallest rectangle around the blob lies along one of the hull's edges.
        var best = Float.MAX_VALUE
        var ux = 1f; var uy = 0f
        var u0 = 0f; var u1 = 0f; var v0 = 0f; var v1 = 0f
        val points = hull.size / 2
        for (i in 0 until points) {
            val j = (i + 1) % points
            val dx = (hull[2 * j] - hull[2 * i]).toFloat()
            val dy = (hull[2 * j + 1] - hull[2 * i + 1]).toFloat()
            val length = hypot(dx, dy)
            if (length == 0f) continue
            val ex = dx / length
            val ey = dy / length
            var a0 = Float.MAX_VALUE; var a1 = -Float.MAX_VALUE; var b0 = Float.MAX_VALUE; var b1 = -Float.MAX_VALUE
            for (k in 0 until points) {
                val a = hull[2 * k] * ex + hull[2 * k + 1] * ey
                val b = hull[2 * k + 1] * ex - hull[2 * k] * ey
                a0 = min(a0, a); a1 = max(a1, a); b0 = min(b0, b); b1 = max(b1, b)
            }
            if ((a1 - a0) * (b1 - b0) < best) { best = (a1 - a0) * (b1 - b0); ux = ex; uy = ey; u0 = a0; u1 = a1; v0 = b0; v1 = b1 }
        }
        val long = u1 - u0
        val short = v1 - v0
        if (min(long, short) < 3f) return null

        val exact = corners(ux, uy, u0, u1, v0, v1)
        var sum = 0f
        var count = 0
        for (y in max(0, minOf(exact[1], exact[3], exact[5], exact[7]).toInt())..min(height - 1, maxOf(exact[1], exact[3], exact[5], exact[7]).toInt() + 1))
            for (x in max(0, minOf(exact[0], exact[2], exact[4], exact[6]).toInt())..min(width - 1, maxOf(exact[0], exact[2], exact[4], exact[6]).toInt() + 1)) {
                val a = x * ux + y * uy
                val b = y * ux - x * uy
                if (a < u0 - .5f || a > u1 + .5f || b < v0 - .5f || b > v1 + .5f) continue
                sum += map[y * width + x]
                count++
            }
        if (count == 0 || sum / count < SURE) return null

        val more = long * short * GROW / (2 * (long + short))
        val box = corners(ux, uy, u0 - more, u1 + more, v0 - more, v1 + more)
        for (i in 0 until 4) {
            box[2 * i] = (box[2 * i] / width * photoWidth).coerceIn(0f, photoWidth - 1f)
            box[2 * i + 1] = (box[2 * i + 1] / height * photoHeight).coerceIn(0f, photoHeight - 1f)
        }
        return box.takeIf { wide(it) > 3f && high(it) > 3f }
    }

    /** The outer points of a blob, in order around it (Andrew's monotone chain; the rows are already sorted). */
    private fun hull(left: IntArray, right: IntArray, top: Int, bottom: Int): IntArray {
        val rows = bottom - top + 1
        val xs = IntArray(rows * 2) { if (it % 2 == 0) left[top + it / 2] else right[top + it / 2] }
        val chain = IntArray(rows * 4 + 2)
        var size = 0
        fun turnsWrong(x: Int, y: Int): Boolean {
            val ax = chain[2 * size - 4]; val ay = chain[2 * size - 3]; val bx = chain[2 * size - 2]; val by = chain[2 * size - 1]
            return (bx - ax).toLong() * (y - ay) - (by - ay).toLong() * (x - ax) <= 0
        }
        for (pass in 0..1) {
            val floor = size + 2 - pass
            for (step in xs.indices) {
                val i = if (pass == 0) step else xs.size - 1 - step
                if (pass == 1 && step == 0) continue
                val x = xs[i]; val y = top + i / 2
                while (size >= floor && size >= 2 && turnsWrong(x, y)) size--
                chain[2 * size] = x; chain[2 * size + 1] = y; size++
            }
        }
        return chain.copyOf(2 * max(1, size - 1))
    }

    /** The corners of a rectangle given along its own direction, put as top left, top right, bottom right, bottom left. */
    private fun corners(ux: Float, uy: Float, u0: Float, u1: Float, v0: Float, v1: Float): FloatArray {
        val points = listOf(u0 to v0, u1 to v0, u1 to v1, u0 to v1).map { (u, v) -> (u * ux - v * uy) to (u * uy + v * ux) }.sortedBy { it.first }
        val (topLeft, bottomLeft) = points.take(2).sortedBy { it.second }
        val (topRight, bottomRight) = points.drop(2).sortedBy { it.second }
        return floatArrayOf(topLeft.first, topLeft.second, topRight.first, topRight.second, bottomRight.first, bottomRight.second, bottomLeft.first, bottomLeft.second)
    }

    fun wide(c: FloatArray) = max(hypot(c[2] - c[0], c[3] - c[1]), hypot(c[4] - c[6], c[5] - c[7]))
    fun high(c: FloatArray) = max(hypot(c[6] - c[0], c[7] - c[1]), hypot(c[4] - c[2], c[5] - c[3]))

    /** The reader gives a score per letter for every step along the line: take the best, drop repeats and blanks (0). */
    fun letters(scores: FloatArray, steps: Int, alphabet: List<String>): Pair<String, Float> {
        val size = scores.size / steps
        val text = StringBuilder()
        var sum = 0f
        var count = 0
        var before = 0
        for (step in 0 until steps) {
            var best = 0
            for (i in 1 until size) if (scores[step * size + i] > scores[step * size + best]) best = i
            if (best != 0 && best != before) { text.append(alphabet[best]); sum += scores[step * size + best]; count++ }
            before = best
        }
        return text.toString() to if (count == 0) 0f else sum / count
    }

    /** Lines in reading order. Words at the same height that stand close together become one line again. */
    fun inOrder(lines: List<Line>): String {
        class Placed(val text: String, val from: Float, val to: Float, val down: Float, val high: Float)
        val kept = lines.filter { it.score >= SURE && it.text.isNotBlank() }
        // A photo is seldom held straight: measure along the direction most lines have.
        val slopes = kept.filter { wide(it.corners) > 2 * high(it.corners) }.map { atan2(it.corners[3] - it.corners[1], it.corners[2] - it.corners[0]) }.sorted()
        val slope = if (slopes.isEmpty()) 0f else slopes[slopes.size / 2]
        val placed = kept.map { line ->
            val c = line.corners
            val x = (c[0] + c[2] + c[4] + c[6]) / 4
            val y = (c[1] + c[3] + c[5] + c[7]) / 4
            val along = x * cos(slope) + y * sin(slope)
            Placed(line.text.trim(), along - wide(c) / 2, along + wide(c) / 2, y * cos(slope) - x * sin(slope), high(c))
        }.sortedBy { it.down }
        val rows = ArrayList<MutableList<Placed>>()
        for (line in placed) {
            val row = rows.lastOrNull()
            if (row != null && abs(line.down - row[0].down) < min(line.high, row[0].high) / 2) row.add(line) else rows.add(mutableListOf(line))
        }
        val text = StringBuilder()
        for (row in rows) {
            row.sortBy { it.from }
            row.forEachIndexed { i, line ->
                if (text.isNotEmpty()) text.append(if (i > 0 && line.from - row[i - 1].to < 2 * line.high) ' ' else '\n')
                text.append(line.text)
            }
        }
        return text.toString()
    }
}
