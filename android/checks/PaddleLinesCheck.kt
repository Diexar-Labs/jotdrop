package com.diexar.keepcapture

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

// The arithmetic of the open text reader, without its models: where the lines are, which letters, and in what order.

private const val W = 320
private const val H = 160

/** The finder's map with one bar of text on it: its middle, half its length and half its height, turned by [angle]. */
private fun bar(map: FloatArray, x: Float, y: Float, long: Float, high: Float, angle: Float = 0f, value: Float = .9f) {
    for (py in 0 until H) for (px in 0 until W) {
        val a = (px - x) * cos(angle) + (py - y) * sin(angle)
        val b = (py - y) * cos(angle) - (px - x) * sin(angle)
        if (abs(a) <= long && abs(b) <= high) map[py * W + px] = value
    }
}

private fun near(what: String, got: Float, wanted: Float, by: Float) = check(abs(got - wanted) <= by) { "$what: $got, expected about $wanted" }

private fun line(text: String, x: Float, y: Float, width: Float, height: Float = 20f, angle: Float = 0f, score: Float = .9f): PaddleLines.Line {
    val points = listOf(0f to 0f, width to 0f, width to height, 0f to height).flatMap { (a, b) ->
        val px = x + a; val py = y + b
        listOf(px * cos(angle) - py * sin(angle), px * sin(angle) + py * cos(angle))
    }
    return PaddleLines.Line(text, score, points.toFloatArray())
}

fun main() {
    check(PaddleLines.boxes(FloatArray(W * H), W, H, W, H).isEmpty()) { "an empty map has no lines" }

    val flat = FloatArray(W * H)
    bar(flat, 100f, 40f, 60f, 5f)
    bar(flat, 200f, 110f, 80f, 5f)
    bar(flat, 40f, 140f, 1f, 1f)                 // a speck
    bar(flat, 280f, 20f, 20f, 5f, value = .4f)   // text, but not surely
    val boxes = PaddleLines.boxes(flat, W, H, 2 * W, 2 * H).sortedBy { it[1] }
    check(boxes.size == 2) { "two lines, not ${boxes.size}" }
    val first = boxes[0]
    check(first[0] < first[2] && first[1] < first[7]) { "corners go from top left to top right to bottom right to bottom left" }
    // The bar is 120 x 10 on the map; the box is roomier all around, and the photo is twice the map.
    val more = 120f * 10f * 1.6f / (2 * (120f + 10f))
    near("width", PaddleLines.wide(first), 2 * (120f + 2 * more), 1f)
    near("height", PaddleLines.high(first), 2 * (10f + 2 * more), 1f)
    near("middle across", (first[0] + first[2]) / 2, 200f, 1f)
    near("middle down", (first[1] + first[7]) / 2, 80f, 1f)

    // Every angle a photo may be held at gives the same bar back, with the line's own direction.
    for (degrees in -40..40 step 5) {
        val turned = FloatArray(W * H)
        val angle = Math.toRadians(degrees.toDouble()).toFloat()
        bar(turned, 160f, 80f, 50f, 6f, angle)
        val box = PaddleLines.boxes(turned, W, H, W, H).single()
        val room = 100f * 12f * 1.6f / (2 * (100f + 12f))
        near("width at $degrees degrees", PaddleLines.wide(box), 100f + 2 * room, 4f)
        near("height at $degrees degrees", PaddleLines.high(box), 12f + 2 * room, 4f)
        near("direction at $degrees degrees", Math.toDegrees(kotlin.math.atan2((box[3] - box[1]).toDouble(), (box[2] - box[0]).toDouble())).toFloat(), degrees.toFloat(), 2f)
    }

    // A box at the edge stays on the photo.
    val edge = FloatArray(W * H)
    bar(edge, 10f, 5f, 40f, 5f)
    check(PaddleLines.boxes(edge, W, H, W, H).single().withIndex().all { (i, at) -> at >= 0 && at <= if (i % 2 == 0) W - 1 else H - 1 }) { "a box never leaves the photo" }

    // Letters: 0 is nothing, a repeat counts once, and after a nothing the same letter counts again.
    val alphabet = listOf("", "a", "b", " ")
    fun scores(vararg best: Int) = FloatArray(best.size * 4) { if (it % 4 == best[it / 4]) .8f else .05f }
    check(PaddleLines.letters(scores(0, 1, 1, 0, 1, 2, 2, 3, 0), 9, alphabet).first == "aab ") { "letters" }
    near("score", PaddleLines.letters(scores(1, 0, 2), 3, alphabet).second, .8f, .001f)
    check(PaddleLines.letters(scores(0, 0), 2, alphabet) == ("" to 0f)) { "nothing to read" }

    // Reading order: down, then along; words close together become one line, columns stay apart.
    val page = listOf(line("Total", 10f, 100f, 60f), line("4.50", 300f, 102f, 50f), line("shop", 80f, 11f, 50f), line("The", 10f, 10f, 40f), line("noise", 10f, 50f, 60f, score = .3f))
    check(PaddleLines.inOrder(page) == "The shop\nTotal\n4.50") { PaddleLines.inOrder(page) }
    for (degrees in listOf(-14, -5, 5, 14)) {
        val angle = Math.toRadians(degrees.toDouble()).toFloat()
        val turned = listOf(line("down", 10f, 60f, 60f, angle = angle), line("right", 400f, 10f, 60f, angle = angle), line("left", 10f, 10f, 380f, angle = angle))
        check(PaddleLines.inOrder(turned) == "left right\ndown") { "at $degrees degrees: ${PaddleLines.inOrder(turned)}" }
    }
    check(PaddleLines.inOrder(emptyList()) == "") { "no lines, no text" }
    println("Open text reader checks passed: lines at every angle, letters and reading order")
}
