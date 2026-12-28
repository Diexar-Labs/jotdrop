package com.diexar.keepcapture

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream

/** A file that can be read from any place, so a Takeout of gigabytes is only read where it is needed. */
interface ImportSource {
    val size: Long
    /** Exactly [length] bytes from [at], or an IOException. */
    fun read(at: Long, length: Int): ByteArray
}

/** One file of an export, [size] bytes; [open] reads it. */
class ImportFile(val size: Long, val open: () -> InputStream)

/**
 * A Google Keep export (Google Takeout) as JotDrop notes: the same notes, file names and Markdown as the plugin and the
 * web app make (src/keepImport.ts); scripts/check-keep-import-android.mjs compares the two. Plain Kotlin, no network.
 */
object KeepImport {
    class Item(val text: String, val checked: Boolean)
    class Link(val url: String, val title: String)

    class Note(
        val source: String,
        val title: String,
        val text: String,
        val items: List<Item>,
        val labels: List<String>,
        val color: String,
        val pinned: Boolean,
        val archived: Boolean,
        val createdMs: Long,
        /** Paths in the export of the attachments that are there. */
        val attachments: List<String>,
        val missingAttachments: Int,
        val links: List<Link>,
    )

    class Export(val notes: List<Note>, val trashed: Int, val failed: List<String>)

    /** The zip cannot be read: not a zip, cut off, or packed in a way Takeout does not use. */
    class DamagedZip : IOException("This zip archive is damaged or incomplete.")

    private const val MAX_NOTE_BYTES = 32L * 1024 * 1024

    fun isZip(source: ImportSource): Boolean = source.size >= 4 && source.read(0, 4).contentEquals(byteArrayOf(0x50, 0x4B, 3, 4))

    /** The files in a zip by path, from its central directory (also ZIP64); stored and deflated, as Takeout writes them. */
    fun readZip(zip: ImportSource): Map<String, ImportFile> {
        val tailSize = minOf(zip.size, 22L + 0xffff + 20).toInt()
        val tail = little(zip.read(zip.size - tailSize, tailSize))
        val end = (tailSize - 22 downTo 0).firstOrNull { tail.getInt(it) == 0x06054b50 } ?: throw DamagedZip()
        var count = tail.short(end + 10).toLong()
        var size = tail.int(end + 12)
        var offset = tail.int(end + 16)
        if (count == 0xffffL || size == 0xffffffffL || offset == 0xffffffffL) {
            val locator = end - 20
            if (locator < 0 || tail.getInt(locator) != 0x07064b50) throw DamagedZip()
            val record = little(part(zip, tail.getLong(locator + 8), 56))
            if (record.getInt(0) != 0x06064b50) throw DamagedZip()
            count = record.getLong(32); size = record.getLong(40); offset = record.getLong(48)
        }
        if (size !in 0..Int.MAX_VALUE.toLong()) throw DamagedZip()
        val directory = little(part(zip, offset, size.toInt()))
        val files = LinkedHashMap<String, ImportFile>()
        var at = 0
        for (n in 0 until count) {
            if (at + 46 > directory.capacity() || directory.getInt(at) != 0x02014b50) throw DamagedZip()
            val method = directory.short(at + 10)
            var packed = directory.int(at + 20)
            var plain = directory.int(at + 24)
            var local = directory.int(at + 42)
            val nameEnd = at + 46 + directory.short(at + 28)
            val extraEnd = nameEnd + directory.short(at + 30)
            if (extraEnd > directory.capacity()) throw DamagedZip()
            // Windows PowerShell's Compress-Archive writes backslash separators.
            val name = String(directory.array(), at + 46, nameEnd - at - 46, Charsets.UTF_8).replace('\\', '/')
            var extra = nameEnd
            while (extra + 4 <= extraEnd) {
                if (directory.short(extra) == 1) {
                    // ZIP64: only the values that did not fit are here, in this order.
                    var p = extra + 4
                    if (plain == 0xffffffffL) { plain = directory.getLong(p); p += 8 }
                    if (packed == 0xffffffffL) { packed = directory.getLong(p); p += 8 }
                    if (local == 0xffffffffL) local = directory.getLong(p)
                }
                extra += 4 + directory.short(extra + 2)
            }
            at = extraEnd + directory.short(at + 32)
            if (!name.endsWith("/")) files[name] = ImportFile(plain) { openEntry(zip, name, method, local, packed) }
        }
        return files
    }

    private fun openEntry(zip: ImportSource, name: String, method: Int, local: Long, packed: Long): InputStream {
        val header = little(part(zip, local, 30))
        if (header.getInt(0) != 0x04034b50) throw DamagedZip()
        val start = local + 30 + header.short(26) + header.short(28)
        if (packed < 0 || start + packed > zip.size) throw DamagedZip()
        val data = PartStream(zip, start, packed)
        return when (method) {
            0 -> data
            8 -> {
                val inflater = Inflater(true)
                object : InflaterInputStream(data, inflater, 64 * 1024) {
                    override fun close() { super.close(); inflater.end() }
                }
            }
            else -> throw IOException("\"$name\" uses an unsupported zip compression.")
        }
    }

    /** [length] bytes of [zip] from [from] as a stream, read in blocks. */
    private class PartStream(private val zip: ImportSource, private val from: Long, private val length: Long) : InputStream() {
        private var done = 0L
        private var block = ByteArrayInputStream(ByteArray(0))
        override fun read(): Int = ByteArray(1).let { if (read(it, 0, 1) < 0) -1 else it[0].toInt() and 0xff }
        override fun read(into: ByteArray, offset: Int, count: Int): Int {
            if (count == 0) return 0
            if (block.available() == 0) {
                if (done == length) return -1
                val next = minOf(64L * 1024, length - done).toInt()
                block = ByteArrayInputStream(zip.read(from + done, next))
                done += next
            }
            return block.read(into, offset, count)
        }
    }

    private fun part(zip: ImportSource, at: Long, length: Int): ByteArray =
        if (at < 0 || at + length > zip.size) throw DamagedZip() else zip.read(at, length)
    private fun little(bytes: ByteArray) = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    private fun ByteBuffer.short(at: Int) = getShort(at).toInt() and 0xffff
    private fun ByteBuffer.int(at: Int) = getInt(at).toLong() and 0xffffffffL

    private fun basename(path: String) = path.substringAfterLast('/')
    private fun stem(name: String) = name.replace(Regex("\\.[^.]*$"), "").lowercase()

    /** A Keep note, also one in the trash; not one of Google's other files. */
    private fun isKeepJson(json: Any?) = json is Map<*, *> && json["isTrashed"] is Boolean && "userEditedTimestampUsec" in json

    /**
     * The JSON files to read as notes: loose files, or the Keep folder of a Takeout. Google can name that folder in the
     * account's language; without a folder called Keep it is every folder where one of the first files is a Keep note.
     * The huge JSON of other products is never read. [looking] runs for every folder.
     */
    private fun notePaths(files: Map<String, ImportFile>, looking: () -> Unit): List<String> {
        val paths = files.keys.filter { it.endsWith(".json", ignoreCase = true) }.sorted()
        val named = paths.filter { '/' !in it || it.startsWith("Keep/") || "/Keep/" in it }
        if (named.isNotEmpty()) return named
        return paths.groupBy { it.substringBeforeLast('/') }.values.filter { inside ->
            looking()
            inside.filter { files.getValue(it).size <= 1_000_000 }.take(5).any { path ->
                try { isKeepJson(AiJson.parse(readText(files.getValue(path)))) } catch (_: IOException) { false } catch (_: AiJson.ParseError) { false }
            }
        }.flatten()
    }

    /** Every note of the export. Notes in Keep's trash are left out and counted; files that cannot be read are named. */
    fun parse(files: Map<String, ImportFile>, progress: (Int, Int) -> Unit = { _, _ -> }): Export {
        val byName = HashMap<String, String>()
        val byStem = HashMap<String, String>()
        for (path in files.keys) {
            if (path.endsWith(".json", ignoreCase = true) || path.endsWith(".html", ignoreCase = true)) continue
            byName.putIfAbsent(basename(path), path)
            byStem.putIfAbsent(stem(basename(path)), path)
        }
        // Next to the note, by name anywhere, or with another extension: Takeout writes .jpeg for a .jpg file.
        fun find(note: String, wanted: String): String? {
            val beside = note.substring(0, note.lastIndexOf('/') + 1) + wanted
            return if (beside in files) beside else byName[basename(wanted)] ?: byStem[stem(basename(wanted))]
        }
        val notes = mutableListOf<Note>()
        val failed = mutableListOf<String>()
        var trashed = 0
        val sources = notePaths(files) { progress(0, 0) }
        for ((index, source) in sources.withIndex()) {
            progress(index, sources.size)
            val json = try {
                AiJson.parse(readText(files.getValue(source)))
            } catch (error: IOException) {
                failed += source
                continue
            } catch (error: AiJson.ParseError) {
                failed += source
                continue
            }
            if (json !is Map<*, *> || !isKeepJson(json)) continue
            if (json["isTrashed"] == true) { trashed++; continue }
            val created = usecToMs(json["createdTimestampUsec"]) ?: usecToMs(json["userEditedTimestampUsec"])
            if (created == null) { failed += source; continue }
            val attachments = mutableListOf<String>()
            var missing = 0
            for (attachment in objects(json["attachments"])) {
                val found = (attachment["filePath"] as? String)?.let { find(source, it) }
                if (found != null) attachments += found else missing++
            }
            val text = trim((json["textContent"] as? String).orEmpty().replace(Regex("\r\n?"), "\n"))
            notes += Note(
                source = source,
                title = oneLine((json["title"] as? String).orEmpty()),
                text = text,
                items = objects(json["listContent"]).mapNotNull { item ->
                    val words = oneLine(item["text"] as? String ?: return@mapNotNull null)
                    if (words.isEmpty()) null else Item(words, item["isChecked"] == true)
                },
                labels = labels(objects(json["labels"]).map { it["name"] }),
                color = color(json["color"]),
                pinned = json["isPinned"] == true,
                archived = json["isArchived"] == true,
                createdMs = created,
                attachments = attachments,
                missingAttachments = missing,
                links = objects(json["annotations"]).mapNotNull { link ->
                    val url = link["url"] as? String ?: return@mapNotNull null
                    if (!Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(url) || url in text) null
                    else Link(url, link["title"] as? String ?: "")
                },
            )
        }
        return Export(notes, trashed, failed)
    }

    private fun readText(file: ImportFile): String = file.open().use { input ->
        val bytes = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            bytes.write(buffer, 0, n)
            if (bytes.size() > MAX_NOTE_BYTES) throw IOException("A note in this export is too large.")
        }
        bytes.toByteArray().toString(Charsets.UTF_8).removePrefix(Char(0xFEFF).toString())
    }

    private fun objects(value: Any?): List<Map<*, *>> = (value as? List<*>).orEmpty().map { it as? Map<*, *> ?: emptyMap<Any, Any>() }

    /** Keep stores microseconds, as a number or a string; zero or missing means unknown. */
    private fun usecToMs(value: Any?): Long? {
        val usec = when (value) {
            is Number -> value.toDouble()
            is String -> trim(value).toDoubleOrNull()
            else -> null
        } ?: return null
        val ms = Math.floor(usec / 1000)
        return if (ms.isFinite() && ms > 0) ms.toLong() else null
    }

    private fun color(value: Any?): String {
        val color = (value as? String)?.lowercase().orEmpty()
        return if (color == "cerulean") "blue" else NoteColor.entries.firstOrNull { it.key == color }?.key ?: NoteColor.DEFAULT.key
    }

    private fun labels(values: List<Any?>): List<String> {
        val seen = HashSet<String>()
        return values.filterIsInstance<String>().map(::trim).filter { label -> label.isNotEmpty() && label.none { it.isISOControl() } && seen.add(label.lowercase()) }
    }

    // JavaScript's whitespace, on every Android the same: the regex sign for it differs between Android and the JVM.
    private fun isSpace(c: Char) = c in "\t\n\u000B\u000C\r" || c.code == 0x20 || c.code == 0xA0 || c.code == 0x1680 || c.code in 0x2000..0x200A ||
        c.code == 0x2028 || c.code == 0x2029 || c.code == 0x202F || c.code == 0x205F || c.code == 0x3000 || c.code == 0xFEFF
    private fun trim(text: String) = text.trim(::isSpace)
    private fun oneLine(text: String): String = buildString {
        for (c in text) if (!isSpace(c)) append(c) else if (isNotEmpty() && last() != ' ') append(' ')
    }.trimEnd(' ')

    /** `<created> <title>.md`, as a quick note gets, so the cards keep the order Keep had. */
    fun fileName(note: Note): String {
        val words = note.title.ifEmpty { note.text.split('\n').firstOrNull { trim(it).isNotEmpty() } ?: note.items.firstOrNull()?.text ?: "Keep note" }
        val clean = oneLine(buildString { for (c in words) append(if (c.isISOControl() || c in "\\/:*?\"<>|#^[]") ' ' else c) })
        // Whole characters, so an emoji is never cut in half.
        val short = clean.substring(0, clean.offsetByCodePoints(0, minOf(60, clean.codePointCount(0, clean.length))))
        val name = short.trimEnd { isSpace(it) || it == '.' }
        return "${SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US).format(Date(note.createdMs))} ${name.ifEmpty { "Note" }}.md"
    }

    /**
     * The file name of every note, before anything is written: a second import must find each note under the name the first
     * one gave it, also when that one was cut off. Two notes with the same time and title get a number, as in the web app;
     * the phone's storage sees no difference between capitals and small letters, and shortens a name over 255 bytes itself.
     */
    fun fileNames(notes: List<Note>): List<String> {
        val taken = HashSet<String>()
        return notes.map { note ->
            val stem = fileName(note).removeSuffix(".md")
            generateSequence(1) { it + 1 }.map { fitted(stem, if (it == 1) ".md" else " $it.md") }.first { taken.add(it.lowercase(Locale.ROOT)) }
        }
    }

    /** An attachment's name in the vault: no characters that end an `![[embed]]` or that a phone's storage refuses. */
    fun attachmentName(source: String, number: Int): String {
        val name = basename(source).map { if (it.isISOControl() || it in "[]|#^<>:\"?*\\") '_' else it }.joinToString("").trimStart('.').ifEmpty { "file" }
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        return fitted(name.substring(0, dot), (if (number == 1) "" else " $number") + name.substring(dot))
    }

    private fun fitted(stem: String, tail: String): String {
        var end = stem.length
        while (end > 1 && stem.substring(0, end).toByteArray().size + tail.toByteArray().size > 255) end = stem.offsetByCodePoints(end, -1)
        return stem.substring(0, end).trimEnd { isSpace(it) || it == '.' } + tail
    }

    /** The note's Markdown. [names]: the file names the attachments got; one that is not in it could not be saved. */
    fun markdown(note: Note, names: Map<String, String>): String {
        val properties = listOfNotNull(
            "color: ${note.color}".takeIf { note.color != NoteColor.DEFAULT.key },
            "pinned: true".takeIf { note.pinned },
            "jotdrop_labels: ${AiJson.stringify(note.labels)}".takeIf { note.labels.isNotEmpty() },
        )
        // Keep has labels, no tags: a typed hashtag stays text, as in anything shared to JotDrop.
        val body = listOf(
            if (note.title.isEmpty()) "" else "# ${InlineTags.neutralize(note.title)}",
            InlineTags.neutralize(note.text),
            note.items.joinToString("\n") { "- [${if (it.checked) "x" else " "}] ${InlineTags.neutralize(it.text)}" },
            note.attachments.mapNotNull(names::get).joinToString("\n\n") { "![[$it]]" },
            note.links.joinToString("\n") { link(it) },
        ).filter { it.isNotEmpty() }.joinToString("\n\n") + "\n"
        if (properties.isNotEmpty()) return "---\n${properties.joinToString("\n")}\n---\n$body"
        // Text that starts with a line of three dashes would otherwise be read as properties.
        return if (Regex("^---[ \t]*(\n|$)").containsMatchIn(body)) "\n$body" else body
    }

    /** Like safeMarkdownLink (src/ogfetch.ts): a page's title can never break out of the link. */
    private fun link(link: Link): String {
        val url = link.url.replace("(", "%28").replace(")", "%29").replace(" ", "%20")
        val title = oneLine(link.title.ifEmpty { link.url }.replace("[", "").replace("]", ""))
        return "[${title.ifEmpty { url }}]($url)"
    }
}
