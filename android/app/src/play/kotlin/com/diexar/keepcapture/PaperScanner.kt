package com.diexar.keepcapture

import android.app.Activity
import android.net.Uri
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult

/** Google's document scanner, from Play services: the pages of a scan, and the same pages as one PDF. */
class PaperScanner(private val activity: ComponentActivity, onScan: (pages: List<Uri>, pdf: Uri?) -> Unit) {
    private val launcher = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        if (result.resultCode != Activity.RESULT_OK) return@registerForActivityResult
        GmsDocumentScanningResult.fromActivityResultIntent(result.data)?.let { scan -> onScan(scan.pages.orEmpty().map { it.imageUri }, scan.pdf?.uri) }
    }

    /** Opens the scanner; without Play services it says so and [camera] takes over. */
    fun start(camera: () -> Unit) {
        val options = GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(true)
            .setPageLimit(20)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG, GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .build()
        val fallback = {
            Toast.makeText(activity, R.string.scan_unavailable, Toast.LENGTH_LONG).show()
            camera()
        }
        OcrService.prepareOtherScripts(activity)
        try {
            // Tied to this board: turned before Google answers, it is gone, and a launch from it would end the app.
            GmsDocumentScanning.getClient(options).getStartScanIntent(activity)
                .addOnSuccessListener(activity) { sender -> launcher.launch(IntentSenderRequest.Builder(sender).build()) }
                .addOnFailureListener(activity) { fallback() }
        } catch (e: Exception) {
            fallback()
        }
    }
}
