package com.diexar.keepcapture

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.diexar.keepcapture.ui.JotDropTheme
import kotlinx.coroutines.flow.MutableStateFlow

/** Import from Google Keep: how to get the file from Google, the folder when there is none yet, the file, what is in it, and the import. */
class KeepImportActivity : ThemedComponentActivity() {
    private val hasVault = MutableStateFlow(false)

    private val pickVault = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) Storage.chooseVault(this, uri)
        hasVault.value = Storage.getVaultUri(this) != null
    }

    // Every kind of file: some apps do not say that a zip is a zip, and then it could not be chosen. What is in it is checked.
    private val pickFiles = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { KeepImporter.read(this, it) }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        hasVault.value = Storage.getVaultUri(this) != null
        setContent {
            JotDropTheme {
                val state by KeepImporter.state.collectAsState()
                val vault by hasVault.collectAsState()
                KeepImportScreen(state, vault, onClose = ::finish, onChooseFolder = { pickVault.launch(suggestedVaultPlace()) }, onChooseFile = { pickFiles.launch(arrayOf("*/*")) })
            }
        }
    }

    override fun onDestroy() {
        // An import that runs goes on; what is done or only looked at is over when this screen closes.
        if (isFinishing) KeepImporter.reset(this)
        super.onDestroy()
    }
}

private fun openTakeout(context: Context) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://takeout.google.com/")))
    } catch (_: android.content.ActivityNotFoundException) {
        Toast.makeText(context, "takeout.google.com", Toast.LENGTH_LONG).show()
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun KeepImportScreen(state: KeepImporter.State, hasVault: Boolean, onClose: () -> Unit, onChooseFolder: () -> Unit, onChooseFile: () -> Unit) {
    val busy = state is KeepImporter.State.Reading || state is KeepImporter.State.Writing
    val view = LocalView.current
    // With the screen off Android soon puts the app to sleep, and the import with it.
    DisposableEffect(busy) {
        view.keepScreenOn = busy
        onDispose { view.keepScreenOn = false }
    }
    Scaffold(modifier = Modifier.background(MaterialTheme.colorScheme.background).safeSidesPadding(), topBar = {
        TopAppBar(title = { Text(stringResource(R.string.keep_import_title)) },
            navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.ai_back)) } })
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when (state) {
                KeepImporter.State.Idle -> Steps(null, hasVault, onChooseFolder, onChooseFile)
                is KeepImporter.State.Refused -> Steps(stringResource(state.message), hasVault, onChooseFolder, onChooseFile)
                is KeepImporter.State.Reading -> {
                    Text(stringResource(R.string.keep_import_reading), style = MaterialTheme.typography.titleMedium)
                    Progress(state.done, state.total)
                    Second(R.string.keep_import_cancel, KeepImporter::stop)
                }
                is KeepImporter.State.Ready -> Found(state.export)
                is KeepImporter.State.Writing -> {
                    Text(stringResource(R.string.keep_import_writing, minOf(state.done + 1, state.total), state.total), style = MaterialTheme.typography.titleMedium)
                    Progress(state.done, state.total)
                    Text(stringResource(R.string.keep_import_keep_open))
                    Second(R.string.keep_import_stop, KeepImporter::stop)
                }
                is KeepImporter.State.Done -> Outcome(state, onClose, onChooseFile)
            }
        }
    }
}

@Composable
private fun Steps(problem: String?, hasVault: Boolean, onChooseFolder: () -> Unit, onChooseFile: () -> Unit) {
    val context = LocalContext.current
    if (problem != null) Text(problem, color = MaterialTheme.colorScheme.error)
    Text(stringResource(R.string.keep_import_intro))
    Heading(stringResource(R.string.keep_import_step_get))
    Text(stringResource(R.string.keep_import_get))
    Second(R.string.keep_import_open_takeout) { openTakeout(context) }
    if (!hasVault) {
        Heading(stringResource(R.string.keep_import_step_folder))
        Text(stringResource(R.string.keep_import_folder))
        Text(stringResource(R.string.welcome_folder_hint), style = MaterialTheme.typography.bodySmall)
        Main(R.string.welcome_choose_folder, onChooseFolder)
    } else {
        Heading(stringResource(R.string.keep_import_step_file, 2))
        Text(stringResource(R.string.keep_import_file))
        Main(R.string.keep_import_choose, onChooseFile)
    }
    Text(stringResource(R.string.keep_import_later), style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun Found(export: KeepImport.Export) {
    val context = LocalContext.current
    Text(stringResource(R.string.keep_import_found), style = MaterialTheme.typography.titleMedium)
    Text(stringResource(R.string.keep_import_found_notes, export.notes.size))
    Count(R.string.keep_import_found_archived, export.notes.count { it.archived })
    Count(R.string.keep_import_found_files, export.notes.flatMap { it.attachments }.distinct().size)
    Count(R.string.keep_import_found_trashed, export.trashed)
    Count(R.string.keep_import_found_unreadable, export.failed.size)
    Count(R.string.keep_import_found_missing, export.notes.sumOf { it.missingAttachments })
    Main(R.string.keep_import_start) { KeepImporter.write(context) }
    Second(R.string.keep_import_cancel) { KeepImporter.reset(context) }
}

@Composable
private fun Outcome(done: KeepImporter.State.Done, onClose: () -> Unit, onChooseFile: () -> Unit) {
    val early = done.stopped || done.problem != null
    when {
        done.problem != null -> Text(stringResource(R.string.keep_import_failed, done.problem), color = MaterialTheme.colorScheme.error)
        done.stopped -> Text(stringResource(R.string.keep_import_stopped), style = MaterialTheme.typography.titleMedium)
        else -> Text(stringResource(R.string.keep_import_done), style = MaterialTheme.typography.titleMedium)
    }
    Text(stringResource(R.string.keep_import_done_imported, done.counts.imported))
    Count(R.string.keep_import_done_existing, done.counts.existing)
    Count(R.string.keep_import_done_unreadable, done.unreadable)
    Count(R.string.keep_import_done_broken, done.counts.broken)
    Count(R.string.keep_import_done_large, done.counts.tooLarge)
    if (early) Main(R.string.keep_import_choose, onChooseFile)
    if (early) Second(R.string.keep_import_close, onClose) else Main(R.string.keep_import_close, onClose)
}

@Composable
private fun Heading(text: String) {
    Spacer(Modifier.height(4.dp))
    Text(text, style = MaterialTheme.typography.titleMedium)
}

@Composable
private fun Count(text: Int, count: Int) { if (count > 0) Text(stringResource(text, count)) }

@Composable
private fun Progress(done: Int, total: Int) {
    if (total > 0) LinearProgressIndicator(progress = { done.toFloat() / total }, modifier = Modifier.fillMaxWidth()) else LinearProgressIndicator(Modifier.fillMaxWidth())
}

@Composable
private fun Main(text: Int, onClick: () -> Unit) { Button(onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(text)) } }

@Composable
private fun Second(text: Int, onClick: () -> Unit) { OutlinedButton(onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(text)) } }
