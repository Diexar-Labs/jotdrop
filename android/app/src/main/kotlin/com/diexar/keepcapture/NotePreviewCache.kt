package com.diexar.keepcapture

import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.util.JsonReader
import android.util.JsonWriter
import java.io.File

/**
 * Remembers the start of every note with its modified time and size, so opening the app
 * does not reopen every file (Eric, 2 Nov: a slow start with 49 notes took 2.5 s).
 * A note is only reused when both its modified time and its size are unchanged; anything
 * else, or a provider that reports neither, reads the file as before.
 */
internal object NotePreviewCache {
    private const val MAX_ENTRY_CHARS = 64 * 1024
    // A character takes one or two bytes, so at most a quarter of the memory the app may use.
    private val entries = NotePreviews(Runtime.getRuntime().maxMemory() / 8)
    private var loaded = false
    private var dirty = false
    private var listingFailed = false

    private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "note-previews.json"))

    // Read and written note by note: the whole file as one text takes several times the memory of the notes in it.
    private fun load(context: Context) {
        if (loaded) return
        loaded = true
        try {
            JsonReader(file(context).openRead().bufferedReader()).use { json ->
                json.beginObject()
                while (json.hasNext()) when (json.nextName()) {
                    "version" -> if (json.nextInt() != 1) return
                    "notes" -> {
                        json.beginObject()
                        while (json.hasNext()) {
                            val key = json.nextName()
                            var modified = 0L
                            var size = -1L
                            var preview = ""
                            json.beginObject()
                            while (json.hasNext()) when (json.nextName()) {
                                "m" -> modified = json.nextLong()
                                "s" -> size = json.nextLong()
                                "p" -> preview = json.nextString()
                                else -> json.skipValue()
                            }
                            json.endObject()
                            entries.put(key, NotePreviews.Entry(modified, size, preview))
                        }
                        json.endObject()
                    }
                    else -> json.skipValue()
                }
                json.endObject()
            }
        } catch (_: Exception) {
            entries.clear()
        }
    }

    @Synchronized
    fun get(context: Context, uri: Uri, modified: Long, size: Long): String? {
        if (modified <= 0L || size < 0L) return null
        load(context)
        return entries.get(uri.toString(), modified, size)
    }

    @Synchronized
    fun put(context: Context, uri: Uri, modified: Long, size: Long, preview: String) {
        load(context)
        val key = uri.toString()
        if (modified <= 0L || size < 0L || preview.length > MAX_ENTRY_CHARS) {
            if (entries.remove(key)) dirty = true
            return
        }
        if (entries.put(key, NotePreviews.Entry(modified, size, preview).apply { used = true })) dirty = true
    }

    /** A folder that could not be read: its notes were not asked for, but they are still there. */
    @Synchronized
    fun listingFailed() { listingFailed = true }

    /** After the notes and the archive were both read to the end. */
    @Synchronized
    fun allNotesRead() {
        if (!listingFailed && entries.dropUnused()) dirty = true
    }

    @Synchronized
    fun save(context: Context) {
        if (!dirty) return
        val target = file(context)
        val out = target.startWrite()
        try {
            val json = JsonWriter(out.bufferedWriter())
            json.beginObject().name("version").value(1L).name("notes").beginObject()
            for ((key, entry) in entries.all) {
                json.name(key).beginObject().name("m").value(entry.modified).name("s").value(entry.size).name("p").value(entry.preview).endObject()
            }
            json.endObject().endObject().flush()
            target.finishWrite(out)
            dirty = false
        } catch (e: Exception) {
            target.failWrite(out)
        }
    }
}
