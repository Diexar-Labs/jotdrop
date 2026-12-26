package com.diexar.keepcapture

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.media.ExifInterface
import android.net.Uri
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Reads printed text in a photo with two small open models of PaddleOCR (PP-OCRv5 mobile, Apache 2.0): one finds the
 * lines, one reads them. Both come with the app, so this needs no internet and no Play services.
 */
internal class PaddleReader(context: Context) {
    private val environment = OrtEnvironment.getEnvironment()
    private val finder = open(context, "ocr/find.onnx", THREADS)
    private val reader = open(context, "ocr/read-latin.onnx", 1)
    // Letter 0 means "nothing here"; the model carries its own alphabet, and a space comes last.
    private val alphabet = listOf("") + reader.metadata.customMetadata.getValue("character").trimEnd('\n').split('\n') + " "

    private fun open(context: Context, asset: String, threads: Int): OrtSession = OrtSession.SessionOptions().use { options ->
        options.setIntraOpNumThreads(threads)
        // Every photo and line has another size; without this the library keeps memory for each of them.
        options.setCPUArenaAllocator(false)
        environment.createSession(context.assets.open(asset).use { it.readBytes() }, options)
    }

    fun read(context: Context, uri: Uri): String {
        val photo = photo(context, uri) ?: throw IllegalArgumentException("Android cannot read this photo.")
        try {
            val boxes = find(photo)
            // Lines next to each other, one thread each: on a Redmi Note 14 Pro a quarter faster than one line on all threads.
            val pool = Executors.newFixedThreadPool(THREADS)
            try {
                return PaddleLines.inOrder(pool.invokeAll(boxes.map { Callable { line(photo, it) } }).map { it.get() })
            } finally { pool.shutdown() }
        } finally { photo.recycle() }
    }

    private fun find(photo: Bitmap): List<FloatArray> {
        val scale = minOf(1f, FINDER_SIDE.toFloat() / max(photo.width, photo.height))
        val width = max(32, (photo.width * scale / 32).roundToInt() * 32)
        val height = max(32, (photo.height * scale / 32).roundToInt() * 32)
        val small = Bitmap.createScaledBitmap(photo, width, height, true)
        val input = numbers(small, width)
        if (small !== photo) small.recycle()
        return run(finder, input, height, width) { map, _ -> PaddleLines.boxes(map, width, height, photo.width, photo.height) }
    }

    private fun line(photo: Bitmap, box: FloatArray): PaddleLines.Line {
        val (x0, y0, x1, y1) = box
        val (x2, y2, x3, y3) = box.copyOfRange(4, 8)
        val read = if (PaddleLines.high(box) < 1.5f * PaddleLines.wide(box)) readStrip(photo, box)
        // A standing box is a line turned a quarter, to the left or to the right: the one that reads best is it.
        else maxOf(readStrip(photo, floatArrayOf(x1, y1, x2, y2, x3, y3, x0, y0)), readStrip(photo, floatArrayOf(x3, y3, x0, y0, x1, y1, x2, y2)), compareBy { it.second })
        return PaddleLines.Line(read.first, read.second, box)
    }

    private fun readStrip(photo: Bitmap, corners: FloatArray): Pair<String, Float> {
        val width = max(1, ceil(HEIGHT * PaddleLines.wide(corners) / PaddleLines.high(corners)).toInt())
        val strip = Bitmap.createBitmap(width, HEIGHT, Bitmap.Config.ARGB_8888)
        val flat = Matrix()
        flat.setPolyToPoly(corners, 0, floatArrayOf(0f, 0f, width.toFloat(), 0f, width.toFloat(), HEIGHT.toFloat(), 0f, HEIGHT.toFloat()), 0, 4)
        Canvas(strip).drawBitmap(photo, flat, Paint(Paint.FILTER_BITMAP_FLAG))
        val padded = max(320, width)
        val input = numbers(strip, padded)
        strip.recycle()
        return run(reader, input, HEIGHT, padded) { scores, shape -> PaddleLines.letters(scores, shape[1].toInt(), alphabet) }
    }

    private fun <T> run(model: OrtSession, input: FloatBuffer, height: Int, width: Int, use: (FloatArray, LongArray) -> T): T =
        OnnxTensor.createTensor(environment, input, longArrayOf(1, 3, height.toLong(), width.toLong())).use { tensor ->
            model.run(mapOf("x" to tensor)).use { result ->
                val out = result.get(0) as OnnxTensor
                use(FloatArray(out.info.numElements.toInt()).also { out.floatBuffer.get(it) }, out.info.shape)
            }
        }

    /** The picture as the models want it: blue, green and red apart, from -1 to 1, with 0 to the right up to [width]. */
    private fun numbers(picture: Bitmap, width: Int): FloatBuffer {
        val pixels = IntArray(picture.width * picture.height)
        picture.getPixels(pixels, 0, picture.width, 0, 0, picture.width, picture.height)
        val plane = width * picture.height
        val out = FloatArray(3 * plane)
        for (y in 0 until picture.height) for (x in 0 until picture.width) {
            val color = pixels[y * picture.width + x]
            val at = y * width + x
            out[at] = (color and 255) / 127.5f - 1
            out[plane + at] = (color shr 8 and 255) / 127.5f - 1
            out[2 * plane + at] = (color shr 16 and 255) / 127.5f - 1
        }
        return ByteBuffer.allocateDirect(4 * out.size).order(ByteOrder.nativeOrder()).asFloatBuffer().apply { put(out); rewind() }
    }

    /** The photo, turned the way its EXIF says and at most [PHOTO_SIDE] long. */
    private fun photo(context: Context, uri: Uri): Bitmap? {
        val resolver = context.contentResolver
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        val longSide = max(options.outWidth, options.outHeight)
        if (longSide <= 0) return null
        options.inJustDecodeBounds = false
        options.inSampleSize = 1
        while (longSide / (options.inSampleSize * 2) >= PHOTO_SIDE) options.inSampleSize *= 2
        val decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) } ?: return null
        val turn = Matrix()
        when (runCatching { resolver.openInputStream(uri)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 0) } }.getOrNull()) {
            ExifInterface.ORIENTATION_ROTATE_90 -> turn.setRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> turn.setRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> turn.setRotate(-90f)
        }
        val scale = minOf(1f, PHOTO_SIDE.toFloat() / max(decoded.width, decoded.height))
        turn.postScale(scale, scale)
        return Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, turn, true).also { if (it !== decoded) decoded.recycle() }
    }

    private companion object {
        const val PHOTO_SIDE = 2000
        const val FINDER_SIDE = 1280
        const val HEIGHT = 48
        const val THREADS = 4
    }
}
