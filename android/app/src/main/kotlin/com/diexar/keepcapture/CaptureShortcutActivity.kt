package com.diexar.keepcapture

import android.content.Intent
import android.os.Bundle

/**
 * Holding the app icon and choosing a new note, a new list or a photo lands here (issue #91). A launcher shortcut
 * closes every screen in its task, and the editor saves only on the way back, so this screen has its own task, like
 * [VoiceMemoShortcutActivity], and passes the choice on to the board as a widget button does: REORDER_TO_FRONT leaves
 * an open editor alive behind it, with its unsaved text. Not exported: only the shortcuts start it.
 */
class CaptureShortcutActivity : ThemedAppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Anything but the three choices only opens the board.
        val action = intent.action?.takeIf { it in ACTIONS }
        startActivity(
            Intent(this, NotesListActivity::class.java).setAction(action)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
        )
        finish()
    }

    companion object {
        const val ACTION_LIST = "com.diexar.keepcapture.action.NEW_LIST"
        private val ACTIONS = setOf(QuickCaptureWidget.ACTION_NOTE, ACTION_LIST, QuickCaptureWidget.ACTION_PHOTO)
    }
}
