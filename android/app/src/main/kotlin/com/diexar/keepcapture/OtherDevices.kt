package com.diexar.keepcapture

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

/**
 * Where else JotDrop runs (Eric, 25 Dec 2026). Words only, and the web app's address to copy instead of a link: the web app
 * sells JotDrop Plus, and Google Play allows no link to a page that can lead to a payment. Without the apps the account
 * already has: [known], as the cloud's device list names them, signed-out devices too. [oneDevice]: Free with one device,
 * where another device needs JotDrop Plus.
 */
@Composable
private fun OtherDevicesList(server: String, oneDevice: Boolean, known: Set<String> = emptySet()) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    val address = server.substringAfter("//")
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Use the same account everywhere, and your notes are there too. Every app or browser you connect counts as one device. " +
            if (oneDevice) "Free syncs 1 device. With JotDrop Plus your notes are on all your devices." else "How many of them sync depends on your plan, and JotDrop Plus syncs them all.", style = MaterialTheme.typography.bodyMedium)
        if ("web" !in known) {
            Place("On your computer", "Open $address in your browser and log in with the same account. There is nothing to install.")
            OutlinedButton(onClick = {
                context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("JotDrop web address", server))
                copied = true
            }, modifier = Modifier.heightIn(min = 48.dp)) { Text(if (copied) "Address copied" else "Copy the address") }
        }
        if ("obsidian" !in known) Place("In Obsidian", "Search for JotDrop under Community plugins, install it, and log in under Cloud sync in its settings.")
        if ("joplin" !in known) Place("In Joplin", "On your computer, search for JotDrop under Plugins in Joplin's options and connect it with a pairing code from Devices. " +
            "Your JotDrop notes come into Joplin. Notes you make in Joplin stay there.")
        if ("clipper" !in known) Place("In Chrome", "The JotDrop Web Clipper from the Chrome Web Store saves web pages to your notes. Connect it with a pairing code from Devices.")
    }
}

@Composable
private fun Place(where: String, how: String) {
    Column {
        Text(where, style = MaterialTheme.typography.titleSmall)
        Text(how, style = MaterialTheme.typography.bodyMedium)
    }
}

/** On the Devices page, above the list: [open] while this phone is the only device, until the person chooses. Gone once the account has every app. */
@Composable
internal fun OtherDevicesCard(server: String, known: Set<String>, open: Boolean, oneDevice: Boolean) {
    if (known.containsAll(listOf("web", "obsidian", "joplin", "clipper"))) return
    var chosen by rememberSaveable { mutableStateOf<Boolean?>(null) }
    val shown = chosen ?: open
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("JotDrop on your other devices", style = MaterialTheme.typography.titleMedium)
            if (shown) OtherDevicesList(server, oneDevice, known)
            TextButton(onClick = { chosen = !shown }) { Text(if (shown) "Hide" else "Show where JotDrop runs") }
        }
    }
}

/** Once, right after making an account: after the recovery code and the authenticator offer. */
@Composable
internal fun OtherDevicesDialog(server: String, oneDevice: Boolean) {
    val flow = CloudAccountFlow
    if (!flow.otherDevices || flow.recoveryCode != null || flow.secureOffer != null || flow.totpTurnedOn) return
    AlertDialog(onDismissRequest = { flow.otherDevices = false }, title = { Text("Next: open JotDrop on your computer") },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            OtherDevicesList(server, oneDevice)
            Text("You can find this list again under Devices.", style = MaterialTheme.typography.bodySmall)
        } },
        confirmButton = { TextButton(onClick = { flow.otherDevices = false }) { Text("Got it") } })
}
