package com.diexar.keepcapture

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

/**
 * Holds Android's Keep import to the plugin's and the web app's: scripts/check-keep-import-android.mjs makes the zips,
 * this reads each one with KeepImport.kt and writes what it found as JSON, and the script compares it with src/keepImport.ts.
 */
private class DiskFile(file: File) : ImportSource {
    private val disk = RandomAccessFile(file, "r")
    override val size = disk.length()
    override fun read(at: Long, length: Int) = ByteArray(length).also { disk.seek(at); disk.readFully(it) }
}

fun main(arguments: Array<String>) {
    val answers = File(arguments[0]).listFiles()!!.filter { it.name.endsWith(".zip") }.sortedBy { it.name }.associate { zip ->
        zip.name to try {
            val files = KeepImport.readZip(DiskFile(zip))
            val export = KeepImport.parse(files)
            mapOf(
                "files" to files.keys.toList(), "trashed" to export.trashed, "failed" to export.failed, "written" to KeepImport.fileNames(export.notes),
                "notes" to export.notes.map { note ->
                    mapOf(
                        "source" to note.source, "name" to KeepImport.fileName(note), "archived" to note.archived, "missing" to note.missingAttachments,
                        "attachments" to note.attachments.map { path -> mapOf("path" to path, "bytes" to files.getValue(path).open().use { it.readBytes() }.joinToString("") { b -> "%02x".format(b) }) },
                        "markdown" to KeepImport.markdown(note, note.attachments.associateWith { "img-${it.substringAfterLast('/')}" }),
                    )
                },
            )
        } catch (error: IOException) { mapOf("error" to true) }
    }
    File(arguments[1]).writeText(AiJson.stringify(answers))
}
