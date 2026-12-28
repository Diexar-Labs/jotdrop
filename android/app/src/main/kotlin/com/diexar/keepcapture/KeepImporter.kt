package com.diexar.keepcapture

import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.io.EOFException
import java.io.File
import java.io.IOException

/**
 * The import from Google Keep outside any screen, so turning the phone or leaving the screen does not cut it off. When Android
 * closes the app halfway, the same file can be chosen again: [Storage.importKeep] skips what is there already.
 */
object KeepImporter {
    sealed interface State {
        data object Idle : State
        data class Reading(val done: Int, val total: Int) : State
        class Ready(val export: KeepImport.Export) : State
        data class Writing(val done: Int, val total: Int) : State
        /** [problem]: why it ended early, or null; [stopped]: by the person. */
        class Done(val counts: Storage.KeepImportCounts, val unreadable: Int, val stopped: Boolean, val problem: String?) : State
        /** The chosen file cannot be used; [message] is a string resource. */
        class Refused(val message: Int) : State
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val shown = MutableStateFlow<State>(State.Idle)
    val state = shown.asStateFlow()

    // Only touched on the main thread or by the one running job.
    private var job: Job? = null
    private var files: Map<String, ImportFile> = emptyMap()
    private val opened = mutableListOf<ParcelFileDescriptor>()

    private class Refusal(val text: Int) : Exception()

    fun read(context: Context, picked: List<Uri>) {
        if (picked.isEmpty() || job?.isActive == true) return
        val app = context.applicationContext
        shown.value = State.Reading(0, 0)
        job = scope.launch {
            shown.value = try {
                close(app)
                val found = LinkedHashMap<String, ImportFile>()
                for (uri in picked) {
                    val zip = open(app, uri) { ensureActive() }
                    if (!KeepImport.isZip(zip)) throw Refusal(R.string.keep_import_not_zip)
                    found += KeepImport.readZip(zip)
                }
                val export = KeepImport.parse(found) { done, total ->
                    ensureActive()
                    if (done % 25 == 0) shown.value = State.Reading(done, total)
                }
                if (export.notes.isEmpty()) throw Refusal(if (export.failed.isEmpty()) R.string.keep_import_none else R.string.keep_import_damaged)
                files = found
                State.Ready(export)
            } catch (error: Exception) {
                close(app)
                when {
                    error is CancellationException -> State.Idle
                    error is Refusal -> State.Refused(error.text)
                    else -> {
                        Log.w("JotDropKeep", "Could not read the export", error)
                        State.Refused(R.string.keep_import_damaged)
                    }
                }
            }
        }
    }

    fun write(context: Context) {
        val ready = shown.value as? State.Ready ?: return
        if (job?.isActive == true) return
        val app = context.applicationContext
        val notes = ready.export.notes
        val counts = Storage.KeepImportCounts()
        shown.value = State.Writing(0, notes.size)
        job = scope.launch {
            var stopped = false
            var problem: String? = null
            try {
                Storage.importKeep(app, notes, files, counts) { shown.value = State.Writing(it, notes.size) }
            } catch (_: CancellationException) {
                stopped = true
            } catch (error: Exception) {
                Log.w("JotDropKeep", "The import stopped", error)
                problem = if (isFull(app, error)) app.getString(R.string.keep_import_full) else error.message?.trimEnd('.')?.plus(".") ?: app.getString(R.string.keep_import_no_file)
            }
            close(app)
            shown.value = State.Done(counts, ready.export.failed.size, stopped, problem)
        }
    }

    /** Stops reading or writing; what is written stays. */
    fun stop() { job?.cancel() }

    /** Back to the start, once nothing runs. */
    fun reset(context: Context) {
        if (job?.isActive == true) return
        close(context.applicationContext)
        shown.value = State.Idle
    }

    private fun close(context: Context) {
        files = emptyMap()
        for (file in opened) runCatching { file.close() }
        opened.clear()
        copies(context).deleteRecursively()
    }

    private fun copies(context: Context) = File(context.cacheDir, "keep-import")

    /** Stays open until the import ends: the right to read a picked file ends with the screen that picked it, an open file does not. */
    private fun open(context: Context, uri: Uri, checkActive: () -> Unit): ImportSource {
        val file = try { context.contentResolver.openFileDescriptor(uri, "r") } catch (error: Exception) { Log.w("JotDropKeep", "Could not open the export", error); null }
            ?: throw Refusal(R.string.keep_import_unreadable)
        opened += file
        if (file.statSize >= 0 && canSeek(file)) return OpenFile(file)
        // A file that only comes as a stream (from some cloud drives) is read from a copy.
        val copy = File(copies(context).apply { mkdirs() }, "${opened.size}.zip")
        try {
            ParcelFileDescriptor.AutoCloseInputStream(file).use { input ->
                copy.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        checkActive()
                        val count = input.read(buffer)
                        if (count < 0) break
                        output.write(buffer, 0, count)
                    }
                }
            }
        } catch (error: IOException) {
            Log.w("JotDropKeep", "Could not copy the export", error)
            throw Refusal(if (isFull(context, error)) R.string.keep_import_full else R.string.keep_import_unreadable)
        }
        return OpenFile(ParcelFileDescriptor.open(copy, ParcelFileDescriptor.MODE_READ_ONLY).also { opened += it })
    }

    private fun canSeek(file: ParcelFileDescriptor) = try { Os.lseek(file.fileDescriptor, 0, OsConstants.SEEK_CUR); true } catch (_: ErrnoException) { false }

    /** Was the phone full? Android's file provider only says that there is no new file, not why, so the free space counts too. */
    private fun isFull(context: Context, error: Throwable): Boolean =
        generateSequence(error) { it.cause }.take(8).any { (it as? ErrnoException)?.errno == OsConstants.ENOSPC } || context.cacheDir.usableSpace < 16L * 1024 * 1024

    private class OpenFile(private val file: ParcelFileDescriptor) : ImportSource {
        override val size = file.statSize
        override fun read(at: Long, length: Int): ByteArray {
            val bytes = ByteArray(length)
            var done = 0
            while (done < length) {
                val count = try { Os.pread(file.fileDescriptor, bytes, done, length - done, at + done) } catch (error: ErrnoException) { throw IOException(error.message, error) }
                if (count <= 0) throw EOFException("The export ends too early.")
                done += count
            }
            return bytes
        }
    }
}
