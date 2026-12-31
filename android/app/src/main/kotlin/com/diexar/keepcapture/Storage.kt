package com.diexar.keepcapture

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.DocumentsContract
import android.system.Os
import android.system.OsConstants
import android.util.AtomicFile
import androidx.documentfile.provider.DocumentFile
import androidx.preference.PreferenceManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.zip.CRC32

enum class NoteFolder { NOTES, ARCHIVE, TRASH }

/**
 * Sorteermodi voor de notitielijst. NEWEST = aanmaaktijd aflopend,
 * MANUAL = handmatige `order`-volgorde (default; sleep om te herschikken).
 */
enum class NoteSortMode { NEWEST, MANUAL }

/** In-app theme: SYSTEM follows the phone (default), LIGHT and DARK override it. See [AppTheme]. */
enum class ThemeChoice { SYSTEM, LIGHT, DARK }

object Storage {
    /**
     * Serialiseert read-modify-write-cycli op notitiebestanden. Meta-updates
     * (pin/kleur/tag), body-saves en de PreviewWorker lezen elk eerst het
     * bestand en schrijven het daarna terug; zonder lock kan een trage write
     * een nieuwere overschrijven (getypte tekst kwijt na een tag-tik).
     */
    val noteWriteMutex = Mutex()
    // ponytail: one synchronous SAF lock; use per-document locks if capture throughput needs it.
    val cloudFileLock = Any()

    private const val KEY_VAULT_URI = "vault_tree_uri"
    private const val KEY_SUBFOLDER = "subfolder"
    private const val KEY_ASSETS_FOLDER = "assets_folder"
    private const val KEY_SPEECH_LANG = "speech_language"
    private const val KEY_DOWNLOAD_IMAGES = "download_images"
    private const val KEY_MOVE_CHECKED = "move_checked"
    private const val KEY_SORT_MODE = "sort_mode"
    private const val KEY_ONE_COLUMN = "one_column_cards"
    private const val KEY_STRAIGHT_CARDS = "straight_cards"
    private const val KEY_CARD_IMAGES = "card_images"
    private const val KEY_THEME = "app_theme"
    private const val KEY_TUTORIAL_PENDING = "first_run_tutorial_pending"
    private const val KEY_CLOUD_CHOICE_PENDING = "first_run_cloud_choice_pending"
    private const val JOURNAL_SEPARATOR = '\n'.code.toByte()
    // Journaal v2: magic + uri + separator + inhoud + CRC32. Oude journalen beginnen met "content:".
    private val JOURNAL_MAGIC = "JDJ2".toByteArray(Charsets.US_ASCII)
    private const val PARKED_JOURNAL_DIR = "note-write-parked"
    // Geparkeerde notities niet bij elke aanroep opnieuw proberen: listLabels leest de eerste keer elke notitie.
    private const val PARKED_RETRY_MS = 30_000L
    @Volatile private var parkedRetryAt = 0L
    const val DEFAULT_SUBFOLDER = "Mini Notes"
    const val DEFAULT_SPEECH_LANG = "nl-NL"

    /**
     * Talen die in de UI worden aangeboden voor spraak-naar-tekst. Bewust een korte
     * lijst; een taal erbij is één regel (Pools kwam er op verzoek bij, issue #98).
     */
    val SUPPORTED_SPEECH_LANGS: List<Pair<String, String>> = listOf(
        "nl-NL" to "Nederlands",
        "en-US" to "English (US)",
        "es-ES" to "Español",
        "de-DE" to "Deutsch",
        "fr-FR" to "Français",
        "it-IT" to "Italiano",
        "pl-PL" to "Polski",
    )

    fun getVaultUri(context: Context): Uri? {
        val prefs = PreferenceManager.getDefaultSharedPreferences(context)
        return prefs.getString(KEY_VAULT_URI, null)?.let(Uri::parse)
    }

    fun saveVaultUri(context: Context, uri: Uri) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putString(KEY_VAULT_URI, uri.toString())
            .apply()
    }

    /** The folder for the notes, chosen on a first start: the tour and the cloud choice follow. With a folder already there only the folder changes. */
    fun chooseVault(context: Context, uri: Uri) {
        val first = getVaultUri(context) == null
        persistUriPermission(context, uri)
        saveVaultUri(context, uri)
        if (!first) return
        setTutorialPending(context, true)
        setCloudChoicePending(context, true)
    }

    /** Set only on the welcome screen, so someone updating the app never gets the first-run tour. */
    fun isTutorialPending(context: Context): Boolean =
        PreferenceManager.getDefaultSharedPreferences(context).getBoolean(KEY_TUTORIAL_PENDING, false)

    fun setTutorialPending(context: Context, pending: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context).edit().putBoolean(KEY_TUTORIAL_PENDING, pending).apply()
    }

    /** Set when the welcome screen's folder is chosen: the cloud choice comes next, until it is made or an account is connected. */
    fun isCloudChoicePending(context: Context): Boolean =
        PreferenceManager.getDefaultSharedPreferences(context).getBoolean(KEY_CLOUD_CHOICE_PENDING, false)

    fun setCloudChoicePending(context: Context, pending: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context).edit().putBoolean(KEY_CLOUD_CHOICE_PENDING, pending).apply()
    }

    fun getSubfolder(context: Context): String {
        val prefs = PreferenceManager.getDefaultSharedPreferences(context)
        return prefs.getString(KEY_SUBFOLDER, DEFAULT_SUBFOLDER) ?: DEFAULT_SUBFOLDER
    }

    fun saveSubfolder(context: Context, subfolder: String) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putString(KEY_SUBFOLDER, subfolder.ifBlank { DEFAULT_SUBFOLDER })
            .apply()
    }

    /** De expliciet ingestelde assets-map, of "" (lege string) als niet ingesteld. */
    fun getAssetsFolder(context: Context): String {
        val prefs = PreferenceManager.getDefaultSharedPreferences(context)
        return prefs.getString(KEY_ASSETS_FOLDER, "").orEmpty()
    }

    /**
     * Valideert en slaat de assets-map op. Retourneert `true` bij succes.
     * Lege invoer herstelt de dynamische default; ongeldige invoer (vault-escape,
     * drive-/URI-pad, absolute pad) wordt geweigerd zonder de oude waarde te
     * overschrijven. Spiegelt `normalizeAssetsFolder` in `src/attachments.ts`.
     */
    fun saveAssetsFolder(context: Context, raw: String): Boolean {
        val normalized = normalizeAssetsFolder(raw) ?: return false
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putString(KEY_ASSETS_FOLDER, normalized)
            .apply()
        return true
    }

    /** Normaliseert een vault-relatieve assets-map. "" = reset, null = ongeldig. */
    private fun normalizeAssetsFolder(input: String): String? {
        val trimmed = input.replace('\\', '/').trim()
        if (trimmed.isEmpty()) return ""
        if (trimmed.contains(':')) return null // drive (C:) of URI/scheme (https:, app:)
        if (trimmed.startsWith('/')) return null
        if (trimmed.startsWith('~')) return null
        val segments = trimmed.split('/').filter { it.isNotEmpty() }
        if (segments.isEmpty()) return null
        if (segments.any { it == "." || it == ".." }) return null
        if (Regex("[<>\"|?*\u0000-\u001f]").containsMatchIn(trimmed)) return null
        return segments.joinToString("/")
    }

    /**
     * De effectieve assets-map: de expliciete instelling wanneer aanwezig,
     * anders de legacy `<subfolder>/.attachments`. Spiegelt
     * `JotDropPlugin.resolveAssetsFolder()` in de plugin.
     */
    fun resolveAssetsFolder(context: Context): String {
        val explicit = getAssetsFolder(context)
        return if (explicit.isNotBlank()) explicit else legacyAssetsPath(context)
    }

    /** Legacy-locatie: `.attachments` binnen de notitiemap. */
    private fun legacyAssetsPath(context: Context): String {
        return getSubfolder(context).trimEnd('/') + "/.attachments"
    }

    fun getSpeechLanguage(context: Context): String {
        val prefs = PreferenceManager.getDefaultSharedPreferences(context)
        return prefs.getString(KEY_SPEECH_LANG, DEFAULT_SPEECH_LANG) ?: DEFAULT_SPEECH_LANG
    }

    fun saveSpeechLanguage(context: Context, lang: String) {
        val valid = SUPPORTED_SPEECH_LANGS.any { it.first == lang }
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putString(KEY_SPEECH_LANG, if (valid) lang else DEFAULT_SPEECH_LANG)
            .apply()
    }

    fun getDownloadImages(context: Context): Boolean {
        return PreferenceManager.getDefaultSharedPreferences(context)
            .getBoolean(KEY_DOWNLOAD_IMAGES, true)
    }

    fun saveDownloadImages(context: Context, enabled: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putBoolean(KEY_DOWNLOAD_IMAGES, enabled)
            .apply()
    }

    /** "Move checked items to the bottom" (design kaarten-en-lijsten, part 6): per device, off by default. */
    fun getMoveChecked(context: Context): Boolean =
        PreferenceManager.getDefaultSharedPreferences(context).getBoolean(KEY_MOVE_CHECKED, false)

    fun saveMoveChecked(context: Context, enabled: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context).edit().putBoolean(KEY_MOVE_CHECKED, enabled).apply()
    }

    fun getThemeChoice(context: Context): ThemeChoice {
        val raw = PreferenceManager.getDefaultSharedPreferences(context)
            .getString(KEY_THEME, null)
        return ThemeChoice.entries.firstOrNull { it.name == raw } ?: ThemeChoice.SYSTEM
    }

    fun saveThemeChoice(context: Context, choice: ThemeChoice) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putString(KEY_THEME, choice.name)
            .apply()
    }

    fun getSortMode(context: Context): NoteSortMode {
        val raw = PreferenceManager.getDefaultSharedPreferences(context)
            .getString(KEY_SORT_MODE, null)
        return try {
            NoteSortMode.valueOf(raw ?: NoteSortMode.MANUAL.name)
        } catch (_: Exception) {
            NoteSortMode.MANUAL
        }
    }

    // One column of cards instead of two (a choice per device, like Keep's list view). Off by default.
    fun getOneColumn(context: Context): Boolean =
        PreferenceManager.getDefaultSharedPreferences(context).getBoolean(KEY_ONE_COLUMN, false)

    fun saveOneColumn(context: Context, oneColumn: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putBoolean(KEY_ONE_COLUMN, oneColumn)
            .apply()
    }

    // Straight cards: no tilt, no folded corner and no tape (a choice per device, joplin-plugin-jotdrop #48). Off by default.
    fun getStraightCards(context: Context): Boolean =
        PreferenceManager.getDefaultSharedPreferences(context).getBoolean(KEY_STRAIGHT_CARDS, false)

    fun saveStraightCards(context: Context, straight: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putBoolean(KEY_STRAIGHT_CARDS, straight)
            .apply()
    }

    // Show images on cards: the photo or drawing at the top of a card (a choice per device, joplin-plugin-jotdrop #70). On by default.
    fun getCardImages(context: Context): Boolean =
        PreferenceManager.getDefaultSharedPreferences(context).getBoolean(KEY_CARD_IMAGES, true)

    fun saveCardImages(context: Context, show: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putBoolean(KEY_CARD_IMAGES, show)
            .apply()
    }

    fun saveSortMode(context: Context, mode: NoteSortMode) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putString(KEY_SORT_MODE, mode.name)
            .apply()
    }

    fun persistUriPermission(context: Context, uri: Uri) {
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        try {
            context.contentResolver.takePersistableUriPermission(uri, flags)
        } catch (_: SecurityException) {
            // Sommige Android-versies geven dit pas op de eerste schrijfactie; geen reden tot paniek.
        }
    }

    fun saveNote(context: Context, content: String): Result<String> {
        return createNote(context, neutralizeBodyHashtags(content)).map { it.first }
    }

    /**
     * Strip `#hashtag`-patronen volledig uit een titel-regel. Absolute regel:
     * tags zijn ALLEEN handmatig door de gebruiker toegevoegd. Inhoud die uit
     * een share, OG-meta of paste komt mag dus geen tags in de titel hebben —
     * en escapen (`\#`) lost het wel op voor de graph maar laat lelijke
     * backslashes achter in de kaart-titel. Daarom: weghalen.
     *
     * Bewaart heading-marker (`# `) en wikilinks intact; verwijdert alleen
     * losse `#tag`-tokens en de spaties eromheen.
     */
    fun sanitizeTitleFromShare(title: String): String {
        val tagPattern = Regex("(?<![\\\\\\w/])#[A-Za-z_/][\\w/-]*")
        // URL's uit de titel halen: TikTok e.d. leveren de link soms in zowel
        // EXTRA_SUBJECT (→ titel) als EXTRA_TEXT (→ markdown-link). Bleef de URL
        // in de titel staan, dan toonde de kaart twee identieke links. De link
        // hoort alleen in de markdown-link; valt de titel daardoor leeg, dan
        // vult buildPlaceholder() 'm met dezelfde URL als de link → één chip.
        val urlPattern = Regex("https?://\\S+")
        return urlPattern.replace(title, "")
            .let { tagPattern.replace(it, "") }
            .replace(Regex("\\s+"), " ")
            .trim()
            .trim(',', ';', '·', '|', '-', '–', '—')
            .trim()
    }

    /**
     * Escape inline `#hashtag`-syntax in vrije body-tekst zodat Obsidian de tags
     * niet vault-breed indexeert. Spiegel van TS `neutralizeBodyHashtags` in
     * `src/metadata.ts` — frontmatter (`---`-blok) blijft ongemoeid; de regels
     * (code, links, URL's, alleen cijfers) staan in `InlineTags.neutralize`.
     */
    fun neutralizeBodyHashtags(content: String): String {
        val fmRegex = Regex("^---\\r?\\n[\\s\\S]*?\\r?\\n---\\r?\\n?")
        val fmMatch = fmRegex.find(content)
        return if (fmMatch != null) {
            fmMatch.value + neutralizeInlineHashtags(content.substring(fmMatch.value.length))
        } else {
            neutralizeInlineHashtags(content)
        }
    }

    private fun neutralizeInlineHashtags(text: String): String = InlineTags.neutralize(text)

    /**
     * Kopieert een via share-intent ontvangen afbeelding naar de assets-map en
     * maakt een notitie aan met een Obsidian-style image-embed. Werkt voor zowel
     * lokale (camera roll) als cloud-URI's (Google Photos), zolang de share-intent
     * tijdens deze call leesrechten geeft.
     */
    fun saveImageNote(
        context: Context,
        imageUri: Uri,
        subject: String?,
        extraText: String?,
        name: String? = null,
        labels: List<String> = emptyList(),
    ): Result<String> {
        val basename = copyImageToAttachments(context, imageUri, name = name).getOrElse {
            return Result.failure(it)
        }
        val stamp = SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US).format(Date())
        val rawTitle = subject?.trim()?.takeIf { it.isNotEmpty() } ?: "Foto $stamp"
        val title = sanitizeTitleFromShare(rawTitle).ifEmpty { "Foto $stamp" }
        val body = buildString {
            append("# "); append(title); append("\n\n")
            append("![["); append(basename); append("]]")
            if (!extraText.isNullOrBlank()) {
                append("\n\n")
                append(extraText.trim())
            }
        }
        return saveNote(context, if (labels.isEmpty()) body else FrontmatterWriter.applyLabels(body, labels))
    }

    /**
     * Share to JotDrop > New note for files ([names] are already in the attachments folder): the subject, or "Foto …"
     * for photos only (as before), or the first file's own name ([shownName], as the other app calls it, not the
     * cleaned or numbered name it got here) as the title; then the files and the shared text.
     */
    fun saveFilesNote(context: Context, names: List<String>, subject: String?, extraText: String?, shownName: String? = null): Result<String> {
        val stamp = SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US).format(Date())
        val fallback = if (names.all(::looksLikeImage)) "Foto $stamp"
            else sanitizeTitleFromShare((shownName ?: names.first()).substringBeforeLast('.')).ifBlank { "File $stamp" }
        val title = subject?.trim()?.takeIf { it.isNotEmpty() }?.let(::sanitizeTitleFromShare)?.takeIf { it.isNotEmpty() } ?: fallback
        val body = buildString {
            append("# "); append(title); append("\n\n")
            append(names.joinToString("\n") { "![[$it]]" })
            val text = extraText?.trim().orEmpty()
            if (text.isNotEmpty() && text != subject?.trim()) { append("\n\n"); append(text) }
        }
        return saveNote(context, body)
    }

    /** The notes Share to JotDrop > Add to a note offers: the own notes and the groups', without the archive. */
    fun listNotesForChooser(context: Context): Result<List<NoteSummary>> = listNotesFolder(context, attachments = false).map { it.notes }

    /**
     * Paper drawer: a scanned document becomes a note with the first page as its picture, the PDF,
     * and the recognized text at the bottom, so search finds it. It goes in the Paper drawer.
     */
    fun saveScanNote(
        context: Context, pdfUri: Uri?, firstPage: Uri?, text: String, title: String,
        drawer: String = PaperDrawer.LABEL, expires: String? = null, reminder: String? = null,
    ): Result<String> {
        val stamp = SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US).format(Date())
        val picture = firstPage?.let { copyImageToAttachments(context, it, name = "scan-$stamp.jpg").getOrElse { e -> return Result.failure(e) } }
        val pdf = pdfUri?.let { copyFileToAttachments(context, it, name = "scan-$stamp.pdf", mime = "application/pdf").getOrElse { e -> return Result.failure(e) } }
        val heading = sanitizeTitleFromShare(title).ifEmpty { "Scan $stamp" }
        // The text from the page follows the pictures; its first line is usually the title already.
        val lines = text.trim().lines()
        val rest = (if (lines.firstOrNull()?.trim() == heading.trim()) lines.drop(1) else lines).joinToString("\n").trim()
        val body = buildString {
            append("# "); append(heading); append("\n\n")
            if (picture != null) { append("![["); append(picture); append("]]\n") }
            if (pdf != null) { append("![["); append(pdf); append("]]\n") }
            if (rest.isNotEmpty()) { append("\n"); append(rest); append("\n") }
        }
        var content = FrontmatterWriter.applyLabels(body, listOf(drawer))
        if (expires != null) content = FrontmatterWriter.applyExpires(content, expires)
        if (reminder != null) content = FrontmatterWriter.apply(content, FrontmatterParser.parse(content).meta.copy(reminder = reminder))
        return saveNote(context, content).onSuccess { pickedDrawer(context, drawer) }
    }

    /**
     * Copies any file into the attachments folder (of the group [spaceId], or the own one) and returns the name it
     * really got, for the `![[name]]` embed. [name] is the wished name (the picked file's own name when null), cleaned
     * like the Obsidian plugin does; a taken name becomes `name (2).ext`, so an attachment never overwrites another.
     */
    fun copyFileToAttachments(context: Context, source: Uri, spaceId: String? = null, name: String? = null, mime: String? = null): Result<String> {
        synchronized(cloudFileLock) {
            val folder = getOrCreateAttachmentsFolder(context, spaceId).getOrElse { return Result.failure(it) }
            val clean = cleanFileName(name ?: displayName(context, source) ?: "file-${System.currentTimeMillis()}")
            // A name without an extension ("image" from some apps) gets one from its type, or no app would know it as a file.
            val wished = if (clean.lastIndexOf('.') > 0) clean else
                android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime ?: context.contentResolver.getType(source))?.let { "$clean.$it" } ?: clean
            // octet-stream: the provider keeps the name as it is instead of adding an extension of its own.
            return writeAttachment(context, folder, source, mime ?: "application/octet-stream", uniqueFilename(context, folder, wished))
        }
    }

    /** Copies [source] into a new file [basename] in [folder]; the result is the name the provider gave it. */
    private fun writeAttachment(context: Context, folder: DocumentFile, source: Uri, mime: String, basename: String): Result<String> {
        val target = folder.createFile(mime, basename) ?: return Result.failure(IllegalStateException("Kan bijlage niet aanmaken."))
        return try {
            val copied = context.contentResolver.openInputStream(source)?.use { input ->
                context.contentResolver.openOutputStream(target.uri, "wt")?.use { out -> input.copyTo(out) }
            }
            if (copied == null) { target.delete(); Result.failure(IllegalStateException("Kan bijlage niet schrijven.")) }
            else Result.success(target.name ?: basename)
        } catch (e: Exception) {
            target.delete()
            Result.failure(e)
        }
    }

    /** The name a shared or picked file has in its own app ("Offerte keuken.pdf"), or null. */
    fun displayName(context: Context, uri: Uri): String? = runCatching {
        context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
        }
    }.getOrNull()?.takeIf { it.isNotBlank() } ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() && uri.scheme == "file" }

    /** The size in bytes of a shared or picked file, or -1 when its app does not say. */
    fun fileSize(context: Context, uri: Uri): Long = runCatching {
        context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0) else null
        } ?: if (uri.scheme == "file") uri.path?.let { File(it).length() } else null
    }.getOrNull() ?: -1L

    /**
     * The bytes of an attachment, for a file the user pointed at in Ask JotDrop. Larger than [max] is an error
     * before the file is opened when the size is known, and while reading when it is not; never cut short.
     */
    fun readAttachmentBytes(context: Context, uri: Uri, max: Long): Result<ByteArray> = runCatching {
        val size = attachmentSize(uri).takeIf { it >= 0 } ?: fileSize(context, uri)
        if (size > max) throw FileTooLargeException(size, max)
        context.contentResolver.openInputStream(uri)?.use { input ->
            if (size >= 0) {
                val bytes = ByteArray(size.toInt())
                var at = 0
                while (at < bytes.size) {
                    val count = input.read(bytes, at, bytes.size - at)
                    if (count < 0) throw java.io.IOException("The file is shorter than its size.")
                    at += count
                }
                if (input.read() >= 0) throw java.io.IOException("The file is longer than its size.")
                bytes
            } else {
                val output = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = input.read(buffer, 0, minOf(buffer.size.toLong(), max + 1 - output.size()).toInt().coerceAtLeast(1))
                    if (count < 0) break
                    output.write(buffer, 0, count)
                    if (output.size() > max) throw FileTooLargeException(-1, max)
                }
                output.toByteArray()
            }
        } ?: throw java.io.FileNotFoundException("The file cannot be opened.")
    }

    /** A file over the limit for its kind; size is -1 when the storage did not say. */
    class FileTooLargeException(val size: Long, val max: Long) : java.io.IOException("The file is larger than $max bytes.")

    /**
     * The original name, safe for a vault path and an `![[embed]]`: no folders, no characters that end a wiki link,
     * no leading dot (the cloud leaves hidden files alone). Same as `cleanFileName` in the plugin (src/fileKinds.ts).
     */
    fun cleanFileName(name: String): String {
        val base = name.split('\\', '/').last()
        val cleaned = base
            .replace(Regex("[\\u0000-\\u001f<>:\"|?*\\[\\]#^]"), "-")
            .replace(Regex("\\s+"), " ")
            .replace(Regex("^[\\s.]+"), "")
            .replace(Regex("[\\s.]+$"), "")
        val dot = cleaned.lastIndexOf('.')
        val stem = (if (dot > 0) cleaned.substring(0, dot) else cleaned).take(100).trim()
        val extension = if (dot > 0) cleaned.substring(dot) else ""
        return "${stem.ifEmpty { "file" }}$extension"
    }

    /**
     * Puts `![[name]]` lines at the end of a note that is not open in the editor (Attach file from the card's menu,
     * Share to JotDrop > Add to a note). The editor shows embed lines at the bottom too.
     */
    fun appendAttachmentEmbeds(context: Context, uri: Uri, names: List<String>): Result<Unit> {
        if (names.isEmpty()) return Result.success(Unit)
        synchronized(cloudFileLock) {
            val current = readNote(context, uri).getOrElse { return Result.failure(it) }
            val lines = names.joinToString("\n") { "![[$it]]" }
            val body = current.trimEnd()
            val next = if (body.isEmpty()) "$lines\n" else if (body.lines().last().let { EMBED_ONLY_LINE.matches(it) }) "$body\n$lines\n" else "$body\n\n$lines\n"
            return updateNote(context, uri, next)
        }
    }

    private val EMBED_ONLY_LINE = Regex("^\\s*!\\[\\[[^\\]]+]]\\s*$")

    /**
     * Kopieert een lokaal opgenomen voicememo (cache-bestand) naar de assets-map
     * en maakt een notitie met een Obsidian-style audio-embed + duur-regel.
     * Het bron-bestand wordt na succesvolle kopie verwijderd.
     */
    fun saveVoiceMemoNote(
        context: Context,
        sourceFile: java.io.File,
        durationMs: Long,
    ): Result<String> {
        synchronized(cloudFileLock) {
        val attachmentsFolder = getOrCreateAttachmentsFolder(context).getOrElse {
            return Result.failure(it)
        }
        val stamp = SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US).format(Date())
        val basename = "diexar-$stamp.m4a"
        val target = attachmentsFolder.createFile("audio/mp4", basename)
            ?: return Result.failure(IllegalStateException("Kan voicememo-bestand niet aanmaken."))
        try {
            sourceFile.inputStream().use { input ->
                context.contentResolver.openOutputStream(target.uri, "wt")?.use { out ->
                    input.copyTo(out)
                } ?: run {
                    target.delete()
                    return Result.failure(IllegalStateException("Kan voicememo niet schrijven."))
                }
            }
        } catch (e: Exception) {
            target.delete()
            return Result.failure(e)
        }

        val durationLabel = formatDuration(durationMs)
        val title = "Voicememo $stamp"
        val body = buildString {
            append("# "); append(title); append("\n\n")
            append("![["); append(basename); append("]]")
            append("\n\n")
            append(durationLabel)
        }
        val result = saveNote(context, body)
        if (result.isSuccess) {
            sourceFile.delete()
        }
        return result
        }
    }

    /** Formatteert milliseconden als `M:SS`. */
    private fun formatDuration(ms: Long): String {
        val totalSec = (ms / 1000).coerceAtLeast(0)
        val minutes = totalSec / 60
        val seconds = totalSec % 60
        return "%d:%02d".format(minutes, seconds)
    }

    /**
     * Kopieert een afbeelding (lokaal of via content-URI) naar de assets-map en
     * retourneert de basename voor gebruik in een `![[…]]`-embed. Gebruikt door
     * zowel saveImageNote (nieuwe foto-notitie) als de editor (foto invoegen in
     * bestaande notitie).
     */
    fun copyImageToAttachments(context: Context, imageUri: Uri, spaceId: String? = null, name: String? = null): Result<String> {
        synchronized(cloudFileLock) {
        val attachmentsFolder = getOrCreateAttachmentsFolder(context, spaceId).getOrElse {
            return Result.failure(it)
        }
        // A drawing keeps its own name (drawing-....png), so JotDrop knows it can be opened again to draw on.
        val mime = if (name?.endsWith(".png", true) == true) "image/png" else context.contentResolver.getType(imageUri).orEmpty().lowercase()
        val ext = when {
            mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
            mime.contains("png") -> "png"
            mime.contains("webp") -> "webp"
            mime.contains("gif") -> "gif"
            mime.contains("heic") -> "heic"
            mime.contains("heif") -> "heif"
            else -> "jpg"
        }
        val mimeForFile = when (ext) {
            "jpg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "heic" -> "image/heic"
            "heif" -> "image/heif"
            else -> "image/*"
        }
        val stamp = SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US).format(Date())
        // Never the asked name blindly: a second photo in the same second (or a drawing saved twice) used to get the
        // same name, the provider made it "name (1).jpg", and the note pointed at the first file (11 Nov 2026).
        val basename = uniqueFilename(context, attachmentsFolder, name ?: "diexar-$stamp.$ext")
        return writeAttachment(context, attachmentsFolder, imageUri, mimeForFile, basename)
        }
    }

    fun createNote(context: Context, content: String): Result<Pair<String, Uri>> {
        synchronized(cloudFileLock) {
        // Eerst herstellen: anders bleef bij een vastzittend journaal een leeg bestand achter.
        if (!recoverNoteJournals(context)) {
            return Result.failure(IllegalStateException(context.getString(R.string.error_interrupted_save)))
        }
        val subfolder = openOrCreateNotesFolder(context).getOrElse { return Result.failure(it) }

        val filename = generateFilename(content)
        val newFile = subfolder.createFile("text/markdown", filename)
            ?: return Result.failure(IllegalStateException("Bestand kon niet worden aangemaakt."))

        return try {
            if (!writeNoteBytes(context, newFile.uri, content.toByteArray(Charsets.UTF_8))) {
                newFile.delete()
                return Result.failure(IllegalStateException("Kan niet schrijven naar bestand."))
            }
            CloudSyncManager.request(context)
            Result.success((newFile.name ?: filename) to newFile.uri)
        } catch (e: Exception) {
            // Staat het journaal nog, dan maakt het herstel deze notitie later af.
            if (!noteJournal(context).baseFile.exists()) newFile.delete()
            Result.failure(e)
        }
        }
    }

    /** What an import from Google Keep did so far; it also counts when it was stopped halfway. */
    class KeepImportCounts {
        var imported = 0
        var existing = 0
        /** Attachments that could not be read from the export, and those over the plan's maximum per file. */
        var broken = 0
        var tooLarge = 0
    }

    /** The export could not be read there; unlike a failed write, that is about this one file only. */
    private class ExportReadException(cause: Exception) : IOException(cause.message, cause)

    /**
     * Writes the notes of a Google Keep export ([KeepImport]) as new files. A note whose name is in Notes or Archive counts as
     * imported before; nothing is overwritten. What an import that was cut off left half done (an empty note, the beginning of
     * an attachment) is finished by the next one. A failed write (phone full, folder gone) ends the import with that error.
     */
    suspend fun importKeep(context: Context, notes: List<KeepImport.Note>, files: Map<String, ImportFile>, counts: KeepImportCounts, progress: (Int) -> Unit) {
        val limit = CloudSyncManager.attachLimit(context)
        val names = KeepImport.fileNames(notes)
        // Every folder is listed once, strictly: a folder that cannot be read must not look like an empty one.
        val known = HashMap<String, ChildDoc>()
        val attachments = HashMap<String, ChildDoc>()
        fun key(name: String) = name.lowercase(Locale.ROOT)
        val folder = noteWriteMutex.withLock {
            synchronized(cloudFileLock) {
                if (!recoverNoteJournals(context)) throw IOException(context.getString(R.string.error_interrupted_save))
                val vault = getVaultUri(context) ?: throw IOException(context.getString(R.string.error_no_vault))
                val folder = openOrCreateNotesFolder(context).getOrThrow()
                val dirs = HashMap<String, Uri>()
                for (child in queryChildren(context, vault, folder.uri, strict = true, dirs = dirs)) known[key(child.name)] = child
                dirs["Archive"]?.let { archive -> for (child in queryChildren(context, vault, archive, strict = true)) if ((known[key(child.name)]?.size ?: 0L) == 0L) known[key(child.name)] = child }
                // Both attachment folders: the cloud holds one file under a name, so the two may never differ.
                dirs[".attachments"]?.let { legacy -> for (child in queryChildren(context, vault, legacy, strict = true)) attachments[key(child.name)] = child }
                val assets = resolveAssetsFolder(context)
                if (assets != legacyAssetsPath(context)) DocumentFile.fromTreeUri(context, vault)?.let { traverseSubfolder(context, it, assets) }?.let { own ->
                    for (child in queryChildren(context, vault, own.uri, strict = true)) attachments[key(child.name)] = child
                }
                folder
            }
        }
        val archive by lazy { findOrCreateSubfolder(context, folder, "Archive") ?: throw IOException(context.getString(R.string.error_subfolder_create, "Archive")) }
        val assets by lazy { getOrCreateAttachmentsFolder(context).getOrThrow() }
        val embeds = HashMap<String, String>()
        val left = HashSet<String>()
        val spool = File(context.cacheDir, "keep-import-attachment")
        try {
            for ((index, note) in notes.withIndex()) {
                currentCoroutineContext().ensureActive()
                progress(index)
                val there = known[key(names[index])]
                if (there != null && there.size != 0L) { counts.existing++; continue }
                noteWriteMutex.withLock {
                    synchronized(cloudFileLock) {
                        for (source in note.attachments) {
                            if (source in embeds || source in left) continue
                            try {
                                spoolExport(files.getValue(source), spool)
                            } catch (_: ExportReadException) {
                                left += source
                                counts.broken++
                                continue
                            }
                            if (limit != null && spool.length() > limit) { left += source; counts.tooLarge++; continue }
                            embeds[source] = importAttachment(context, source, spool, attachments, ::key) { assets }
                        }
                        val bytes = KeepImport.markdown(note, embeds).toByteArray(Charsets.UTF_8)
                        if (!recoverNoteJournals(context)) throw IOException(context.getString(R.string.error_interrupted_save))
                        val target = there?.uri ?: ((if (note.archived) archive else folder).createFile("text/markdown", names[index]) ?: throw IOException(context.getString(R.string.keep_import_no_file))).uri
                        try {
                            if (!writeNoteBytes(context, target, bytes)) throw IOException(context.getString(R.string.keep_import_no_file))
                        } catch (e: Exception) {
                            // With the journal still there, the recovery finishes this note later (as in createNote).
                            if (there == null && !noteJournal(context).baseFile.exists()) runCatching { DocumentsContract.deleteDocument(context.contentResolver, target) }
                            throw e
                        }
                        counts.imported++
                    }
                }
            }
        } finally {
            spool.delete()
            if (counts.imported > 0) {
                CloudSyncManager.request(context)
                CloudSyncManager.notifyNotesChanged()
            }
        }
    }

    /** Unpacks one file of the export to [target], so its size is known and a bad export is told apart from a full phone. */
    private fun spoolExport(file: ImportFile, target: File) {
        val input = try { file.open() } catch (e: IOException) { throw ExportReadException(e) }
        input.use {
            target.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = try { input.read(buffer) } catch (e: IOException) { throw ExportReadException(e) }
                    if (count < 0) break
                    output.write(buffer, 0, count)
                }
            }
        }
    }

    /** Puts [bytes] in the attachments folder, or finds it there already; the result is the name for the `![[embed]]`. */
    private fun importAttachment(context: Context, source: String, bytes: File, there: MutableMap<String, ChildDoc>, key: (String) -> String, folder: () -> DocumentFile): String {
        for (number in 1..Int.MAX_VALUE) {
            val name = KeepImport.attachmentName(source, number)
            val current = there[key(name)]
            if (current == null) {
                // octet-stream: the provider keeps the name as it is instead of adding an extension of its own.
                val target = folder().createFile("application/octet-stream", name) ?: throw IOException(context.getString(R.string.keep_import_no_file))
                try { copyInto(context, bytes, target.uri) } catch (e: Exception) { target.delete(); throw e }
                val real = target.name ?: name
                there[key(real)] = ChildDoc(target.uri, real, 0L, bytes.length())
                return real
            }
            val same = sameBeginning(context, current.uri, bytes) ?: continue
            if (same < bytes.length()) copyInto(context, bytes, current.uri)
            return current.name
        }
        error("unreachable")
    }

    private fun copyInto(context: Context, bytes: File, target: Uri) {
        val output = context.contentResolver.openOutputStream(target, "wt") ?: throw IOException(context.getString(R.string.keep_import_no_file))
        output.use {
            bytes.inputStream().use { input -> input.copyTo(it, 64 * 1024) }
            // On disk before the note that shows it: a second import skips that note, so it would not finish this file.
            (it as? FileOutputStream)?.let { file -> runCatching { file.fd.sync() } }
        }
    }

    /** The length of the file at [uri] when it is [wanted] or the beginning of it; null when it is another file. */
    private fun sameBeginning(context: Context, uri: Uri, wanted: File): Long? {
        val opened = try { context.contentResolver.openInputStream(uri) } catch (_: IOException) { null } ?: return null
        opened.buffered(64 * 1024).use { mine ->
            wanted.inputStream().buffered(64 * 1024).use { theirs ->
                var length = 0L
                while (true) {
                    val byte = mine.read()
                    if (byte < 0) return length
                    if (byte != theirs.read()) return null
                    length++
                }
            }
        }
    }

    fun listNotes(context: Context): Result<List<NoteSummary>> = listNotesFolder(context, attachments = true).map { it.notes }

    /**
     * Ask JotDrop: Notes and Archive in one pass, without attachments. A file goes along only when the user points at
     * it, and is read only then (AiFiles, readAttachmentBytes). 10 Nov 2026: listing both the usual way took ~2.5 s
     * for 496 notes on Eric's phone.
     */
    fun listNotesForAsk(context: Context): Result<List<NoteSummary>> = listNotesFolder(context, attachments = false).map { listing ->
        val archive = listing.dirs["Archive"]?.let { buildNoteSummaries(context, noteFiles(context, listing.vaultUri, it), null) }.orEmpty()
        listing.notes + archive
    }

    private class Listing(val notes: List<NoteSummary>, val dirs: Map<String, Uri>, val vaultUri: Uri)

    private fun noteFiles(context: Context, vaultUri: Uri, folder: Uri, dirs: MutableMap<String, Uri>? = null) =
        queryChildren(context, vaultUri, folder, dirs = dirs).filter { !it.name.startsWith(".") && it.name.endsWith(".md", ignoreCase = true) }

    /**
     * The notes folder with Mail and the groups. Its subfolders (Mail, Archive, .attachments, Shared) come from the one
     * listing of the notes folder, instead of looking each up again from the vault root, and the attachments are read once.
     */
    private fun listNotesFolder(context: Context, attachments: Boolean): Result<Listing> {
        recoverNoteJournals(context)
        val vaultUri = getVaultUri(context)
            ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
        val subfolder = openOrCreateNotesFolder(context).getOrElse { return Result.failure(it) }
        val dirs = HashMap<String, Uri>()
        val children = noteFiles(context, vaultUri, subfolder.uri, dirs)
        val files = if (attachments) snapshotAttachments(context, vaultUri, dirs) else null
        val own = buildNoteSummaries(context, children, files)
        // Mail to JotDrop puts its notes in the Mail folder, like the web app and the plugins; they belong in the list with the rest.
        val mail = dirs["Mail"]?.let { buildNoteSummaries(context, noteFiles(context, vaultUri, it), files) }.orEmpty()
        val shared = sharedNotes(context, vaultUri, dirs["Shared"], attachments)
        return Result.success(Listing(own + mail + shared, dirs, vaultUri))
    }

    /**
     * List notes in the given [folder]. NOTES uses the existing pipeline
     * (creates the notes folder on first run). ARCHIVE/TRASH return notes
     * from those folders if present; absent → empty list without creation.
     */
    fun listNotes(context: Context, folder: NoteFolder): Result<List<NoteSummary>> {
        return when (folder) {
            NoteFolder.NOTES -> listNotes(context)
            NoteFolder.ARCHIVE, NoteFolder.TRASH -> {
                val vaultUri = getVaultUri(context)
                    ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
                val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return Result.success(emptyList())
                val folderPath = folderPath(context, folder)
                val folderDoc = traverseSubfolder(context, tree, folderPath) ?: return Result.success(emptyList())
                Result.success(buildNoteSummaries(context, noteFiles(context, vaultUri, folderDoc.uri), snapshotAttachments(context, vaultUri)))
            }
        }
    }

    /**
     * The archived notes that have a label, for the end of an open label. Not under noteWriteMutex: the first time every note
     * of the archive is read, which takes long with thousands, and a tick or a pin must not wait for that.
     */
    suspend fun listLabelArchive(context: Context): List<NoteSummary> {
        val vaultUri = getVaultUri(context) ?: return emptyList()
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return emptyList()
        val folder = traverseSubfolder(context, tree, folderPath(context, NoteFolder.ARCHIVE)) ?: return emptyList()
        val labelled = try {
            noteFiles(context, vaultUri, folder.uri).filter { child ->
                currentCoroutineContext().ensureActive()
                val preview = cachedPreview(context, child)
                ArchiveInLabel.mayHaveLabel(preview) && FrontmatterParser.parse(preview).meta.labels.isNotEmpty()
            }.also { NotePreviewCache.allNotesRead() }
        } finally {
            // Also when stopped halfway, by opening a note or leaving the app: what was read need not be read again.
            NotePreviewCache.save(context)
        }
        if (labelled.isEmpty()) return emptyList()
        return buildNoteSummaries(context, labelled, snapshotAttachments(context, vaultUri))
    }

    /** Whether [uri] is a note in the Archive folder, by its place in the folder (as [spaceIdOf] does): no provider is asked. */
    fun isArchived(context: Context, uri: Uri?): Boolean = uri != null && runCatching {
        ArchiveInLabel.isArchived(DocumentsContract.getDocumentId(uri), DocumentsContract.getTreeDocumentId(getVaultUri(context)), getSubfolder(context))
    }.getOrDefault(false)

    /** Unchanged notes (same modified time and size) come from the preview cache instead of being opened again. */
    private fun cachedPreview(context: Context, child: ChildDoc): String =
        NotePreviewCache.get(context, child.uri, child.lastModified, child.size)
            ?: readPreview(context, child.uri).also { NotePreviewCache.put(context, child.uri, child.lastModified, child.size, it) }

    private fun buildNoteSummaries(
        context: Context,
        children: List<ChildDoc>,
        // The attachments of the listing, read once; a group's notes show the attachments of that group. Null: only what
        // Ask JotDrop uses (title, labels, time), without the card's text, links and attachments.
        attachments: Map<String, Uri>?,
    ): List<NoteSummary> {
        val summaries = children.map { child ->
            val parsed = FrontmatterParser.parse(cachedPreview(context, child))
            if (attachments == null) return@map NoteSummary(child.uri, child.name, child.lastModified, extractTitle(parsed.body, child.name), "", meta = parsed.meta, size = child.size)
            val firstImage = findEmbeddedImageBasenames(parsed.body).firstOrNull()
            // Also in a note with a photo: its card shows the recording when images are off.
            val firstAudio = findEmbeddedAudioBasenames(parsed.body).firstOrNull()
            NoteSummary(
                uri = child.uri,
                filename = child.name,
                lastModified = child.lastModified,
                title = extractTitle(parsed.body, child.name),
                snippet = extractSnippet(parsed.body),
                urls = extractUrls(parsed.body),
                meta = parsed.meta,
                thumbnailBasename = firstImage,
                thumbnailUri = firstImage?.let { attachments[it] },
                audioBasename = firstAudio,
                audioUri = firstAudio?.let { attachments[it] },
                documents = findEmbeddedDocumentBasenames(parsed.body).mapNotNull { name -> attachments[name]?.let { NoteDocument(name, it, attachmentSize(it)) } },
                size = child.size,
                // All embeds, not only the first photo: a drawing first must not hide a photo further down.
                aiKinds = collectEmbedBasenames(parsed.body) { attachments.containsKey(it) }.mapNotNullTo(HashSet()) { AiParts.fileKind(it)?.first },
            )
        }
        NotePreviewCache.save(context)
        return summaries
    }

    /**
     * A listed note's whole text, for Ask JotDrop: from the preview cache when that holds the whole file (a file of
     * at most PREVIEW_MAX_BYTES, unchanged in time and size since it was listed), or null: then read it with readNote.
     * A note with a save still in its journal gives null, so readNote deals with the journal first. (10 Nov 2026: reading 496
     * notes one by one took 12 to 27 seconds on Eric's phone.)
     */
    fun cachedNoteText(context: Context, note: NoteSummary): String? {
        if (note.size !in 1..PREVIEW_MAX_BYTES.toLong() || noteJournal(context).baseFile.exists() || parkedJournal(context, note.uri).baseFile.exists()) return null
        return NotePreviewCache.get(context, note.uri, note.lastModified, note.size)?.takeIf { it.isNotEmpty() }
    }

    /** One note as a card would show it, without listing the folder: for a request about that note only. */
    fun noteSummary(context: Context, uri: Uri): NoteSummary? {
        val name = runCatching { DocumentFile.fromSingleUri(context, uri)?.name }.getOrNull() ?: return null
        return refreshNoteSummary(context, NoteSummary(uri, name, 0L, "", ""))
    }

    /** Refresh one changed card without reopening every note in the vault. */
    fun refreshNoteSummary(context: Context, note: NoteSummary): NoteSummary? {
        val preview = readPreview(context, note.uri)
        if (preview.isEmpty()) return null
        val parsed = FrontmatterParser.parse(preview)
        return note.copy(
            title = extractTitle(parsed.body, note.filename),
            snippet = extractSnippet(parsed.body),
            urls = extractUrls(parsed.body),
            meta = parsed.meta,
            lastModified = lastModified(context, note.uri, note.lastModified),
        )
    }

    fun lastModified(context: Context, uri: Uri, fallback: Long): Long = try {
        DocumentFile.fromSingleUri(context, uri)?.lastModified()?.takeIf { it > 0 } ?: fallback
    } catch (_: Exception) {
        fallback
    }

    /** Files of a folder; its subfolders by name go into [dirs] when given, so a listing does not look them up again. */
    private fun queryChildren(context: Context, treeUri: Uri, parentUri: Uri, strict: Boolean = false, dirs: MutableMap<String, Uri>? = null): List<ChildDoc> {
        val docId = DocumentsContract.getDocumentId(parentUri)
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            DocumentsContract.Document.COLUMN_SIZE,
        )
        val out = mutableListOf<ChildDoc>()
        try {
            val cursor = context.contentResolver.query(childrenUri, projection, null, null, null) ?: error("Kan de notitiemap niet lezen.")
            cursor.use {
                while (cursor.moveToNext()) {
                    val id = cursor.getString(0) ?: continue
                    val name = cursor.getString(1) ?: continue
                    val mime = cursor.getString(2) ?: ""
                    val mtime = if (cursor.isNull(3)) 0L else cursor.getLong(3)
                    val size = if (cursor.isNull(4)) -1L else cursor.getLong(4)
                    val uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, id)
                    if (mime == DocumentsContract.Document.MIME_TYPE_DIR) { dirs?.put(name, uri); continue }
                    out.add(ChildDoc(uri, name, mtime, size))
                }
            }
        } catch (e: Exception) {
            if (strict) throw e
            // Cursor kan falen bij intrekken van permissies; lege lijst voorkomt crash.
            NotePreviewCache.listingFailed()
        }
        return out
    }

    /** [notesDirs]: the subfolders of the notes folder from a listing; the legacy `.attachments` is one of them. */
    private fun snapshotAttachments(context: Context, vaultUri: Uri, notesDirs: Map<String, Uri>? = null): Map<String, Uri> {
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return emptyMap()
        val result = HashMap<String, Uri>()
        val legacy = legacyAssetsPath(context)
        // Legacy-locatie eerst; de effectieve map overschrijft daarna bij gelijke
        // basenames (deterministische volgorde, pariteit met de plugin). Zo blijven
        // oude notities die naar `.attachments` wijzen renderen én wint de
        // ingestelde map wanneer dezelfde basename op beide plekken bestaat.
        for (path in listOf(legacy, resolveAssetsFolder(context)).distinct()) {
            val folder = if (path == legacy && notesDirs != null) notesDirs[".attachments"] ?: continue
                else traverseSubfolder(context, tree, path)?.uri ?: continue
            for (child in rememberSizes(queryChildren(context, vaultUri, folder))) {
                result[child.name] = child.uri
            }
        }
        return result
    }

    /**
     * Eén gecachte attachment-index voor de editor. Een losse [findAttachmentUri]
     * doet meerdere SAF-queries per afbeelding; bij swipen blokkeerde dat eerder
     * de Compose UI-thread. Deze snapshot wordt op Dispatchers.IO opgebouwd en
     * daarna voor alle notities binnen dezelfde editorsessie hergebruikt.
     */
    fun listAttachmentUris(context: Context, spaceId: String? = null): Map<String, Uri> {
        val vaultUri = getVaultUri(context) ?: return emptyMap()
        return if (spaceId != null) spaceAttachments(context, vaultUri, spaceId) else snapshotAttachments(context, vaultUri)
    }

    private val spaceFolder = Regex("/Shared/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/")
    /** The shared group a note's file is in, from its place in the folder; null for an own note. */
    fun spaceIdOf(uri: Uri?): String? = uri?.let { note -> runCatching { spaceFolder.find(DocumentsContract.getDocumentId(note))?.groupValues?.get(1) }.getOrNull() }
    /** A note whose file is the group's: a conflict copy is only on this phone. */
    fun deletesForEveryone(uri: Uri?): Boolean = spaceIdOf(uri) != null && uri?.toString()?.contains(".cloud-conflict-") != true
    private fun spacePath(context: Context, spaceId: String) = "${getSubfolder(context).trimEnd('/')}/Shared/$spaceId"

    private fun spaceAttachments(context: Context, vaultUri: Uri, spaceId: String): Map<String, Uri> {
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return emptyMap()
        val folder = traverseSubfolder(context, tree, "${spacePath(context, spaceId)}/attachments") ?: return emptyMap()
        return rememberSizes(queryChildren(context, vaultUri, folder.uri)).associate { it.name to it.uri }
    }

    /** Sizes of attachment files from the last listing of their folder, so a card shows them without asking again. */
    private val attachmentSizes = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private fun rememberSizes(children: List<ChildDoc>): List<ChildDoc> {
        for (child in children) if (child.size >= 0) attachmentSizes[child.uri.toString()] = child.size
        return children
    }
    /** The size of an attachment from the last listing, or -1 when it was not listed. */
    fun attachmentSize(uri: Uri): Long = attachmentSizes[uri.toString()] ?: -1L

    /** The notes of every group this phone knows, among the own notes: like Keep, they are simply there. */
    /**
     * The notes of every group this phone knows, among the own notes: like Keep, they are simply there. [sharedDir] is the
     * Shared folder from the listing of the notes folder (none: no group has notes here).
     */
    private fun sharedNotes(context: Context, vaultUri: Uri, sharedDir: Uri?, attachments: Boolean): List<NoteSummary> {
        val spaces = CloudSpacesFlow.known(context)
        if (sharedDir == null || spaces.isEmpty()) return emptyList()
        val spaceDirs = HashMap<String, Uri>()
        queryChildren(context, vaultUri, sharedDir, dirs = spaceDirs)
        return spaces.flatMap { space ->
            val folder = spaceDirs[space.id] ?: return@flatMap emptyList()
            val inner = HashMap<String, Uri>()
            val children = noteFiles(context, vaultUri, folder, inner)
            val files = if (attachments) inner["attachments"]?.let { dir -> rememberSizes(queryChildren(context, vaultUri, dir)).associate { it.name to it.uri } }.orEmpty() else null
            val mark = NoteSpace(space.id, space.name, space.others, space.frozen, space.gone)
            buildNoteSummaries(context, children, files).map { it.copy(space = mark) }
        }
    }

    fun noteCountInSpace(context: Context, spaceId: String): Int {
        val vaultUri = getVaultUri(context) ?: return 0
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return 0
        val folder = traverseSubfolder(context, tree, spacePath(context, spaceId)) ?: return 0
        return queryChildren(context, vaultUri, folder.uri).count { !it.name.startsWith(".") && it.name.endsWith(".md", ignoreCase = true) }
    }

    /**
     * Into a group's folder, destination first: a crash leaves a double note, never a lost one. What is per person stays
     * behind, and a reminder too, because it would go off for everyone. The attachments are copied; the originals stay,
     * so another note that shows them keeps working.
     */
    fun moveNoteToSpace(context: Context, uri: Uri, spaceId: String): Result<Unit> = runCatching {
        synchronized(cloudFileLock) {
            val content = readNote(context, uri).getOrThrow()
            val parsed = FrontmatterParser.parse(content)
            val shared = FrontmatterWriter.apply(content, parsed.meta.copy(pinned = false, order = null, reminder = null, reminderRepeat = null, reminderUntil = null, reminderLimit = null, reminderDone = 0), emptyList())
            val vaultUri = requireNotNull(getVaultUri(context)) { "Geen vault-map gekozen." }
            val tree = requireNotNull(DocumentFile.fromTreeUri(context, vaultUri)) { "Vault-map kan niet worden geopend." }
            val attachments = listAttachmentUris(context)
            val folder = getOrCreateAttachmentsFolder(context, spaceId).getOrThrow()
            for (name in findEmbeddedAttachmentBasenames(content)) {
                val source = attachments[name] ?: continue
                if (folder.findFile(name) != null) continue
                val copy = requireNotNull(folder.createFile(context.contentResolver.getType(source) ?: "application/octet-stream", name)) { "Kan bijlage niet kopieren." }
                context.contentResolver.openInputStream(source).use { input -> context.contentResolver.openOutputStream(copy.uri, "wt").use { output -> input!!.copyTo(output!!) } }
            }
            val target = requireNotNull(findOrCreateSubfolder(context, tree, spacePath(context, spaceId))) { "Doelmap kon niet worden aangemaakt." }
            val source = requireNotNull(DocumentFile.fromSingleUri(context, uri)) { "Bronbestand niet gevonden." }
            val file = requireNotNull(target.createFile("text/markdown", uniqueFilename(context, target, source.name ?: "${System.currentTimeMillis()}.md"))) { "Bestand kon niet worden aangemaakt in doelmap." }
            context.contentResolver.openOutputStream(file.uri, "wt").use { it!!.write(shared.toByteArray(Charsets.UTF_8)) }
            check(readNote(context, file.uri).getOrNull() == shared) { "Doelbestand verificatie mislukt." }
            check(source.delete()) { "Origineel bestand kon niet worden verwijderd." }
            // Its labels stay behind in your own list (R2), unless it came from another group. Never a failed move.
            runCatching { if (!inGroup(context, uri)) LabelList.keep(context, parsed.meta.labels) }
            CloudSyncManager.request(context)
        }
    }

    /** A note out of its group, into the own notes, with copies of its attachments. */
    fun moveNoteOutOfSpace(context: Context, uri: Uri, spaceId: String, keepSource: Boolean): Result<Unit> = runCatching {
        synchronized(cloudFileLock) {
            val content = readNote(context, uri).getOrThrow()
            val attachments = listAttachmentUris(context, spaceId)
            val own = getOrCreateAttachmentsFolder(context).getOrThrow()
            for (name in findEmbeddedAttachmentBasenames(content)) {
                val source = attachments[name] ?: continue
                if (own.findFile(name) != null) continue
                val copy = requireNotNull(own.createFile(context.contentResolver.getType(source) ?: "application/octet-stream", name)) { "Kan bijlage niet kopieren." }
                context.contentResolver.openInputStream(source).use { input -> context.contentResolver.openOutputStream(copy.uri, "wt").use { output -> input!!.copyTo(output!!) } }
            }
            moveNoteToPath(context, uri, getSubfolder(context).trimEnd('/'), keepSource = keepSource, unique = true).getOrThrow()
        }
    }

    /** The folder of a group this phone leaves behind: its notes kept as own notes first, or simply removed. */
    fun releaseSpaceFolder(context: Context, spaceId: String, keep: Boolean): Result<Unit> = runCatching {
        synchronized(cloudFileLock) {
            val vaultUri = requireNotNull(getVaultUri(context)) { "Geen vault-map gekozen." }
            val tree = requireNotNull(DocumentFile.fromTreeUri(context, vaultUri)) { "Vault-map kan niet worden geopend." }
            val folder = traverseSubfolder(context, tree, spacePath(context, spaceId)) ?: return@synchronized
            if (keep) for (child in queryChildren(context, vaultUri, folder.uri)) {
                if (!child.name.startsWith(".") && child.name.endsWith(".md", ignoreCase = true)) moveNoteOutOfSpace(context, child.uri, spaceId, keepSource = false).getOrThrow()
            }
            check(folder.delete()) { "De map kon niet worden verwijderd." }
            CloudSyncManager.request(context)
        }
    }

    private data class ChildDoc(val uri: Uri, val name: String, val lastModified: Long, val size: Long = -1L)

    fun readNote(context: Context, uri: Uri): Result<String> {
        // Een halve notitie mag niet verder (archief/prullenbak kopieert en wist de bron).
        if (!recoverNoteJournals(context)) {
            return Result.failure(IllegalStateException(context.getString(R.string.error_interrupted_save)))
        }
        val parked = parkedJournal(context, uri)
        if (parked.baseFile.exists()) {
            // Deze notitie zelf wel meteen opnieuw proberen (Try again), los van de wachttijd voor de rest.
            synchronized(cloudFileLock) { recoverJournal(context, parked) }
            if (parked.baseFile.exists()) {
                return Result.failure(ParkedSaveException(context.getString(R.string.error_parked_save, noteName(uri))))
            }
        }
        return try {
            val text = context.contentResolver.openInputStream(uri)?.use { input ->
                input.readBytes().toString(Charsets.UTF_8)
            } ?: return Result.failure(IllegalStateException("Kan bestand niet openen."))
            Result.success(text)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    fun updateNote(context: Context, uri: Uri, content: String): Result<Unit> {
        synchronized(cloudFileLock) {
        return try {
            if (!writeNoteBytes(context, uri, content.toByteArray(Charsets.UTF_8))) {
                return Result.failure(IllegalStateException("Kan niet schrijven naar bestand."))
            }
            CloudSyncManager.request(context)
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(e)
        }
        }
    }

    /**
     * SAF heeft geen atomaire vervanging: "wt" leegt het bestand vóór de write,
     * dus een procesdood daartussen liet een lege of halve notitie achter. De
     * nieuwe inhoud staat daarom eerst in een journaal in appopslag (buiten de
     * vault); [recoverNoteJournals] maakt een onderbroken write af.
     */
    private fun noteJournal(context: Context) = AtomicFile(File(context.noBackupFilesDir, "note-write.journal"))

    private fun writeNoteBytes(context: Context, uri: Uri, bytes: ByteArray): Boolean {
        check(recoverNoteJournals(context)) { context.getString(R.string.error_interrupted_save) }
        val journal = noteJournal(context)
        val output = journal.startWrite()
        try {
            val body = JOURNAL_MAGIC + uri.toString().toByteArray(Charsets.UTF_8) + JOURNAL_SEPARATOR + bytes
            output.write(body)
            // Oude AtomicFile (API 26-29) schrijft direct naar het journaal; de CRC herkent een afgebroken journaal.
            output.write(ByteBuffer.allocate(4).putInt(journalCrc(body, body.size)).array())
            output.fd.sync()
            journal.finishWrite(output)
        } catch (e: Exception) {
            journal.failWrite(output)
            throw e
        }
        // AtomicFile synct de map niet; zonder deze sync kan stroomverlies de rename
        // van het journaal kwijtraken terwijl de "wt"-truncatie wel op schijf staat.
        runCatching {
            val dir = Os.open(journal.baseFile.parent, OsConstants.O_RDONLY, 0)
            try { Os.fsync(dir) } finally { Os.close(dir) }
        }
        // Bij een exception blijft het journaal staan, zodat de write later alsnog wordt afgemaakt.
        val written = writeSynced(context, uri, bytes)
        journal.delete()
        // Een ouder geparkeerd journaal mag deze nieuwere inhoud later niet meer aanvullen.
        if (written) parkedJournal(context, uri).delete()
        return written
    }

    private fun writeSynced(context: Context, uri: Uri, bytes: ByteArray): Boolean {
        val out = context.contentResolver.openOutputStream(uri, "wt") ?: return false
        out.use {
            it.write(bytes)
            (it as? FileOutputStream)?.let { file -> runCatching { file.fd.sync() } }
        }
        return true
    }

    /**
     * Maakt een door procesdood onderbroken notitie-write af. Alleen als de
     * notitie nu leeg of een begin van de bedoelde inhoud is, wordt die inhoud
     * opnieuw geschreven; anders is de write nooit begonnen of heeft iets anders
     * het bestand gewijzigd, en blijft het bestand ongemoeid. Mislukt dat afmaken,
     * of is de vault-map onbereikbaar (SD-kaart, toestemming, hernoemd), dan wordt
     * het journaal per notitie geparkeerd en later afgemaakt, zonder andere writes
     * te blokkeren; [readNote] weigert zolang die ene notitie. Geparkeerde journalen
     * worden hooguit eens per [PARKED_RETRY_MS] opnieuw geprobeerd. Geeft false als
     * het journaal niet geparkeerd kon worden en dus nog openstaat.
     */
    private fun recoverNoteJournals(context: Context): Boolean {
        val journal = noteJournal(context)
        val parkedDir = File(context.noBackupFilesDir, PARKED_JOURNAL_DIR)
        val retryParked = SystemClock.elapsedRealtime() >= parkedRetryAt
        if (!journal.baseFile.exists() && (!retryParked || parkedDir.list().isNullOrEmpty())) return true
        synchronized(cloudFileLock) {
        // Vóór het actieve journaal opgehaald: een net geparkeerde notitie krijgt pas bij een volgende ronde een nieuwe poging.
        val parked = if (retryParked) parkedJournalFiles(context) else emptyList()
        var recovered = !journal.baseFile.exists() || recoverJournal(context, journal)
        if (retryParked) {
            parked.forEach {
                if (!recoverJournal(context, AtomicFile(it))) recovered = false
            }
            parkedRetryAt = SystemClock.elapsedRealtime() + PARKED_RETRY_MS
        }
        return recovered
        }
    }

    /** Voor cloud-sync: ook een geparkeerde notitie kan half zijn en mag niet worden geüpload. */
    fun recoverInterruptedNoteWrite(context: Context): Boolean {
        // Sync draait zelden en zegt "probeer opnieuw": dan ook echt opnieuw proberen, zonder wachttijd.
        parkedRetryAt = 0L
        return recoverNoteJournals(context) && parkedJournalFiles(context).isEmpty()
    }

    /** Melding bij een geblokkeerde sync: noemt de geparkeerde notitie, zodat duidelijk is wat te openen. */
    fun interruptedSaveMessage(context: Context): String {
        // Het actieve journaal blokkeert alle notities; dan helpt het openen van één geparkeerde notitie niet.
        if (noteJournal(context).baseFile.exists()) return context.getString(R.string.error_interrupted_save)
        val parked = parkedJournalFiles(context).firstNotNullOfOrNull { file ->
            runCatching { parseJournal(AtomicFile(file).readFully()) }.getOrNull()?.first
        } ?: return context.getString(R.string.error_interrupted_save)
        // Zonder bestand is er geen kaart om te openen; dan helpt alleen de map weer bereikbaar maken.
        val exists = runCatching { DocumentFile.fromSingleUri(context, parked)?.exists() == true }.getOrDefault(false)
        return context.getString(if (exists) R.string.error_parked_save else R.string.error_parked_save_missing, noteName(parked))
    }

    /** Readnote weigert een notitie met een geparkeerde, nog niet afgemaakte opslag. */
    class ParkedSaveException(message: String) : IllegalStateException(message)

    sealed interface ParkedResolution {
        data class Copied(val name: String) : ParkedResolution
        /** Journaal weg zonder kopie: verworpen, of er was niets te bewaren. */
        object Released : ParkedResolution
    }

    /**
     * Uitweg voor een geparkeerde notitie: bewaart de onvolledig opgeslagen
     * wijziging als `<naam> (recovered).md` en geeft de notitie vrij zoals ze nu
     * is (leeg of afgekapt). Bewust altijd een kopie en geen nieuwe afmaakpoging:
     * die laat het journaal vervallen als de notitie intussen elders is gewijzigd.
     */
    fun keepParkedSaveAsCopy(context: Context, uri: Uri): Result<ParkedResolution> {
        synchronized(cloudFileLock) {
        val parked = parkedJournal(context, uri)
        val data = try {
            parked.readFully()
        } catch (_: FileNotFoundException) {
            return Result.success(ParkedResolution.Released)
        } catch (e: IOException) {
            return Result.failure(e)
        }
        val bytes = parseJournal(data)?.second
        val name = if (bytes == null || bytes.isEmpty()) {
            null
        } else {
            rescueNote(context, uri, bytes) ?: return Result.failure(IllegalStateException(context.getString(R.string.error_parked_copy)))
        }
        parked.delete()
        if (name == null) return Result.success(ParkedResolution.Released)
        CloudSyncManager.request(context)
        return Result.success(ParkedResolution.Copied(name))
        }
    }

    /** Uitweg voor een geparkeerde notitie: verwerpt de onvolledige wijziging; de notitie blijft zoals ze nu is. */
    fun discardParkedSave(context: Context, uri: Uri) {
        synchronized(cloudFileLock) { parkedJournal(context, uri).delete() }
    }

    private fun parkedJournalFiles(context: Context): List<File> =
        File(context.noBackupFilesDir, PARKED_JOURNAL_DIR).listFiles { file -> file.name.endsWith(".journal") }?.toList().orEmpty()

    /** Uri en bedoelde inhoud uit een journaal; null bij een afgebroken journaal (de write begon nooit). */
    private fun parseJournal(data: ByteArray): Pair<Uri, ByteArray>? {
        val body = when {
            !data.copyOf(JOURNAL_MAGIC.size).contentEquals(JOURNAL_MAGIC) -> data
            data.size >= JOURNAL_MAGIC.size + 4 && ByteBuffer.wrap(data, data.size - 4, 4).int == journalCrc(data, data.size - 4) ->
                data.copyOfRange(JOURNAL_MAGIC.size, data.size - 4)
            else -> ByteArray(0)
        }
        val split = body.indexOf(JOURNAL_SEPARATOR)
        if (split < 0) return null
        return Uri.parse(String(body, 0, split, Charsets.UTF_8)) to body.copyOfRange(split + 1, body.size)
    }

    private fun recoverJournal(context: Context, journal: AtomicFile): Boolean {
        val data = try {
            journal.readFully()
        } catch (_: FileNotFoundException) {
            return true
        } catch (_: IOException) {
            return false
        }
        // Afgebroken journaal (oude AtomicFile schrijft direct): de write naar de notitie begon nooit.
        val (uri, bytes) = parseJournal(data) ?: run {
            journal.delete()
            return true
        }
        val current = try {
            context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        } catch (_: Exception) {
            null
        }
        if (current == null) {
            // Bestaat de notitie nog maar is ze nu niet leesbaar: parkeren en later opnieuw proberen; alleen deze notitie blijft dicht.
            if (DocumentFile.fromSingleUri(context, uri)?.exists() == true) return parkOrRescue(context, journal, uri, data, bytes)
            // Onbereikbare map: de notitie is er misschien nog, dus niet wissen maar parkeren.
            if (!vaultTreeReachable(context, uri) && !otherVaultReachable(context, uri)) return parkJournal(context, journal, uri, data)
            // Notitie weg (bv. in Obsidian hernoemd) of andere vault gekozen (bv. de hernoemde map): bedoelde inhoud redden.
            if (bytes.isNotEmpty() && rescueNote(context, uri, bytes) == null) return parkJournal(context, journal, uri, data)
        } else if (current.size < bytes.size && current.contentEquals(bytes.copyOf(current.size))) {
            val restored = try {
                writeSynced(context, uri, bytes) &&
                    context.contentResolver.openInputStream(uri)?.use { it.readBytes() }?.contentEquals(bytes) == true
            } catch (_: Exception) {
                false
            }
            // Mislukt het afmaken, dan parkeren: anders blokkeerde dit journaal lezen, opslaan en sync van alle notities.
            if (!restored) return parkOrRescue(context, journal, uri, data, bytes)
            // Een ouder geparkeerd journaal mag deze nieuwere inhoud later niet meer aanvullen.
            parkedJournal(context, uri).takeIf { it.baseFile != journal.baseFile }?.delete()
        }
        journal.delete()
        return true
    }

    private fun journalCrc(data: ByteArray, length: Int): Int = CRC32().apply { update(data, 0, length) }.value.toInt()

    private fun parkedJournal(context: Context, uri: Uri): AtomicFile {
        val hash = MessageDigest.getInstance("SHA-256").digest(uri.toString().toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
        return AtomicFile(File(File(context.noBackupFilesDir, PARKED_JOURNAL_DIR), "$hash.journal"))
    }

    /** Zet het journaal apart per notitie; false als dat niet lukt en het journaal dus blijft blokkeren. */
    private fun parkJournal(context: Context, journal: AtomicFile, uri: Uri, data: ByteArray): Boolean {
        val parked = parkedJournal(context, uri)
        if (parked.baseFile == journal.baseFile) return true
        parked.baseFile.parentFile?.mkdirs()
        val output = try { parked.startWrite() } catch (_: IOException) { return false }
        try {
            output.write(data)
            output.fd.sync()
            parked.finishWrite(output)
        } catch (_: Exception) {
            parked.failWrite(output)
            return false
        }
        journal.delete()
        return true
    }

    /**
     * Een notitie buiten de gekozen vault staat in geen lijst en is dus niet te openen: daar redden in plaats van
     * parkeren. Pas bij een al geparkeerd journaal, zodat de notitie in die vault eerst een tweede kans krijgt.
     */
    private fun parkOrRescue(context: Context, journal: AtomicFile, uri: Uri, data: ByteArray, bytes: ByteArray): Boolean {
        val alreadyParked = journal.baseFile == parkedJournal(context, uri).baseFile
        if (!alreadyParked || bytes.isEmpty() || !otherVaultReachable(context, uri) || rescueNote(context, uri, bytes) == null) {
            return parkJournal(context, journal, uri, data)
        }
        journal.delete()
        // Een ouder geparkeerd journaal is door deze nieuwere kopie achterhaald.
        parkedJournal(context, uri).delete()
        return true
    }

    private fun vaultTreeReachable(context: Context, uri: Uri): Boolean = try {
        val treeUri = DocumentsContract.buildTreeDocumentUri(uri.authority, DocumentsContract.getTreeDocumentId(uri))
        DocumentFile.fromTreeUri(context, treeUri)?.isDirectory == true
    } catch (_: Exception) {
        false
    }

    /** Een andere, wel bereikbare vault gekozen: daar redden in plaats van voor altijd te parkeren. */
    private fun otherVaultReachable(context: Context, uri: Uri): Boolean {
        val vault = getVaultUri(context) ?: return false
        val same = runCatching { DocumentsContract.getTreeDocumentId(vault) == DocumentsContract.getTreeDocumentId(uri) }.getOrDefault(true)
        return !same && vaultTreeReachable(context, vault)
    }

    private fun noteName(uri: Uri): String = runCatching { DocumentsContract.getDocumentId(uri) }.getOrNull()
        ?.substringAfterLast('/')?.substringAfterLast(':')?.removeSuffix(".md")
        ?.takeIf { it.isNotBlank() } ?: "Note"

    /** Schrijft de bedoelde inhoud als `<naam> (recovered).md` in de notitiemap; geeft de bestandsnaam of null. */
    private fun rescueNote(context: Context, uri: Uri, bytes: ByteArray): String? {
        val folder = openOrCreateNotesFolder(context).getOrElse { return null }
        val filename = "${noteName(uri)} (recovered).md"
        val file = folder.createFile("text/markdown", filename) ?: return null
        val written = try {
            writeSynced(context, file.uri, bytes) &&
                context.contentResolver.openInputStream(file.uri)?.use { it.readBytes() }?.contentEquals(bytes) == true
        } catch (_: Exception) {
            false
        }
        if (!written) file.delete()
        return if (written) file.name ?: filename else null
    }

    /**
     * Past metadata aan op een bestaande notitie zonder de body te verliezen.
     * Leest bestand → vervangt frontmatter → schrijft terug.
     */
    fun updateNoteMeta(context: Context, uri: Uri, meta: NoteMeta): Result<Unit> {
        val current = readNote(context, uri).getOrElse { return Result.failure(it) }
        val newContent = FrontmatterWriter.apply(current, meta)
        return updateNote(context, uri, newContent)
    }

    /** Zet alleen de kleur van een bestaande notitie (kleur kiezen vanaf de kaart). */
    fun setNoteColor(context: Context, uri: Uri, color: NoteColor): Result<Unit> {
        val current = readNote(context, uri).getOrElse { return Result.failure(it) }
        val meta = FrontmatterParser.parse(current).meta
        if (meta.color == color) return Result.success(Unit)
        return updateNote(context, uri, FrontmatterWriter.apply(current, meta.copy(color = color)))
    }

    /** Zet alleen de handmatige `order`-waarde op een bestaande notitie. */
    fun setNoteOrder(context: Context, uri: Uri, order: Double): Result<Unit> {
        val current = readNote(context, uri).getOrElse { return Result.failure(it) }
        val meta = FrontmatterParser.parse(current).meta.copy(order = order)
        return updateNote(context, uri, FrontmatterWriter.apply(current, meta))
    }

    /**
     * Past een handmatige herschikking toe. [finalOrder] is de volledige lijst
     * in de nieuwe volgorde (gepind eerst); [moved] is de verplaatste notitie.
     * Berekent de nieuwe `order` ten opzichte van de buren in dezelfde sectie
     * (gepind/overige), of hernummerd de sectie als er geen numerieke ruimte is.
     */
    fun applyManualOrder(context: Context, moved: NoteSummary, finalOrder: List<NoteSummary>): Result<Map<String, Double>> {
        // The order is per person and a shared note has one file for everyone, so dragging leaves shared notes alone.
        if (moved.space != null) return Result.success(emptyMap())
        val section = finalOrder
            .filter { it.meta.pinned == moved.meta.pinned && it.space == null }
            .map { NoteOrder.OrderedNote(it.uri.toString(), NoteOrder.manualRank(it.meta.order, it.filename)) }
        return when (val plan = NoteOrder.planDrop(section, moved.uri.toString())) {
            is NoteOrder.DropPlan.Assign -> setNoteOrder(context, moved.uri, plan.order)
                .map { mapOf(moved.uri.toString() to plan.order) }
            is NoteOrder.DropPlan.Renumber -> {
                for ((key, order) in plan.assignments) {
                    val r = setNoteOrder(context, Uri.parse(key), order)
                    if (r.isFailure) return Result.failure(r.exceptionOrNull()!!)
                }
                Result.success(plan.assignments)
            }
        }
    }

    /**
     * Schakelt exact het N-de Markdown-checklist-item in de body om. Met "Move checked items to the bottom" verhuist
     * het daarbij in de notitie (de kaart, de widget: alles wat hier vinkt).
     */
    fun toggleChecklistItem(context: Context, uri: Uri, targetIndex: Int, expectedSnippet: String? = null): Result<Unit> {
        if (targetIndex < 0) {
            return Result.failure(IllegalArgumentException("Ongeldig checklist-item."))
        }
        val current = readNote(context, uri).getOrElse { return Result.failure(it) }
        val frontmatter = Regex("\\A---\\r?\\n[\\s\\S]*?\\r?\\n---(?:\\r?\\n|$)").find(current)
        val bodyStart = frontmatter?.range?.last?.plus(1) ?: 0
        val head = current.substring(0, bodyStart)
        val body = current.substring(bodyStart)
        if (expectedSnippet != null && !sameChecklistPreview(extractSnippet(body), expectedSnippet)) {
            return Result.failure(IllegalStateException(context.getString(R.string.save_conflict_title)))
        }
        val updatedBody = tickChecklistText(body, targetIndex, getMoveChecked(context))
            ?: return Result.failure(IllegalStateException("Checklist-item bestaat niet meer."))
        return updateNote(context, uri, head + updatedBody)
    }

    fun deleteNote(context: Context, uri: Uri): Result<Unit> {
        synchronized(cloudFileLock) {
            val attachments = deleteNoteFile(context, uri).getOrElse { return Result.failure(it) }
            removeUnusedAttachments(context, attachments)
            CloudSyncManager.request(context)
            return Result.success(Unit)
        }
    }

    /**
     * Deletes the note's file for good and returns the attachments it embedded, without removing them: for a run of
     * notes [removeUnusedAttachments] reads the vault once at the end, not once per note (4 Dec 2026: ~10 s for each
     * note with a picture on a phone with ~600 notes). A failed delete returns a failure and strips nothing.
     */
    private fun deleteNoteFile(context: Context, uri: Uri): Result<List<String>> {
        synchronized(cloudFileLock) {
        return try {
            val content = readNote(context, uri).getOrElse { return Result.failure(it) }
            val doc = DocumentFile.fromSingleUri(context, uri)
                ?: return Result.failure(IllegalStateException("Bestand niet gevonden."))
            if (!doc.delete()) return Result.failure(IllegalStateException("Verwijderen mislukt."))
            Result.success(findEmbeddedAttachmentBasenames(content))
        } catch (e: Exception) {
            Result.failure(e)
        }
        }
    }

    /**
     * Removes those of [names] (attachments of notes deleted for good) that no note in Notes, Archive or Trash embeds
     * any more. OG-thumbnails worden door OgFetcher gehasht op URL en kunnen dus gedeeld worden tussen kaarten met
     * dezelfde og:image: wis nooit zo'n shared file. Reads the whole vault, so call it once for a run of notes, after
     * they are gone. When a note cannot be read, nothing is removed.
     */
    fun removeUnusedAttachments(context: Context, names: Collection<String>) {
        if (names.isEmpty()) return
        synchronized(cloudFileLock) {
            try {
                val vaultUri = getVaultUri(context) ?: return
                val referenced = collectReferencedAttachments(context, vaultUri) ?: return
                val unused = names.toSet() - referenced
                if (unused.isEmpty()) return
                val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return
                // Every copy in the configured and the legacy assets folder, each folder listed once.
                for (path in listOf(resolveAssetsFolder(context), legacyAssetsPath(context)).distinct()) {
                    val folder = traverseSubfolder(context, tree, path) ?: continue
                    for (child in queryChildren(context, vaultUri, folder.uri)) {
                        if (child.name !in unused) continue
                        try {
                            DocumentsContract.deleteDocument(context.contentResolver, child.uri)
                        } catch (_: Exception) {
                        }
                    }
                }
            } catch (_: Exception) {
                // The notes are gone already; an attachment left behind is only a loose file.
            }
        }
    }

    /**
     * Verzamelt alle attachment-basenames die nog gerefereerd worden door notities
     * in de Notes-map, Archive én Trash. Gebruikt door [removeUnusedAttachments]
     * om gedeelde OG-thumbnails te beschermen.
     */
    private fun collectReferencedAttachments(
        context: Context,
        vaultUri: Uri,
    ): Set<String>? {
        val result = HashSet<String>()

        val notesFolder = openNotesFolder(context).getOrNull()
        if (notesFolder != null) {
            for (child in queryChildren(context, vaultUri, notesFolder.uri, strict = true)) {
                if (child.name.startsWith(".") || !child.name.endsWith(".md", true)) continue
                val body = readNote(context, child.uri).getOrNull() ?: return null
                result.addAll(findEmbeddedAttachmentBasenames(body))
            }
        }

        val tree = DocumentFile.fromTreeUri(context, vaultUri)
        if (tree == null) return null
        for (path in listOf("/Archive", "/Trash")) {
            val sub = traverseSubfolder(context, tree, getSubfolder(context).trimEnd('/') + path)
            if (sub != null) {
                for (child in queryChildren(context, vaultUri, sub.uri, strict = true)) {
                    if (!child.name.endsWith(".md", true)) continue
                    val body = readNote(context, child.uri).getOrNull() ?: return null
                    result.addAll(findEmbeddedAttachmentBasenames(body))
                }
            }
        }

        return result
    }

    // ── Labels ──────────────────────────────────────────────────────────────

    private fun labelsKey(context: Context): String? {
        val vaultUri = getVaultUri(context) ?: return null
        return "collections_${vaultUri}_${getSubfolder(context)}"
    }

    /**
     * Persistente labels geschaard per vault+subfolder via SharedPreferences.
     * Geen SAF-IO op de hoofdthread. With JotDrop Cloud the register follows the cloud's list ([LabelList]), and the
     * labels the last scan saw on notes are shown with it (they go into the list at a sync, R6).
     */
    fun getLabels(context: Context): List<String> =
        (labelRegister(context) + labelsOnNotes(context).values.flatten()).distinctBy { it.lowercase() }

    /** The register alone. */
    internal fun labelRegister(context: Context): List<String> {
        val key = labelsKey(context) ?: return emptyList()
        val raw = PreferenceManager.getDefaultSharedPreferences(context)
            .getString(key, null) ?: return emptyList()
        return raw.split("\n").filter { it.isNotBlank() }
    }

    /** With JotDrop Cloud: the register follows the list ([LabelList], under its lock). */
    internal fun mirrorLabels(context: Context, labels: List<String>) {
        if (labels != labelRegister(context)) saveLabels(context, labels).getOrThrow()
    }

    /** With JotDrop Cloud: the labels the last scan saw per note in Notes, Archive and Mail, for one register. In memory only. */
    @Volatile private var labelsSeen: Pair<String, Map<Uri, List<String>>>? = null

    /** Shown with the register, and the notes R6 reads again after a sync ([LabelList.push]); never sent as they are. */
    internal fun labelsOnNotes(context: Context): Map<Uri, List<String>> = labelsSeen?.takeIf { it.first == labelsKey(context) }?.second.orEmpty()

    /** The folders a label lives in: Notes, Archive, Trash and Mail (only the notes right in them; a group's labels are not yours). */
    private fun labelFolders(context: Context, trash: Boolean = true): List<String> =
        NoteFolder.entries.filter { trash || it != NoteFolder.TRASH }.map { folderPath(context, it) } + "${folderPath(context, NoteFolder.NOTES)}/Mail"

    /**
     * Discover only dedicated collection memberships, never ordinary tags, per note. Call on IO.
     * Runs without noteWriteMutex: a note being written reads as empty or as a beginning without the
     * closing `---`, so it gives no labels, never a wrong one. [cloud]: Notes, Archive and Mail without conflict
     * copies, and a note that cannot be read is left out; without: Notes, Archive and Trash, as before.
     */
    private suspend fun listLabels(context: Context, cloud: Boolean): Result<Map<Uri, List<String>>> = runCatching {
        val vaultUri = getVaultUri(context) ?: error("Geen vault-map gekozen.")
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: error("Vault-map kan niet worden geopend.")
        val labels = LinkedHashMap<Uri, List<String>>()
        for (path in if (cloud) labelFolders(context, trash = false) else NoteFolder.entries.map { folderPath(context, it) }) {
            val directory = traverseSubfolder(context, tree, path) ?: continue
            for (child in queryChildren(context, vaultUri, directory.uri, strict = true)) {
                // A newer reload cancels this one; without the lock nothing else stops an outdated scan.
                currentCoroutineContext().ensureActive()
                if (child.name.startsWith(".") || !child.name.endsWith(".md", true)) continue
                if (cloud && (child.name.contains(".cloud-conflict-") || child.name.contains(".cloud-recovery-"))) continue
                // The board and the archive were read just before this: opening every note again took 2 minutes with 3,300 notes.
                var text = NotePreviewCache.get(context, child.uri, child.lastModified, child.size)
                // Empty also stands for a card that could not be read; readNote says which it is.
                if (text.isNullOrEmpty()) {
                    val note = readNote(context, child.uri)
                    // Eén geparkeerde notitie mag het verversen niet blokkeren; bestaande labels blijven in het register.
                    if (note.exceptionOrNull() is ParkedSaveException || cloud && note.isFailure) continue
                    text = note.getOrThrow()
                    if (text.isNotEmpty()) NotePreviewCache.put(context, child.uri, child.lastModified, child.size, text)
                }
                if (!ArchiveInLabel.mayHaveLabel(text)) continue
                FrontmatterParser.parse(text).meta.labels.takeIf { it.isNotEmpty() }?.let { labels[child.uri] = it }
            }
        }
        labels
    }.also { NotePreviewCache.save(context) }

    /**
     * Slaat labels persistent op via SharedPreferences. Retourneert Result<Unit>
     * — geen fouten worden geblokkeerd of genegeerd.
     */
    private fun saveLabels(context: Context, labels: List<String>): Result<Unit> {
        val key = labelsKey(context) ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
        return try {
            PreferenceManager.getDefaultSharedPreferences(context)
                .edit()
                .putString(key, labels.distinctBy { it.lowercase() }.joinToString("\n"))
                .commit().also { if (!it) error("Labels konden niet worden opgeslagen.") }
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun addLabel(context: Context, label: String): Result<Unit> = noteWriteMutex.withLock {
        // The Keystore is not for the main thread, and Ask JotDrop calls this from it.
        withContext(Dispatchers.IO) {
            runCatching {
                require(LabelNames.validate(label)) { "Ongeldig label." }
                if (!LabelList.made(context, label)) saveLabels(context, labelRegister(context) + label).getOrThrow()
            }
        }
    }

    /** Raised (under noteWriteMutex) after every rename or delete, the only ways a label leaves the register. */
    @Volatile private var labelRemovals = 0

    /**
     * Scans without noteWriteMutex and locks only the save. Under the lock the scan held up trash,
     * archive and the next card list for 10 to 14 s on a phone with ~570 notes (19 nov 2026).
     */
    suspend fun refreshLabels(context: Context): Result<Unit> {
        val scopeKey = labelsKey(context)
        val removals = labelRemovals
        // With JotDrop Cloud the scan adds nothing to the register: a label deleted on another device would come back
        // from notes that have not synced yet. What it sees is shown, and goes into the list at a sync (R6).
        val cloud = runCatching { LabelList.connected(context) }.getOrElse { return Result.failure(it) }
        val found = listLabels(context, cloud).getOrElse { return Result.failure(it) }
        return noteWriteMutex.withLock {
            val current = labelRegister(context)
            // A rename or delete during the scan: the scan may still hold the old label; skip, the next reload scans again.
            if (scopeKey != labelsKey(context) || removals != labelRemovals) return@withLock Result.success(Unit)
            labelsSeen = if (cloud && scopeKey != null) scopeKey to found else null
            if (cloud) return@withLock Result.success(Unit)
            // Labels added during the scan stay; the scan only adds.
            val labels = (current + found.values.flatten()).distinctBy { it.lowercase() }
            if (labels == current) Result.success(Unit) else saveLabels(context, labels)
        }
    }

    /**
     * Paper drawer: sets or clears `expires`. A date also puts the note in the Paper drawer, and with a
     * [warnLead] the warning replaces the note's reminder. Returns the reminder to schedule (null = none changed).
     */
    suspend fun setExpires(context: Context, uri: Uri, expires: String?, warnLead: String?): Result<String?> = noteWriteMutex.withLock {
        runCatching {
            var content = FrontmatterWriter.applyExpires(readNote(context, uri).getOrThrow(), expires)
            val day = PaperDrawer.validExpires(expires)
            var reminder: String? = null
            if (day != null) {
                val meta = FrontmatterParser.parse(content).meta
                content = FrontmatterWriter.applyLabels(content, PaperDrawer.withLabel(meta.labels))
                reminder = PaperDrawer.warnReminder(day, warnLead)
                if (reminder != null) {
                    content = FrontmatterWriter.apply(content, FrontmatterParser.parse(content).meta.copy(
                        reminder = reminder, reminderRepeat = null, reminderUntil = null, reminderLimit = null, reminderDone = 0,
                    ))
                }
            }
            updateNote(context, uri, content).getOrThrow()
            reminder
        }
    }

    suspend fun updateLabels(context: Context, uri: Uri, added: Set<String>, removed: Set<String>): Result<List<String>> = noteWriteMutex.withLock {
        runCatching {
            require((added + removed).all { LabelNames.validate(it) }) { "Ongeldig label." }
            val current = readNote(context, uri).getOrThrow()
            val meta = FrontmatterParser.parse(current).meta
            val labels = LabelNames.applyChanges(meta.labels, added, removed)
            if (labels != meta.labels) updateNote(context, uri, FrontmatterWriter.applyLabels(current, labels)).getOrThrow()
            // A label taken off its last card stays (R2); one on a group's note is not yours (V3 of PR #222).
            runCatching { if (!inGroup(context, uri)) LabelList.keep(context, meta.labels.filter { old -> labels.none { it.equals(old, true) } }) }
            labels
        }
    }

    /** A note in a shared group's folder: its labels are not in your own list. In doubt it counts as one: the list stays as it is. */
    private fun inGroup(context: Context, uri: Uri): Boolean =
        runCatching { CloudListLinks.cloudPath(context, uri, allowPreserved = true)?.let(CloudSyncEngine::isSpacePath) == true }.getOrDefault(true)

    /**
     * A small drawer picked for a note ([uri], null for a new own note) is made on purpose (5.4): a hard add when the list
     * does not have it yet. Only with a cloud, and not for a group's note.
     */
    internal fun pickedDrawer(context: Context, label: String, uri: Uri? = null) {
        try {
            if (PaperDrawer.drawerName(label).isEmpty() || uri != null && inGroup(context, uri) ||
                labelRegister(context).any { CloudLabels.key(it) == CloudLabels.key(label) }) return
            LabelList.made(context, label)
        } catch (_: Exception) { /* It goes into the list from its note at the next sync (R6). */ }
    }

    /**
     * Hernoemt label [old] naar [new] in het register én in de metadata
     * van alle notities in Notes/Archive/Trash/Mail onder [noteWriteMutex].
     *
     * [new] = null → verwijdert het label uit het register én uit alle
     * notities (notities en hun tags blijven behouden).
     *
     * Behoudt het lichaam (body) van elke notitie; bij partiële mislukkingen
     * wordt het register OUD gehouden en het aantal failures gerapporteerd.
     *
     * A note that [NotePreviewCache] knows without the label is not opened; what is written was always just read.
     */
    suspend fun renameLabel(context: Context, old: String, new: String?): Result<Unit> {
        return noteWriteMutex.withLock {
            runCatching {
                require(new == null || LabelNames.validate(new)) { "Ongeldig label." }
                val vaultUri = getVaultUri(context) ?: error("Geen vault-map gekozen.")
                val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: error("Vault-map kan niet worden geopend.")
                // Failed reads/writes retain the old registry entry so the operation can be retried.
                var parked: Throwable? = null
                // Opening every note took a minute and a half with 3,500 notes, and every save waited for it. With a save cut
                // off halfway, what is remembered can be half a note without its label: then every note is opened.
                val remembered = recoverInterruptedNoteWrite(context)
                fun hasLabel(text: String) =
                    ArchiveInLabel.mayHaveLabel(text) && FrontmatterParser.parse(text).meta.labels.any { it.equals(old, true) }
                for (path in labelFolders(context)) {
                    val folderDoc = traverseSubfolder(context, tree, path) ?: continue
                    for (child in queryChildren(context, vaultUri, folderDoc.uri, strict = true)) {
                        if (child.name.startsWith(".") || !child.name.endsWith(".md", true)) continue
                        // Empty also stands for a card that could not be read; readNote says which it is.
                        val known = if (remembered) NotePreviewCache.get(context, child.uri, child.lastModified, child.size) else null
                        if (!known.isNullOrEmpty() && !hasLabel(known)) continue
                        val note = readNote(context, child.uri)
                        // Eén geparkeerde notitie mag de rest niet halverwege laten staan; daarna melden.
                        val error = note.exceptionOrNull()
                        if (error is ParkedSaveException) {
                            parked = error
                            continue
                        }
                        val current = note.getOrThrow()
                        val meta = FrontmatterParser.parse(current).meta
                        if (meta.labels.none { it.equals(old, true) }) {
                            // Saved with the next list. With JotDrop Cloud nothing else remembers the notes in Trash.
                            if (current.isNotEmpty()) NotePreviewCache.put(context, child.uri, child.lastModified, child.size, current)
                            continue
                        }
                        val labels = meta.labels.mapNotNull { if (it.equals(old, true)) new else it }
                            .distinctBy { it.lowercase() }
                        updateNote(context, child.uri, FrontmatterWriter.applyLabels(current, labels)).getOrThrow()
                    }
                }
                parked?.let { throw it }
                // Every note was changed: with JotDrop Cloud the list follows, on all your devices (R4, R5).
                val change = LabelChange(java.util.UUID.randomUUID().toString(), if (new == null) "remove" else "rename", old, new)
                if (LabelList.change(context, listOf(change))) {
                    labelsSeen = labelsSeen?.let { (scope, notes) -> scope to notes.mapValues { (_, labels) -> labels.mapNotNull { if (it.equals(old, true)) new else it } } }
                } else {
                    val labels = labelRegister(context).filterNot { it.equals(old, true) }
                    saveLabels(context, if (new == null) labels else labels + new).getOrThrow()
                }
            }.also {
                // Also after a partial failure: a label scan that read notes before or during this must not save.
                labelRemovals++
            }
        }
    }

    // ── Einde labels ────────────────────────────────────────────────────────

    /**
     * Vindt of maakt de effectieve assets-map (expliciete instelling, of de
     * legacy `.attachments`-submap onder de notitiemap). Gebruikt voor OG-images,
     * foto-import en voicememo's.
     */
    fun getOrCreateAttachmentsFolder(context: Context, spaceId: String? = null): Result<DocumentFile> {
        val vaultUri = getVaultUri(context)
            ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
        val tree = DocumentFile.fromTreeUri(context, vaultUri)
            ?: return Result.failure(IllegalStateException("Vault-map kan niet worden geopend."))
        if (!tree.canWrite()) {
            return Result.failure(IllegalStateException("Geen schrijfrechten op de vault-map."))
        }
        val path = if (spaceId != null) "${spacePath(context, spaceId)}/attachments" else resolveAssetsFolder(context)
        val folder = findOrCreateSubfolder(context, tree, path)
            ?: return Result.failure(IllegalStateException("Attachments-map kon niet worden aangemaakt."))
        return Result.success(folder)
    }

    /**
     * Zoekt een attachment-bestand op basename. Gebruikt voor het renderen van
     * `![[image.jpg]]`-embeds in de UI. Zoekt eerst de effectieve map, daarna de
     * legacy-locatie, zodat oude notities blijven werken na een mapwissel.
     */
    fun findAttachmentUri(context: Context, basename: String, spaceId: String? = null): Uri? {
        val vaultUri = getVaultUri(context) ?: return null
        if (spaceId != null) return spaceAttachments(context, vaultUri, spaceId)[basename]
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return null
        val effective = resolveAssetsFolder(context)
        val effectiveFolder = traverseSubfolder(context, tree, effective)
        val effectiveHit = effectiveFolder?.findFile(basename)
        if (effectiveHit != null) return effectiveHit.uri
        val legacy = legacyAssetsPath(context)
        if (legacy == effective) return null
        val legacyFolder = traverseSubfolder(context, tree, legacy) ?: return null
        return legacyFolder.findFile(basename)?.uri
    }

    /**
     * Detecteert ingebedde afbeeldingen in een markdown-body. Dekt zowel
     * Obsidian-stijl `![[name.ext]]` als standaard `![](path/name.ext)`.
     * Filtert op image-extensies; voicememo's (.m4a etc.) komen hier NIET in.
     */
    fun findEmbeddedImageBasenames(content: String): List<String> {
        return collectEmbedBasenames(content) { looksLikeImage(it) }
    }

    /** Zoals [findEmbeddedImageBasenames] maar voor audio-attachments (voicememo's). */
    fun findEmbeddedAudioBasenames(content: String): List<String> {
        return collectEmbedBasenames(content) { looksLikeAudio(it) }
    }

    /**
     * Every embedded attachment: photos, sounds and every other file (a PDF too, since Attach file, 11 Nov 2026).
     * Used by [deleteNote] (refcount-aware, so a file another note shows stays), and when a note moves into or out
     * of a group, so its files go along.
     */
    fun findEmbeddedAttachmentBasenames(content: String): List<String> {
        return collectEmbedBasenames(content) { looksLikeImage(it) || looksLikeAudio(it) || looksLikeFile(it) }
    }

    /** Elke andere bijlage (PDF, document): geen foto, geen opname. Toont als chip op de kaart en in de editor, zoals de web-app (Eric, 3 nov). */
    fun findEmbeddedDocumentBasenames(content: String): List<String> {
        return collectEmbedBasenames(content) { !looksLikeImage(it) && !looksLikeAudio(it) && looksLikeFile(it) }
    }

    /** An embed of a file, not of another note (`![[Other note]]`) or an Excalidraw drawing: like `isFileEmbed` in the plugin. */
    private fun looksLikeFile(name: String): Boolean {
        val ext = Regex("\\.([^./\\\\]+)$").find(name)?.groupValues?.get(1)?.lowercase() ?: return false
        return ext != "md" && ext != "excalidraw"
    }

    private fun collectEmbedBasenames(content: String, accept: (String) -> Boolean): List<String> {
        val result = LinkedHashSet<String>()
        for (m in embedObsidian.findAll(content)) {
            val name = m.groupValues[1].trim().substringAfterLast('/')
            if (name.isNotEmpty() && accept(name)) result.add(name)
        }
        for (m in embedStandard.findAll(content)) {
            val path = m.groupValues[1].trim()
            val name = path.substringAfterLast('/').substringBefore('?').substringBefore('#')
            if (name.isNotEmpty() && accept(name)) result.add(name)
        }
        return result.toList()
    }

    private fun looksLikeImage(name: String): Boolean {
        val ext = name.substringAfterLast('.', "").lowercase()
        return ext in setOf("jpg", "jpeg", "png", "gif", "webp", "bmp", "svg")
    }

    private fun looksLikeAudio(name: String): Boolean {
        val ext = name.substringAfterLast('.', "").lowercase()
        // "webm" = desktop-voicememo's van de plugin (opus/webm); zonder die
        // extensie werden ze niet als audio herkend én bij delete overgeslagen
        // door de refcount (wees-bestanden in .attachments/).
        return ext in setOf("m4a", "mp3", "wav", "ogg", "aac", "flac", "3gp", "amr", "webm")
    }

    /** The result is where the note is now, as with [restoreNote]. */
    fun archiveNote(context: Context, uri: Uri): Result<Uri> {
        return moveNoteToFolder(context, uri, NoteFolder.ARCHIVE)
    }

    /**
     * Move [uri] into [folder]. Collision-safe (unique filename on conflict).
     * Verifies target output exists and matches source content BEFORE deleting
     * the source. If verification fails, source is retained and failure returned.
     */
    private fun moveNoteToFolder(context: Context, uri: Uri, folder: NoteFolder, ownName: Boolean = false): Result<Uri> =
        moveNoteToPath(context, uri, folderPath(context, folder), keepSource = false, unique = true, ownName = ownName)

    /**
     * Verplaats of kopieer een notitie naar een gewone map in de vault, zoals
     * "Move to folder"/"Copy to folder" in de plugin. Bestaat er daar al een
     * bestand met dezelfde naam, dan gebeurt er niets (pariteit met de plugin).
     * Bijlagen blijven waar ze zijn; de links werken in dezelfde vault.
     */
    fun moveNoteToVaultFolder(context: Context, uri: Uri, folderPath: String, copy: Boolean): Result<Unit> =
        moveNoteToPath(context, uri, folderPath, keepSource = copy, unique = false).map { }

    /** [ownName]: a conflict or recovery copy gets the name of a note of its own ([CloudSyncEngine.ownName]); any other note keeps its name. */
    private fun moveNoteToPath(context: Context, uri: Uri, folderPath: String, keepSource: Boolean, unique: Boolean, ownName: Boolean = false): Result<Uri> {
        synchronized(cloudFileLock) {
        val content = readNote(context, uri).getOrElse { return Result.failure(it) }

        val vaultUri = getVaultUri(context)
            ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
        val tree = DocumentFile.fromTreeUri(context, vaultUri)
            ?: return Result.failure(IllegalStateException("Vault-map kan niet worden geopend."))

        val targetFolder = findOrCreateSubfolder(context, tree, folderPath)
            ?: return Result.failure(IllegalStateException("Doelmap kon niet worden aangemaakt."))

        val sourceDoc = DocumentFile.fromSingleUri(context, uri)
            ?: return Result.failure(IllegalStateException("Bronbestand niet gevonden."))
        val filename = sourceDoc.name ?: "${System.currentTimeMillis()}.md"

        if (!unique && targetFolder.findFile(filename) != null) {
            return Result.failure(IllegalStateException(context.getString(R.string.error_target_exists)))
        }
        val targetName = if (ownName && CloudSyncEngine.ownName(filename, 1) != null) generateSequence(1) { it + 1 }.map { CloudSyncEngine.ownName(filename, it)!! }.first { targetFolder.findFile(it) == null }
            else if (unique) uniqueFilename(context, targetFolder, filename) else filename
        val newFile = targetFolder.createFile("text/markdown", targetName)
            ?: return Result.failure(IllegalStateException("Bestand kon niet worden aangemaakt in doelmap."))

        return try {
            context.contentResolver.openOutputStream(newFile.uri, "wt")?.use { out ->
                out.write(content.toByteArray(Charsets.UTF_8))
            } ?: run {
                newFile.delete()
                return Result.failure(IllegalStateException("Kan niet schrijven naar doelmap."))
            }

            // Verify target output before source delete
            val verified = readNote(context, newFile.uri).getOrNull()
            if (verified != content) {
                newFile.delete()
                return Result.failure(IllegalStateException("Doelbestand verificatie mislukt."))
            }

            if (!keepSource) {
                if (!sourceDoc.delete()) {
                    newFile.delete()
                    return Result.failure(IllegalStateException("Origineel bestand kon niet worden verwijderd."))
                }
            }
            CloudSyncManager.request(context)
            Result.success(newFile.uri)
        } catch (e: Exception) {
            newFile.delete()
            Result.failure(e)
        }.also { moved ->
            // Out of the notes the label round reads (into the trash, or another folder): its labels stay (R2). After
            // the move and outside it: nothing about labels may ever cost the note.
            if (moved.isSuccess && !keepSource) runCatching {
                if (folderPath.trim('/') !in labelFolders(context, trash = false).map { it.trim('/') } && !inGroup(context, uri) &&
                    !filename.contains(".cloud-conflict-") && !filename.contains(".cloud-recovery-")) {
                    LabelList.keep(context, FrontmatterParser.parse(content).meta.labels)
                }
            }
        }
        }
    }

    private fun folderPath(context: Context, folder: NoteFolder): String {
        val base = getSubfolder(context).trimEnd('/')
        return when (folder) {
            NoteFolder.NOTES -> base
            NoteFolder.ARCHIVE -> "$base/Archive"
            NoteFolder.TRASH -> "$base/Trash"
        }
    }

    fun trashNote(context: Context, uri: Uri): Result<Unit> {
        return moveNoteToFolder(context, uri, NoteFolder.TRASH).map { }
    }

    /**
     * From the trash a conflict copy or a version this phone gave up comes back as a note of its own, "Plan (cloud version)"
     * or "Plan (phone version)": under its copy name it would never sync, a note only on this phone that looks like any other.
     * From the archive a copy keeps its name, next to nothing as before: there its note can still wait for a choice.
     */
    fun restoreNote(context: Context, uri: Uri): Result<Uri> {
        val copy = uri.toString().let { it.contains(".cloud-conflict-") || it.contains(".cloud-recovery-") }
        return moveNoteToFolder(context, uri, NoteFolder.NOTES, ownName = copy && runCatching { isInFolder(context, uri, NoteFolder.TRASH) }.getOrDefault(false))
    }

    /**
     * A conflict copy whose note waits for no choice any more (#175) becomes a note of its own where it is, "Plan (cloud
     * version)", like "Keep both" and like a copy restored from the trash: under its copy name it would never sync.
     */
    fun keepCopyAsNote(context: Context, uri: Uri): Result<Unit> {
        // Any name with the mark gets its own name ([CloudSyncEngine.ownName]), also one that got something added since ("... (2).md").
        val path = CloudListLinks.cloudPath(context, uri, allowPreserved = true)?.takeIf { it.substringAfterLast('/').contains(".cloud-conflict-") }
            ?: return Result.failure(IllegalStateException("The folder of this copy could not be read."))
        val folder = (getSubfolder(context).trim('/') + "/" + path.removePrefix("notes/")).substringBeforeLast('/')
        return moveNoteToPath(context, uri, folder, keepSource = false, unique = true, ownName = true).map { }
    }

    /**
     * If [uri] is inside Trash → permanent delete. Otherwise → move to Trash.
     * The editor and bulk selection both use the same deletion policy.
     * [attachments]: in a run of notes, a permanent delete adds the attachments of the note here and leaves them, and
     * the sync, to the end of the run ([removeUnusedAttachments], then [CloudSyncManager.request]).
     */
    fun deleteOrTrashNote(context: Context, uri: Uri, attachments: MutableCollection<String>? = null): Result<Unit> {
        return runCatching<Unit> {
            if (!isInFolder(context, uri, NoteFolder.TRASH)) trashNote(context, uri).getOrThrow()
            else if (attachments == null) deleteNote(context, uri).getOrThrow()
            else attachments.addAll(deleteNoteFile(context, uri).getOrThrow())
        }
    }

    private fun isInFolder(context: Context, uri: Uri, folder: NoteFolder): Boolean {
        val vaultUri = getVaultUri(context) ?: return false
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return false
        val folderPath = folderPath(context, folder)
        val folderDoc = traverseSubfolder(context, tree, folderPath) ?: return false
        // Ask the provider instead of listing the whole folder (#156: 150-180 ms per note with 200 notes in Trash). A provider
        // that serves a folder tree answers this for every file of the tree it hands out; a failed call answers false,
        // which only ever moves a note instead of deleting it. It means anywhere below the folder: right for Trash (the only
        // caller), which holds no folders, not for the notes folder itself.
        return DocumentsContract.isChildDocument(context.contentResolver, folderDoc.uri, uri)
    }

    /**
     * Loopt de hele vault recursief af en geeft alle markdown-bestanden terug
     * voor link-autocomplete. Performance: voor vaults < ~2000 notities OK; bij
     * grotere vaults caching in de aanroeper aanbevolen.
     */
    fun listAllVaultMarkdownFiles(context: Context): Result<List<VaultMarkdownFile>> {
        val vaultUri = getVaultUri(context)
            ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
        val rootId = try {
            DocumentsContract.getTreeDocumentId(vaultUri)
        } catch (_: Exception) {
            return Result.failure(IllegalStateException("Vault-map kan niet worden geopend."))
        }

        val results = mutableListOf<VaultMarkdownFile>()
        walkVault(context, vaultUri, rootId, "", results)
        results.sortBy { it.basename.lowercase() }
        return Result.success(results)
    }

    // Eén query per map: DocumentFile.listFiles() vraagt naam en type per bestand apart op (circa 20 s bij een grote vault).
    private fun walkVault(context: Context, treeUri: Uri, folderId: String, pathPrefix: String, into: MutableList<VaultMarkdownFile>) {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, folderId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
        )
        val folders = mutableListOf<Pair<String, String>>()
        try {
            context.contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
                while (cursor.moveToNext()) {
                    val id = cursor.getString(0) ?: continue
                    val childName = cursor.getString(1) ?: continue
                    val mime = cursor.getString(2).orEmpty()
                    if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                        // Sla Obsidian-systeemmappen over om niet honderden .md's uit plugins te laden.
                        if (!childName.startsWith(".")) {
                            folders.add(id to if (pathPrefix.isEmpty()) childName else "$pathPrefix/$childName")
                        }
                    } else if (mime.isNotEmpty() && childName.endsWith(".md", ignoreCase = true)) {
                        val basename = childName.removeSuffix(".md").removeSuffix(".MD")
                        val relPath = if (pathPrefix.isEmpty()) basename else "$pathPrefix/$basename"
                        into.add(VaultMarkdownFile(basename, relPath, DocumentsContract.buildDocumentUriUsingTree(treeUri, id)))
                    }
                }
            }
        } catch (_: Exception) {
            // Net als DocumentFile.listFiles(): een onleesbare map telt als leeg.
        }
        for ((id, path) in folders) walkVault(context, treeUri, id, path, into)
    }

    private fun openNotesFolder(context: Context): Result<DocumentFile> {
        val vaultUri = getVaultUri(context)
            ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
        val tree = DocumentFile.fromTreeUri(context, vaultUri)
            ?: return Result.failure(IllegalStateException("Vault-map kan niet worden geopend."))
        val subfolderName = getSubfolder(context)
        val subfolder = traverseSubfolder(context, tree, subfolderName)
            ?: return Result.failure(IllegalStateException(context.getString(R.string.error_subfolder_missing, subfolderName)))
        return Result.success(subfolder)
    }

    private fun openOrCreateNotesFolder(context: Context): Result<DocumentFile> {
        val vaultUri = getVaultUri(context)
            ?: return Result.failure(IllegalStateException("Geen vault-map gekozen."))
        val tree = DocumentFile.fromTreeUri(context, vaultUri)
            ?: return Result.failure(IllegalStateException("Vault-map kan niet worden geopend."))
        val subfolderName = getSubfolder(context)
        val subfolder = findOrCreateSubfolder(context, tree, subfolderName)
            ?: return Result.failure(IllegalStateException(context.getString(R.string.error_subfolder_create, subfolderName)))
        return Result.success(subfolder)
    }

    private fun traverseSubfolder(context: Context, parent: DocumentFile, name: String): DocumentFile? {
        var current: DocumentFile = parent
        for (segment in name.split('/').map { it.trim() }.filter { it.isNotEmpty() }) {
            val existing = findDirectory(context, current, segment) ?: return null
            current = existing
        }
        return current
    }

    // One cursor per directory, instead of DocumentFile.findFile's per-child metadata queries.
    private fun findDirectory(context: Context, parent: DocumentFile, name: String): DocumentFile? {
        return try {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(parent.uri, DocumentsContract.getDocumentId(parent.uri))
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
        )
        context.contentResolver.query(uri, columns, null, null, null)?.use { cursor ->
            while (cursor.moveToNext()) {
                if (cursor.getString(1) == name && cursor.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
                    val id = cursor.getString(0) ?: continue
                    val childUri = DocumentsContract.buildDocumentUriUsingTree(parent.uri, id)
                    return DocumentFile.fromTreeUri(context, childUri)
                }
            }
        }
        null
        } catch (_: Exception) { null }
    }

    /**
     * Alle mappen in de vault als paden vanaf de vaultroot ("" = de vault zelf),
     * zonder verborgen mappen (.obsidian, .attachments, .trash). Voor de mapkeuze
     * van "Move to folder"/"Copy to folder", zoals de plugin.
     */
    fun listVaultFolders(context: Context): List<String> {
        val vaultUri = getVaultUri(context) ?: return emptyList()
        val tree = DocumentFile.fromTreeUri(context, vaultUri) ?: return emptyList()
        val out = mutableListOf("")
        val queue = ArrayDeque(listOf("" to tree.uri))
        while (queue.isNotEmpty() && out.size < MAX_VAULT_FOLDERS) {
            val (path, uri) = queue.removeFirst()
            for ((name, child) in queryDirectories(context, vaultUri, uri)) {
                if (name.startsWith(".")) continue
                val childPath = if (path.isEmpty()) name else "$path/$name"
                out.add(childPath)
                queue.add(childPath to child)
            }
        }
        return out.sorted()
    }

    private const val MAX_VAULT_FOLDERS = 2000

    private fun queryDirectories(context: Context, treeUri: Uri, parentUri: Uri): List<Pair<String, Uri>> {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, DocumentsContract.getDocumentId(parentUri))
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
        )
        val out = mutableListOf<Pair<String, Uri>>()
        try {
            context.contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
                while (cursor.moveToNext()) {
                    if (cursor.getString(2) != DocumentsContract.Document.MIME_TYPE_DIR) continue
                    val id = cursor.getString(0) ?: continue
                    val name = cursor.getString(1) ?: continue
                    out.add(name to DocumentsContract.buildDocumentUriUsingTree(treeUri, id))
                }
            }
        } catch (_: Exception) {
            // Een onleesbare map slaan we over; de rest van de lijst blijft bruikbaar.
        }
        return out
    }

    private fun findOrCreateSubfolder(context: Context, parent: DocumentFile, name: String): DocumentFile? {
        var current: DocumentFile = parent
        for (segment in name.split('/').map { it.trim() }.filter { it.isNotEmpty() }) {
            val existing = findDirectory(context, current, segment)
            current = if (existing != null) {
                existing
            } else {
                current.createDirectory(segment) ?: return null
            }
        }
        return current
    }

    private fun uniqueFilename(context: Context, folder: DocumentFile, desired: String): String {
        // One cursor for the names, instead of DocumentFile.findFile's metadata query per child (#156: 880 ms per note
        // with 200 notes in Trash). Same rule as findFile: an exact name match. Unreadable folder: findFile as before.
        val taken = childNames(context, folder)
        fun exists(name: String) = taken?.contains(name) ?: (folder.findFile(name) != null)
        if (!exists(desired)) return desired
        val dot = desired.lastIndexOf('.')
        val base = if (dot > 0) desired.substring(0, dot) else desired
        val ext = if (dot > 0) desired.substring(dot) else ""
        var i = 2
        while (exists("$base ($i)$ext")) i++
        return "$base ($i)$ext"
    }

    private fun childNames(context: Context, folder: DocumentFile): Set<String>? = try {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(folder.uri, DocumentsContract.getDocumentId(folder.uri))
        context.contentResolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { cursor ->
            HashSet<String>().apply { while (cursor.moveToNext()) cursor.getString(0)?.let(::add) }
        }
    } catch (_: Exception) { null }

    // The whole note, like the plugin and the website: links, tasks and tags further down belong on the card too.
    // Only a very large note is cut off, so one pasted log cannot slow the whole list down.
    private const val PREVIEW_MAX_BYTES = 256 * 1024

    private fun readPreview(context: Context, uri: Uri): String {
        return try {
            context.contentResolver.openInputStream(uri)?.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8192)
                while (out.size() < PREVIEW_MAX_BYTES) {
                    val read = input.read(buf, 0, minOf(buf.size, PREVIEW_MAX_BYTES - out.size()))
                    if (read <= 0) break
                    out.write(buf, 0, read)
                }
                out.toString(Charsets.UTF_8.name())
            }.orEmpty()
        } catch (_: Exception) {
            ""
        }
    }

    // Made once instead of some twenty per note when listing. (10 Nov 2026: the card text of 440 notes still takes
    // ~0.7 s on the emulator; that is the matching itself, which Ask JotDrop skips.)
    private val titleWikiEmbed = Regex("^!\\[\\[[^\\]]+]]$")
    private val titleMdImage = Regex("^!\\[[^\\]]*]\\([^)]+\\)$")
    private val titleTaskMarker = Regex("^-[ \\t]+\\[[ xX]\\](?:[ \\t]+|$)")
    private val titleListMarker = Regex("^(?:[-*+][ \\t]+|\\d{1,9}[.)][ \\t]+)")
    private val snippetWikiEmbed = Regex("^\\s*!\\[\\[[^\\]]+]]\\s*$")
    private val snippetMdImage = Regex("^\\s*!\\[[^\\]]*]\\([^)]+\\)\\s*$")
    private val snippetPreviewMarker = Regex("^\\s*<!--\\s*(?:jotdrop|diexar)-preview:.*?-->\\s*$")
    private val snippetListLine = Regex("^[ \\t]*(?:-[ \\t]+\\[[ xX]\\](?:[ \\t]|$)|[-*+][ \\t]+|\\d{1,9}[.)][ \\t]+).*$")
    private val snippetMdLink = Regex("\\[([^\\]\\n]+)]\\([^)\\n]+\\)")
    private val snippetWikiLink = Regex("\\[\\[([^\\]|\\n]+)(?:\\|([^\\]\\n]+))?]]")
    private val snippetUrl = Regex("https?://\\S+")
    private val snippetTask = Regex("""(?m)^\s*-\s+\[[ xX]]""")
    private val fenceMarker = Regex("^\\s{0,3}(`{3,}|~{3,})")
    private val headingMarks = Regex("^\\s{0,3}#{1,6}[ \\t]+")
    private val urlsWikiEmbed = Regex("!\\[\\[[^\\]]+]]")
    private val urlsMdImage = Regex("!\\[[^\\]]*]\\([^)]+\\)")
    private val urlsFirstHeading = Regex("(?m)^[ \\t]*#{1,6}[ \\t]+.*$")
    private val urlsMdLink = Regex("\\[[^\\]\\n]*]\\((https?://[^)\\s]+)\\)")
    private val urlsBare = Regex("https?://[^\\s)<>\"']+")
    private val embedObsidian = Regex("!\\[\\[([^\\]\\n|]+)(?:\\|[^\\]\\n]+)?\\]\\]")
    private val embedStandard = Regex("!\\[[^\\]]*\\]\\(([^)\\s]+)(?:\\s+\"[^\"]*\")?\\)")

    private fun extractTitle(body: String, fallbackFilename: String): String {
        // Embed-regels overslaan; anders krijg je `![[bestand.jpg]]` als
        // kaart-titel bij notities die met een afbeelding beginnen.
        val firstLine = body.lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !titleWikiEmbed.matches(it) && !titleMdImage.matches(it) }
            .firstOrNull().orEmpty()
        // Lijstmarkers strippen zodat de kaarttitel niet met rauwe Markdown begint.
        // CardText haalt ook opmaaktekens weg en toont `\#tag` (geneutraliseerde gedeelde
        // tekst) zoals Obsidian's leesweergave: zonder backslash.
        val cleaned = CardText.plain(firstLine
            .replace(titleTaskMarker, "")
            .replace(titleListMarker, "")
            .trimStart('#'))
            .trim()
        return cleaned.ifBlank { fallbackFilename.removeSuffix(".md") }
    }

    private fun extractSnippet(body: String): String {
        // Filter zowel Obsidian-wikilink-embeds (![[…]]) als standaard markdown-images (![alt](…)).
        // Preview-markering van PreviewWorker niet tonen (plugin-pariteit: extractPreview in view.ts).
        val lines = body.lineSequence()
            .map { it.trimEnd() }
            .filter { it.isNotBlank() && !snippetWikiEmbed.matches(it) && !snippetMdImage.matches(it) && !snippetPreviewMarker.matches(it) }
            .toList()
        // Een gewone eerste regel is al de kaarttitel en hoeft niet dubbel in de
        // snippet. Een lijstregel blijft juist staan, inclusief geneste checklists.
        val firstIsList = lines.firstOrNull()?.matches(snippetListLine) == true
        val rest = withoutHeadingMarks(
            if (firstIsList) lines.joinToString("\n")
            else if (lines.size > 1) lines.drop(1).joinToString("\n")
            else "",
        )
        val restLines = rest.split("\n")
        val runs = FormatCore.blocks(rest)
        // A table stays as Markdown, so the card can draw it as a table (design opmaak-editor, part 9).
        if (runs.none { it.kind == "table" }) return snippetLimit(snippetPlain(rest))
        val parts = mutableListOf<Pair<String, Boolean>>()
        var from = 0
        for (run in runs.filter { it.kind == "table" }) {
            if (run.fromLine > from) parts += snippetPlain(restLines.subList(from, run.fromLine).joinToString("\n")) to false
            parts += cardTableSource(restLines.subList(run.fromLine, run.toLine + 1)) to true
            from = run.toLine + 1
        }
        if (from < restLines.size) parts += snippetPlain(restLines.subList(from, restLines.size).joinToString("\n")) to false
        val whole = parts.filter { it.first.isNotEmpty() }
        val joined = whole.joinToString("\n") { it.first }
        if (snippetTask.containsMatchIn(joined)) return joined
        // The 280 characters count text only and never cut a table: it is on the card whole or not at all.
        val out = StringBuilder()
        var used = 0
        var lastTable = false
        for ((text, table) in whole) {
            val separator = if (out.isEmpty()) "" else "\n"
            if (table) { if (used >= 280) break; out.append(separator).append(text); lastTable = true; continue }
            val room = 280 - used - separator.length
            if (room <= 0) break
            out.append(separator).append(text.take(room))
            lastTable = false
            used += separator.length + minOf(room, text.length)
        }
        // What the 280 characters leave out still shows on the card (#41, R4): "…" behind the text, on its own line after a table.
        val shown = out.toString()
        return if (shown == joined) shown else shown.trimEnd() + if (lastTable) "\n…" else "…"
    }

    /**
     * A table as the card needs it: the header, the delimiter and 3 rows as they are, every further row as `||`, so the
     * card can still count it ("+ 12 rows") without carrying the whole table in the list.
     */
    private fun cardTableSource(lines: List<String>): String =
        lines.mapIndexed { index, line -> if (index < 5) line else "||" }.joinToString("\n")

    private fun snippetPlain(text: String): String =
        // URLs strippen — die worden als chips onderaan getoond (plugin-pariteit).
        // Markdown-link-syntax behoudt het label, losse URLs verdwijnen volledig.
        // Daarna opmaaktekens weg (plugin-pariteit), en `\#tag` zonder backslash.
        CardText.plain(cardLinks(text))
            .lineSequence()
            .map { it.trimEnd() }
            .joinToString("\n")
            .trimEnd()

    // Geen Markdown-tekens op de kaart (Eric): elke link toont alleen zijn label.
    private fun cardLinks(text: String): String = text
        .replace(snippetMdLink, "$1")
        .replace(snippetWikiLink) { m ->
            m.groupValues[2].ifEmpty { m.groupValues[1].substringBefore('#') }
        }
        .replace(snippetUrl, "")

    // Every task stays on the card, however many: they tick from the overview (Eric, 7 nov).
    // A cut text ends in "…", so the card shows that the note goes on (#41, R4).
    private fun snippetLimit(stripped: String) =
        if (snippetTask.containsMatchIn(stripped) || stripped.length <= 280) stripped else stripped.take(280).trimEnd() + "…"

    /** A table cell on a card: one line of plain text, links as their label. */
    fun cardCellText(source: String): String =
        CardText.plain(cardLinks(FormatCore.cellText(source)).replace('\n', ' ')).replace(Regex("\\s+"), " ").trim()

    /** A card text as plain text for search and the widget: a table in it becomes its rows with " · ", as before. */
    fun plainSnippet(snippet: String): String {
        if ('|' !in snippet) return snippet
        val lines = snippet.split("\n")
        return FormatCore.blocks(snippet).joinToString("\n") { run ->
            val own = lines.subList(run.fromLine, run.toLine + 1).joinToString("\n")
            if (run.kind == "table") CardText.plain(own).lines().filter { it.isNotBlank() }.joinToString("\n") else own
        }
    }

    /** A heading further down keeps its words on the card, without the `#` signs; code in a fence stays as it is. */
    private fun withoutHeadingMarks(text: String): String {
        var fence = ""
        return text.split("\n").joinToString("\n") { line ->
            val marker = fenceMarker.find(line)?.groupValues?.get(1)
            when {
                marker != null -> {
                    if (fence.isEmpty()) fence = marker
                    else if (marker[0] == fence[0] && marker.length >= fence.length) fence = ""
                    line
                }
                fence.isNotEmpty() -> line
                else -> headingMarks.replaceFirst(line, "")
            }
        }
    }

    /**
     * Unieke `http(s)://`-URL's uit de body, in invoegvolgorde. Embed-syntax
     * eerst gestript zodat lokale image-paden niet meelopen. Trailing leestekens
     * worden afgekapt zodat zinnen die op een URL eindigen schone hostnames
     * geven.
     */
    private fun extractUrls(body: String): List<String> {
        var stripped = body
            .replace(urlsWikiEmbed, "")
            .replace(urlsMdImage, "")
        // Eerste heading-regel (de titel) weghalen: een URL die al als kaart-titel
        // wordt getoond mag niet óók als losse chip verschijnen. Dit was de
        // oorzaak van twee identieke links per kaart bij gedeelde TikTok-video's.
        stripped = stripped.replaceFirst(urlsFirstHeading, "")

        val seen = LinkedHashSet<String>()
        val out = ArrayList<String>()
        fun push(raw: String) {
            val clean = raw.trimEnd('.', ',', ')', ']', '}', '"', '\'', '!', '?', ';', ':')
            if (clean.isEmpty()) return
            if (seen.add(canonicalUrlKey(clean))) out.add(clean)
        }
        // Markdown-link-targets eerst; verwijder de hele `[tekst](url)` zodat een
        // URL die als link-tekst staat niet nog eens als losse URL meetelt.
        stripped = urlsMdLink.replace(stripped) { m ->
            push(m.groupValues[1]); " "
        }
        for (m in urlsBare.findAll(stripped)) push(m.value)
        return out
    }

    /**
     * Genormaliseerde sleutel voor URL-deduplicatie: host zonder `www.`, pad
     * zonder trailing slash. Query/fragment blijven behouden (kunnen content
     * identificeren). Zo vallen `www.tiktok.com/x` en `tiktok.com/x/` samen.
     */
    private fun canonicalUrlKey(url: String): String {
        return try {
            val u = java.net.URI(url)
            val host = (u.host ?: "").lowercase().removePrefix("www.")
            val path = (u.rawPath ?: "").trimEnd('/')
            val query = if (u.rawQuery != null) "?" + u.rawQuery else ""
            "$host$path$query"
        } catch (_: Exception) {
            url.trim().lowercase()
        }
    }

    private fun generateFilename(content: String): String {
        val stamp = SimpleDateFormat("yyyy-MM-dd HHmmss", Locale.US).format(Date())
        val parsed = FrontmatterParser.parse(content)
        val firstLine = parsed.body.lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
        val slug = firstLine
            .replace(Regex("""^- \[[ xX]]\s*"""), "")
            .replace(Regex("""[#*_`>\[\]()]"""), "")
            .replace(Regex("""[\\/:*?"<>|]"""), "")
            .trim()
            .take(40)
        val base = if (slug.isNotEmpty()) "$stamp $slug" else stamp
        return "$base.md"
    }
}

data class NoteSummary(
    val uri: Uri,
    val filename: String,
    val lastModified: Long,
    val title: String,
    val snippet: String,
    val urls: List<String> = emptyList(),
    val meta: NoteMeta = NoteMeta(),
    val thumbnailBasename: String? = null,
    val thumbnailUri: Uri? = null,
    val audioBasename: String? = null,
    val audioUri: Uri? = null,
    /** The note's other files (a PDF, a document) that exist in the attachments folder, as chips. */
    val documents: List<NoteDocument> = emptyList(),
    val space: NoteSpace? = null,
    /** The file's size when it was listed, or -1: with lastModified it says whether the preview cache still holds it. */
    val size: Long = -1L,
    /** The kinds of file (image, pdf, audio) the note embeds that can go to Ask JotDrop, drawings left out: its card's file actions. */
    val aiKinds: Set<String> = emptySet(),
)

/** A file in a note that is not a photo or recording. */
data class NoteDocument(val name: String, val uri: Uri, val size: Long = -1L)

/** The shared group a note is in, for the mark on its card. */
data class NoteSpace(val id: String, val name: String, val others: List<String>, val frozen: Boolean, val gone: Boolean)

data class VaultMarkdownFile(
    val basename: String,
    val relativePath: String,
    val uri: Uri,
)
