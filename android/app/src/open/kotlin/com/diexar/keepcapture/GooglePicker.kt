package com.diexar.keepcapture

import android.content.Context

/** The open version has no Google account picker (it is part of Play services): "Continue with Google" opens the browser. */
@Suppress("UNUSED_PARAMETER")
internal object GooglePicker {
    const val AVAILABLE = false

    suspend fun pick(context: Context, clientId: String, nonce: String, onToken: suspend (String) -> Unit): Boolean = false
}
