package com.diexar.keepcapture

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.DropdownMenu
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

// Screen edges (#135). Every screen draws edge to edge. In landscape the camera cutout and a
// navigation bar at the side lie over the left or right edge, and nothing kept buttons out of them.

/** Keeps a screen's content out of the camera strip and a side navigation bar. Put it on the Scaffold, after the background. */
internal fun Modifier.safeSidesPadding(): Modifier = composed {
    windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))
}

/**
 * A DropdownMenu that stays on the screen. A long menu grew as tall as the whole screen; the system then
 * moved it below the status bar and its last item fell off the bottom. Capped, the menu scrolls instead.
 * The cap leaves Material's own 48 dp margin above and below, so the menu still finds a place to open.
 * Measured on the activity's own window: a menu inside a dialog would otherwise get the dialog's height.
 */
@Composable
internal fun SafeDropdownMenu(
    expanded: Boolean,
    onDismissRequest: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val screen = LocalContext.current.findActivity()?.window?.decorView ?: LocalView.current
    val bars = ViewCompat.getRootWindowInsets(screen)?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    val room = with(LocalDensity.current) { (screen.height - (bars?.top ?: 0) - (bars?.bottom ?: 0)).toDp() } - 96.dp
    DropdownMenu(expanded, onDismissRequest, Modifier.heightIn(max = room.coerceAtLeast(96.dp)), content = content)
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
