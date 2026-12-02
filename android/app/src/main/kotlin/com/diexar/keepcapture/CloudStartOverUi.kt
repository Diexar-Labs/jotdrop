package com.diexar.keepcapture

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationCompat
import androidx.core.content.getSystemService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.time.Instant
import java.util.Date

private fun dateTime(at: String): String = runCatching { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date.from(Instant.parse(at))) }.getOrDefault(at)
private fun longDay(at: String): String? = runCatching { DateFormat.getDateInstance(DateFormat.LONG).format(Date.from(Instant.parse(at))) }.getOrNull()

/**
 * A start-over that waits 7 days, as the last sync heard it from the cloud: kept here so the board, the cloud screen and
 * a notification can say so until it is cancelled, finished or over, or put away on this phone with "It was me".
 * Two dates and nothing secret, so plain preferences hold them. The texts are in English, like the rest of the cloud screens.
 */
internal object CloudStartOverNotice {
    private const val PREFS = "jotdrop-start-over"
    private const val REQUESTED = "requestedAt"
    private const val READY = "readyAt"
    private const val SEEN = "seen"
    private const val CHANNEL = "account_security"
    private const val NOTIFICATION = 0x4a01
    const val TITLE = "Someone asked to start your JotDrop cloud over"
    const val CANCELLED = "The request to start over is cancelled. Nothing was deleted."
    private val changed = MutableStateFlow(0L)
    val changes = changed.asStateFlow()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun text(asked: CloudWaitingRestart): String = "Someone asked to start your JotDrop cloud over. From ${dateTime(asked.readyAt)} they can delete everything in your cloud " +
        "and sign out all devices. Was this not you? Then someone can read your email: change your email password and tap \"Cancel the request\"."

    /** The request the notice is about: the one that waits, unless "It was me" put it away. */
    fun waiting(context: Context): CloudWaitingRestart? {
        val saved = prefs(context)
        return CloudStartOver.waiting(saved.getString(REQUESTED, null), saved.getString(READY, null))?.takeIf { CloudStartOver.shown(it, saved.getString(SEEN, null)) }
    }

    /** What the cloud just said, at every sync; null: nothing waits (any more), or this phone left that cloud. */
    fun learn(context: Context, asked: CloudWaitingRestart?) {
        val saved = prefs(context)
        if (CloudStartOver.waiting(saved.getString(REQUESTED, null), saved.getString(READY, null)) == asked) return
        saved.edit().apply { if (asked == null) { remove(REQUESTED); remove(READY) } else { putString(REQUESTED, asked.requestedAt); putString(READY, asked.readyAt) } }.apply()
        // A new request is said once in the notification bar; the notice in the app stays while it waits.
        if (asked != null && CloudStartOver.shown(asked, saved.getString(SEEN, null))) notify(context, asked) else dismiss(context)
        changed.value++
    }

    /** "It was me": away on this phone, for this request. The request itself stays. */
    fun putAway(context: Context) {
        val saved = prefs(context)
        saved.edit().putString(SEEN, saved.getString(REQUESTED, null)).apply()
        dismiss(context)
        changed.value++
    }

    /** "Cancel the request": the request is gone in the cloud; nothing was deleted. */
    suspend fun cancel(context: Context) = withContext(Dispatchers.IO) {
        val client = CloudSyncManager.client(context) ?: throw CloudSyncException("Sign in to JotDrop Cloud first.")
        CloudAccount.cancelRestart(client)
        learn(context, null)
    }

    private fun dismiss(context: Context) { runCatching { context.getSystemService<NotificationManager>()?.cancel(NOTIFICATION) } }

    private fun notify(context: Context, asked: CloudWaitingRestart) {
        val manager = context.getSystemService<NotificationManager>() ?: return
        try {
            if (manager.getNotificationChannel(CHANNEL) == null) manager.createNotificationChannel(
                NotificationChannel(CHANNEL, "Account security", NotificationManager.IMPORTANCE_HIGH).apply { description = "When someone asks to start your JotDrop cloud over." })
            // The board holds the notice with "Cancel the request" and "It was me".
            val open = Intent(context, NotesListActivity::class.java).apply { flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP }
            manager.notify(NOTIFICATION, NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(TITLE)
                .setContentText("Was this not you? Open JotDrop to cancel the request.")
                .setStyle(NotificationCompat.BigTextStyle().bigText(text(asked)))
                .setContentIntent(PendingIntent.getActivity(context, NOTIFICATION, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .build())
        } catch (_: SecurityException) {
            // Notifications are not allowed for this app (Android 13 and up): the notice in the app says it.
        }
    }
}

/**
 * The notice while a start-over waits: on the board and on the cloud screen of every signed-in phone, with the way to
 * stop it. A sign and words, never colour alone.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun StartOverNotice() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val changes by CloudStartOverNotice.changes.collectAsState()
    var asked by remember { mutableStateOf<CloudWaitingRestart?>(null) }
    var working by remember { mutableStateOf(false) }
    LaunchedEffect(changes) { asked = withContext(Dispatchers.IO) { runCatching { CloudStartOverNotice.waiting(context) }.getOrNull() } }
    val shown = asked ?: return
    Surface(
        color = MaterialTheme.colorScheme.secondaryContainer,
        contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Column(Modifier.padding(start = 12.dp, top = 10.dp, end = 8.dp, bottom = 4.dp)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Icons.Filled.Warning, contentDescription = null)
                Text(CloudStartOverNotice.text(shown), style = MaterialTheme.typography.bodyMedium)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(start = 24.dp)) {
                TextButton(enabled = !working, onClick = {
                    working = true
                    scope.launch {
                        try { CloudStartOverNotice.cancel(context); Toast.makeText(context, CloudStartOverNotice.CANCELLED, Toast.LENGTH_LONG).show() }
                        catch (error: CancellationException) { throw error }
                        catch (error: Exception) { Toast.makeText(context, cloudProblem(error), Toast.LENGTH_LONG).show() }
                        finally { working = false }
                    }
                }) { Text("Cancel the request", fontWeight = FontWeight.Bold) }
                TextButton(enabled = !working, onClick = { CloudStartOverNotice.putAway(context) }) { Text("It was me") }
            }
        }
    }
}

/**
 * Before the notes on this phone go up to a cloud they did not sync with before. After starting over an account has a
 * new cloud, and that can be someone else's doing: the notes here go up only when the person says so. "Stop"
 * disconnects this phone; nothing was sent. Neither button is the easy one: both say what they do.
 */
@Composable
internal fun OtherCloudDialog(other: CloudOtherCloud, enabled: Boolean, onUpload: () -> Unit, onStop: () -> Unit, onDismiss: () -> Unit) {
    val day = other.restartedAt?.let(::longDay)
    AlertDialog(onDismissRequest = onDismiss,
        title = { Text(if (day != null) "This cloud was started over" else "This is another cloud") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (day != null) "This account's cloud was started over on $day. The notes on this phone are not in it yet. Did you start over yourself?"
                    else "This phone synced with another JotDrop cloud before. Its notes are not in the cloud you are signed in to now. Did you choose that yourself, for example with another account?")
                Text("If you did not, someone else ${if (day != null) "controls" else "may control"} this account. Do not upload: tap Stop, then \"Forgot password?\" and \"I have neither: start the cloud over\" to take it back.")
            }
        },
        confirmButton = { TextButton(onClick = onUpload, enabled = enabled) { Text("Upload my notes") } },
        dismissButton = { TextButton(onClick = onStop, enabled = enabled) { Text("Stop") } })
}
