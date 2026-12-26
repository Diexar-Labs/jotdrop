package com.diexar.keepcapture

import android.net.Uri
import androidx.activity.ComponentActivity

/** The open version has no document scanner (the only good one is part of Play services): the camera takes the paper. */
@Suppress("UNUSED_PARAMETER")
class PaperScanner(activity: ComponentActivity, onScan: (pages: List<Uri>, pdf: Uri?) -> Unit) {
    fun start(camera: () -> Unit) = camera()
}
