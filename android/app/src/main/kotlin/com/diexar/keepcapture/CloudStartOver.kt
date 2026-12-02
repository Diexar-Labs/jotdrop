package com.diexar.keepcapture

import java.time.Instant

/**
 * Someone chose "Forgot password?" and to start the cloud over, with a code from the mail, and that waits 7 days because
 * the cloud is in use or has an authenticator: asked when, and from when it can be finished.
 */
data class CloudWaitingRestart(val requestedAt: String, val readyAt: String)

/**
 * The question before the notes on this phone go up to a cloud they did not sync with before. [restartedAt]: the day
 * that cloud was started over, when the server names one.
 */
data class CloudOtherCloud(val restartedAt: String?)

/**
 * Starting the cloud over, as a signed-in phone sees it: the notice while a request waits, and the question before the
 * notes here go up to another cloud than the one they belong to. The same rules as the Obsidian plugin (src/cloud.ts).
 * Plain Kotlin, no Android and no org.json: android/checks/CloudStartOverCheck.kt plays every case.
 */
object CloudStartOver {
    /** Only what the server sends: two real dates, or nothing waits. */
    fun waiting(requestedAt: String?, readyAt: String?): CloudWaitingRestart? =
        if (requestedAt != null && readyAt != null && time(requestedAt) != null && time(readyAt) != null) CloudWaitingRestart(requestedAt, readyAt) else null

    /** The notice stays until the request is cancelled, finished or over, or put away on this phone with "It was me" ([seen]). */
    fun shown(asked: CloudWaitingRestart?, seen: String?): Boolean = asked != null && asked.requestedAt != seen

    /**
     * The local folders ([binding]) hold [files] of another cloud ([knownVault], kept through Disconnect) than the one
     * this phone is signed in to now: a cloud that was started over, or another account. Then nothing goes up before the
     * person says so. Not for the same cloud, a phone that never synced, other folders, or nothing to send.
     */
    fun otherCloud(knownVault: String?, knownBinding: String?, vaultId: String, binding: String, files: Int): Boolean =
        !knownVault.isNullOrEmpty() && files > 0 && knownBinding == binding && knownVault != vaultId

    fun time(value: String?): Instant? = value?.let { runCatching { Instant.parse(it) }.getOrNull() }
}
