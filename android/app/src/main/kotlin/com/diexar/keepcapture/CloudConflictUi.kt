package com.diexar.keepcapture

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant

/** What a choice is called on the screen and does, for the two versions that are there. */
private class ChoiceWords(val button: String, val question: String?, val done: String)

/** [question]: only where the choice deletes the note on one side; then the screen asks first (design A6, part 5, point 7). */
private fun choiceWords(choice: CloudSyncChoice, shown: CloudSyncConflict, name: String): ChoiceWords {
    val note = shown.path.startsWith("notes/")
    val trash = if (note) " The other one is in Trash." else ""
    return when {
        choice == CloudSyncChoice.BOTH -> ChoiceWords("Keep both", null, "Kept both, as two notes.")
        choice == CloudSyncChoice.PHONE && !shown.onPhone -> ChoiceWords("Delete it in the cloud too",
            "\"$name\" was deleted on this phone. This deletes it in the cloud too, on all your devices. The cloud keeps it in its trash and history.", "Deleted in the cloud too.")
        choice == CloudSyncChoice.PHONE && shown.cloudDeleted -> ChoiceWords("Keep this phone's version", null, "Kept this phone's version: it is back in the cloud.")
        choice == CloudSyncChoice.PHONE -> ChoiceWords("Keep this phone's version", null, "Kept this phone's version.$trash")
        !shown.onPhone -> ChoiceWords("Bring it back from the cloud", null, "The note is back from the cloud.")
        shown.cloudDeleted -> ChoiceWords("Remove it from this phone",
            "\"$name\" was deleted in the cloud. This removes it from this phone too." + if (note) " The version on this phone goes to Trash on this phone." else "", "Removed from this phone.")
        else -> ChoiceWords("Keep the cloud's version", null, "Kept the cloud's version.$trash")
    }
}

/** What to say when a choice or a comparison did not go through. A choice runs as a sync, so part of it can be done already. */
internal fun cloudProblem(error: Exception): String = when (error) {
    is CloudSyncException, is CloudRequestException -> error.message
    is java.io.IOException -> "The cloud could not be reached. Sync again to see what is left to do."
    is IllegalArgumentException, is IllegalStateException -> error.message
    else -> null
} ?: "This did not finish. Sync again to see what is left to do."

private val taskLine = Regex("^(\\s*)- \\[([ xX])] ")
/** A task shows with its box, as everywhere in the app; every other line as it is in the note. */
private fun shownText(line: String): String = taskLine.replace(line) { it.groupValues[1] + if (it.groupValues[2] == " ") "☐ " else "☑ " }

/**
 * A note changed in two places, on a page of its own (design A6, part 4): both versions under each other, what the
 * other one does not have marked with a sign and a line in the margin, never by colour alone, and the choices. The
 * choice is for the two versions read here ([CloudSyncManager.compare]); when either changed since, nothing happens
 * and the screen shows them as they are then.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ConflictScreen(path: String, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var shown by remember { mutableStateOf<CloudComparison?>(null) }
    var busy by remember { mutableStateOf(true) }
    var problem by remember { mutableStateOf<String?>(null) }
    var round by remember { mutableStateOf(0) }
    var asking by remember { mutableStateOf<CloudSyncChoice?>(null) }
    var openPhone by remember { mutableStateOf(emptySet<Int>()) }
    var openCloud by remember { mutableStateOf(emptySet<Int>()) }
    val name = path.substringAfterLast('/').removeSuffix(".md")
    val folder = path.substringBeforeLast('/').removePrefix("notes").trim('/')
    val isNote = path.startsWith("notes/")

    LaunchedEffect(round) {
        busy = true
        try { shown = CloudSyncManager.compare(context, path); openPhone = emptySet(); openCloud = emptySet() }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (error: Exception) { problem = cloudProblem(error) }
        finally { busy = false }
    }
    // Both sides hold the same text by now: nothing is left to choose, only the copy to clear away.
    val same = shown?.lines?.all { it.kind == CloudVersionDiff.Kind.SAME } == true
    // Deleted on both sides by now (the cloud deleted it after the sync that saw the conflict): nothing is left to choose either.
    val gone = shown?.conflict?.let { !it.onPhone && it.cloudDeleted } == true
    fun choose(choice: CloudSyncChoice) {
        val version = shown ?: return
        if (busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                // A choice that has started finishes, also when this screen closes or turns meanwhile: half a choice helps nobody.
                val result = withContext(NonCancellable) { CloudSyncManager.resolve(context, listOf(version.conflict), choice) }
                if (result.left.isEmpty()) {
                    Toast.makeText(context, when {
                        path !in result.applied -> "This note needed no choice any more."
                        same -> "The extra copy is gone."
                        gone -> if (isNote) "The extra copy is in Trash." else "Nothing was left to choose."
                        else -> choiceWords(choice, version.conflict, name).done
                    }, Toast.LENGTH_LONG).show()
                    onClose()
                } else {
                    // The choice was for what this screen showed, and that is not what is there any more.
                    problem = "Nothing was changed: the note changed again while you were looking, or it is open in the editor. Here are both versions as they are now."
                    round++
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { problem = cloudProblem(error) }
            finally { busy = false }
        }
    }

    BackHandler(onBack = onClose)
    Scaffold(
        modifier = Modifier.background(MaterialTheme.colorScheme.background).safeSidesPadding(),
        topBar = { TopAppBar(title = { Text("Changed in two places") }, navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } }) },
        bottomBar = {
            val version = shown?.conflict ?: return@Scaffold
            Surface(tonalElevation = 3.dp) {
                BoxWithConstraints(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars).padding(horizontal = 16.dp, vertical = 8.dp)) {
                    if (same || gone) FilledTonalButton({ choose(CloudSyncChoice.PHONE) }, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !busy) { Text("Remove the extra copy") }
                    else {
                        val choices = listOfNotNull(CloudSyncChoice.PHONE, CloudSyncChoice.CLOUD,
                            // "Both" is the side that is left when the other deleted the note, and a file is not a note to keep twice.
                            CloudSyncChoice.BOTH.takeIf { isNote && version.onPhone && !version.cloudDeleted })
                        @Composable fun button(choice: CloudSyncChoice, modifier: Modifier) {
                            val words = choiceWords(choice, version, name)
                            val onClick: () -> Unit = { if (words.question != null) asking = choice else choose(choice) }
                            if (choice == CloudSyncChoice.BOTH) OutlinedButton(onClick, modifier.heightIn(min = 48.dp), enabled = !busy) { Text(words.button) }
                            else FilledTonalButton(onClick, modifier.heightIn(min = 48.dp), enabled = !busy) { Text(words.button) }
                        }
                        // Side by side where there is room (a phone on its side), under each other on a narrow screen.
                        if (maxWidth >= 600.dp) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { for (choice in choices) button(choice, Modifier.weight(1f)) }
                        else Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { for (choice in choices) button(choice, Modifier.fillMaxWidth()) }
                    }
                }
            }
        },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(vertical = 12.dp)) {
            item {
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(name, style = MaterialTheme.typography.headlineSmall)
                    if (folder.isNotEmpty() && isNote) Text("In $folder", style = MaterialTheme.typography.bodySmall)
                    if (busy) LinearProgressIndicator(Modifier.fillMaxWidth().semantics { contentDescription = "Working" })
                    problem?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
                    if (shown == null && !busy) OutlinedButton(onClick = { problem = null; round++ }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Try again") }
                    shown?.let { version ->
                        Text(when {
                            gone -> "This ${if (isNote) "note" else "file"} is deleted on this phone and in the cloud by now. Only the extra copy is left."
                            !isNote -> "This file was changed on this phone and somewhere else. Choose which version to keep."
                            same -> "Both versions are the same now. Only the extra copy is left."
                            version.lines != null -> "This note was changed on this phone and somewhere else. Lines with ≠ and a line in the margin are not in the other version. Choose which version to keep."
                            !version.conflict.onPhone || version.conflict.cloudDeleted -> "This note was changed on one side and deleted on the other. Choose what to keep."
                            else -> "This note was changed on this phone and somewhere else. It is too long to show what differs here. Choose which version to keep."
                        }, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
            shown?.let { version ->
                versionBlock(this, "phone", "On this phone", version.phoneSaved?.let { Instant.ofEpochMilli(it).toString() }, if (version.conflict.onPhone) null else "Deleted on this phone.",
                    version.phoneSize, version.phone, version.lines?.let { CloudVersionDiff.side(it, second = false, openPhone) }) { openPhone = openPhone + it }
                versionBlock(this, "cloud", "In the cloud", version.cloudSaved, if (version.conflict.cloudDeleted) "Deleted in the cloud." else null,
                    version.cloudSize, version.cloud, version.lines?.let { CloudVersionDiff.side(it, second = true, openCloud) }) { openCloud = openCloud + it }
            }
        }
    }
    asking?.let { choice ->
        val words = shown?.conflict?.let { choiceWords(choice, it, name) }
        if (words?.question != null) AlertDialog(onDismissRequest = { asking = null }, title = { Text("${words.button}?") }, text = { Text(words.question) },
            confirmButton = { TextButton(onClick = { asking = null; choose(choice) }) { Text(words.button) } },
            dismissButton = { TextButton(onClick = { asking = null }) { Text("Cancel") } })
    }
}

/** One version: its name and when it was saved stay in view while its text scrolls, so a long note never leaves you guessing which one you read. */
@OptIn(ExperimentalFoundationApi::class)
private fun versionBlock(list: LazyListScope, key: String, title: String, saved: String?, gone: String?, size: Long?, text: String?,
    marked: List<CloudVersionDiff.Shown>?, onOpen: (Int) -> Unit) {
    list.stickyHeader(key = "$key-title") {
        Surface(color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics(mergeDescendants = true) {}) {
                Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                (gone ?: saved?.let { at -> "Saved ${runCatching { momentLabel(at) }.getOrDefault(at)}" })?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            }
        }
    }
    when {
        gone != null -> Unit
        // A file that is not a note, or a note too long to show here, is told by its size.
        text == null -> list.item(key = "$key-file") { Text("${((size ?: 0) + 1023) / 1024} KB", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = MaterialTheme.typography.bodyMedium) }
        marked == null -> list.items(text.replace("\r\n", "\n").split('\n')) { VersionLine(it, false) }
        else -> list.items(marked) { line ->
            if (line.gap > 0) Text("Show ${line.gap} more lines that are the same in both", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.fillMaxWidth().clickable(role = Role.Button) { onOpen(line.at) }.heightIn(min = 48.dp).padding(start = 36.dp, end = 16.dp, top = 14.dp))
            else VersionLine(line.text, line.differs)
        }
    }
}

@Composable
private fun VersionLine(text: String, differs: Boolean) {
    val bar = MaterialTheme.colorScheme.primary
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 16.dp).drawBehind { if (differs) drawRect(bar, size = Size(4.dp.toPx(), size.height)) }
        .semantics(mergeDescendants = true) { if (differs) stateDescription = "Not in the other version" }.padding(vertical = 2.dp)) {
        Text(if (differs) "≠" else "", Modifier.padding(start = 8.dp).width(20.dp).clearAndSetSemantics {}, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = bar)
        Text(shownText(text).ifEmpty { " " }, style = MaterialTheme.typography.bodyMedium, fontWeight = if (differs) FontWeight.SemiBold else null)
    }
}

/**
 * "Resolve all" (design A6, part 4, point 4): one side for every file changed in two places, each side with the number
 * and a question first. [conflicts] as the last sync left them.
 */
@Composable
internal fun ResolveAllDialog(conflicts: List<CloudSyncConflict>, onChoose: (CloudSyncChoice) -> Unit, onDismiss: () -> Unit) {
    var side by rememberSaveable { mutableStateOf<CloudSyncChoice?>(null) }
    val count = conflicts.size
    val goneHere = conflicts.count { !it.onPhone && !it.cloudDeleted }
    val goneThere = conflicts.count { it.cloudDeleted && it.onPhone }
    val files = conflicts.count { !it.path.startsWith("notes/") }
    fun some(number: Int, one: String, more: String) = if (number == 0) "" else " " + (if (number == 1) "1 of them $one" else "$number of them $more")
    // An attached file has no trash: the version it gives up stays next to it, where no screen shows it.
    val attached = some(files, "is an attached file: its other version stays next to the file, out of sight.", "are attached files: their other versions stay next to the files, out of sight.")
    when (side) {
        null -> AlertDialog(onDismissRequest = onDismiss, title = { Text("Resolve all $count") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("$count notes were changed on this phone and somewhere else. Keep the same side for all of them. To look at them one by one, use Resolve now.")
                    FilledTonalButton(onClick = { side = CloudSyncChoice.PHONE }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Keep all $count from this phone") }
                    FilledTonalButton(onClick = { side = CloudSyncChoice.CLOUD }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Keep all $count from the cloud") }
                }
            },
            confirmButton = { TextButton(onClick = onDismiss) { Text("Cancel") } })
        CloudSyncChoice.PHONE -> AlertDialog(onDismissRequest = onDismiss, title = { Text("Keep all $count from this phone?") },
            text = { Text("For $count notes the version on this phone becomes the one in the cloud. The cloud's versions go to Trash on this phone and stay in the cloud's history." +
                some(goneHere, "was deleted on this phone and is deleted in the cloud too.", "were deleted on this phone and are deleted in the cloud too.") + attached) },
            confirmButton = { TextButton(onClick = { onChoose(CloudSyncChoice.PHONE) }) { Text("Keep all from this phone") } },
            dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } })
        else -> AlertDialog(onDismissRequest = onDismiss, title = { Text("Keep all $count from the cloud?") },
            text = { Text("For $count notes the cloud's version replaces the one on this phone. The versions on this phone go to Trash on this phone." +
                some(goneThere, "was deleted in the cloud and is removed from this phone.", "were deleted in the cloud and are removed from this phone.") + attached) },
            confirmButton = { TextButton(onClick = { onChoose(CloudSyncChoice.CLOUD) }) { Text("Keep all from the cloud") } },
            dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } })
    }
}
