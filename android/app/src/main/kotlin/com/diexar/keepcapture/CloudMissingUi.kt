package com.diexar.keepcapture

import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun wordsOf(context: android.content.Context, list: CloudMissingList): CloudMissing.Words? =
    CloudMissing.words(list.files, Storage.getSubfolder(context), Storage.resolveAssetsFolder(context), list.folderGone, list.group.takeIf { list.space != null }, list.removed)

/**
 * The brake on many deletions (design A10, part 4.5): many notes are gone from this phone, a sync left them in the
 * cloud, and the person says what should happen. One card for the own notes and one for each shared group, as the last
 * sync left them. The same the other way (phase R4): many notes were deleted in the cloud, a sync left them on this
 * phone, and that question has a card of its own. [board]: on the notes list the card says it in full; on the cloud screen the sync message already
 * did, and only the button shows. [onReview] opens [MissingDialog], which the screen itself holds: the card can leave
 * the screen while an answer runs, when the notes come back into an empty list. The texts are in English, like the
 * rest of the cloud screens.
 */
@Composable
internal fun MissingNotes(board: Boolean, enabled: Boolean = true, onReview: (CloudMissingList) -> Unit) {
    val context = LocalContext.current
    val changes by CloudSyncManager.changes.collectAsState()
    var lists by remember { mutableStateOf(emptyList<CloudMissingList>()) }
    LaunchedEffect(changes) { lists = withContext(Dispatchers.IO) { runCatching { CloudSyncManager.missing(context) }.getOrDefault(emptyList()) } }
    for (list in lists) {
        val words = wordsOf(context, list) ?: continue
        if (!board) Button(onClick = { onReview(list) }, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            // Two questions can be open at once: the button says which one it opens.
            val what = if (list.removed) "Review what was deleted" else "Review"
            Text(if (list.space == null) what else "$what${if (list.removed) " in" else ""} ${list.group?.takeIf { it.isNotEmpty() } ?: "a shared group"}")
        } else Surface(
            color = MaterialTheme.colorScheme.secondaryContainer,
            contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
            shape = RoundedCornerShape(10.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            Column(Modifier.padding(start = 12.dp, top = 10.dp, end = 8.dp, bottom = 4.dp)) {
                // A sign and words, never colour alone.
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(Icons.Filled.Warning, contentDescription = null)
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(words.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        Text(words.card, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                TextButton(onClick = { onReview(list) }, modifier = Modifier.padding(start = 24.dp)) { Text("Review") }
            }
        }
    }
}

/**
 * The window that asks. The safe answer is the main button: whoever taps without reading loses nothing. The buttons
 * differ in words, shape and place, not only in colour, and there is no second question (design A10, part 8, points 2
 * and 3). The answer is for the files this window shows.
 */
@Composable
internal fun MissingDialog(list: CloudMissingList, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val words = remember(list) { wordsOf(context, list) } ?: return
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    fun answer(restore: Boolean) {
        if (busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                // An answer that has started finishes, also when this window closes or the screen turns meanwhile.
                val result = withContext(NonCancellable) { CloudSyncManager.answerMissing(context, list, restore) }
                Toast.makeText(context, CloudMissing.done(result.applied, restore, list.space != null, result.left, list.removed), Toast.LENGTH_LONG).show()
                onClose()
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { problem = cloudProblem(error) }
            finally { busy = false }
        }
    }
    AlertDialog(onDismissRequest = { if (!busy) onClose() }, title = { Text(words.title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(words.body)
                Text(words.names, fontWeight = FontWeight.SemiBold)
                words.also?.let { Text(it) }
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth().semantics { contentDescription = "Working" })
                problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                Button(onClick = { answer(true) }, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(words.restore) }
                OutlinedButton(onClick = { answer(false) }, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(words.delete) }
            }
        },
        confirmButton = { TextButton(onClick = onClose, enabled = !busy) { Text("Not now") } })
}
