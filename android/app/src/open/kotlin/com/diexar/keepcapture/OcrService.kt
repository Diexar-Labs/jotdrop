package com.diexar.keepcapture

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** Text in a photo, read on this phone by the open reader. Latin letters only: Chinese and Hindi need the Google Play version. */
object OcrService {
    private var reader: PaddleReader? = null
    private val one = Mutex()

    suspend fun recognizeFromUri(context: Context, imageUri: Uri): Result<String> = withContext(Dispatchers.Default) {
        runCatching {
            // One photo at a time: the reader already uses the fast cores, and a big photo takes memory.
            one.withLock { (reader ?: PaddleReader(context.applicationContext).also { reader = it }).read(context, imageUri) }
        }
    }
}
