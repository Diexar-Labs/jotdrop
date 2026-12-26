package com.diexar.keepcapture

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential

/** Android's own Google account picker, from Play services. */
internal object GooglePicker {
    const val AVAILABLE = true

    /** Asks which account and hands over its token. False when there is no picker here and the browser has to do it; closing the picker is an answer too. */
    suspend fun pick(context: Context, clientId: String, nonce: String, onToken: suspend (String) -> Unit): Boolean {
        val option = GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build()
        val credential = try { CredentialManager.create(context).getCredential(context, GetCredentialRequest(listOf(option))).credential }
            catch (_: GetCredentialCancellationException) { return true }
            catch (_: GetCredentialException) { null }
        if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) return false
        onToken(GoogleIdTokenCredential.createFrom(credential.data).idToken)
        return true
    }
}
