package com.diexar.keepcapture

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Info
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp

/**
 * The extra copies syncs cleared away (#175), added up until the person taps the line away. The sync message says it
 * too, but only on the JotDrop Cloud screen, and the next sync replaces it: on the board the card would leave without
 * a word.
 */
internal object ClearedCopies {
    private const val PREFS = "jotdrop-cleared-copies"

    @Synchronized
    fun add(context: Context, cleared: CloudSettled) {
        val now = read(context) + cleared
        prefs(context).edit().putInt("trashed", now.trashed).putInt("same", now.same).putInt("doubles", now.doubles).apply()
    }

    @Synchronized
    fun read(context: Context): CloudSettled = prefs(context).let { CloudSettled(it.getInt("trashed", 0), it.getInt("same", 0), it.getInt("doubles", 0)) }

    @Synchronized
    fun dismiss(context: Context) = prefs(context).edit().clear().apply()

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

/** The line on the board about [ClearedCopies]: it stays until it is tapped away, with a way to the trash. */
@Composable
internal fun ClearedCopiesLine(onOpenTrash: () -> Unit) {
    val context = LocalContext.current
    val changes by CloudSyncManager.changes.collectAsState()
    var dismissed by remember { mutableStateOf(0) }
    val shown = remember(changes, dismissed) { ClearedCopies.read(context) }
    if (shown == CloudSettled()) return
    Surface(
        color = MaterialTheme.colorScheme.secondaryContainer,
        contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Row(
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(start = 12.dp, end = 4.dp),
        ) {
            Icon(Icons.Filled.Info, contentDescription = null, modifier = Modifier.padding(top = 12.dp))
            Column(Modifier.weight(1f).padding(top = 12.dp, bottom = if (shown.trashed > 0) 0.dp else 12.dp)) {
                if (shown.trashed > 0) Text(pluralStringResource(R.plurals.copies_board_moved, shown.trashed, shown.trashed), style = MaterialTheme.typography.bodyMedium)
                if (shown.doubles > 0) Text(pluralStringResource(R.plurals.copies_board_doubles, shown.doubles, shown.doubles), style = MaterialTheme.typography.bodyMedium)
                if (shown.same > 0) Text(pluralStringResource(R.plurals.copies_board_same, shown.same, shown.same), style = MaterialTheme.typography.bodyMedium)
                if (shown.trashed > 0) TextButton(onClick = onOpenTrash) { Text(stringResource(R.string.copies_board_open_trash)) }
            }
            IconButton(onClick = { ClearedCopies.dismiss(context); dismissed++ }) {
                Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.update_dismiss))
            }
        }
    }
}
