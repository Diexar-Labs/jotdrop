package com.diexar.keepcapture

/** The apps /devices names, in the words of the cloud screens (English, like the rest of them). */
internal val APP_NAMES = mapOf("android" to "Android app", "web" to "web app", "obsidian" to "Obsidian", "joplin" to "Joplin", "clipper" to "Web Clipper", "mcp" to "AI agent")

/**
 * The wall (Hand-off/ontwerp-free-een-apparaat.md, deel 5): what a full account shows when this phone signs in. The same
 * words as the web app and Obsidian, without a price or a way to pay: JotDrop Plus is what the version's own [PlusLine] says.
 * Plain Kotlin, no Android and no org.json: android/checks/CloudPlanWallCheck.kt plays every case.
 */
object CloudPlanWall {
    /** The title follows the plan; an older server does not say how many devices that is. */
    fun title(limit: Int?): String = limit?.let { "Your plan syncs ${CloudSyncHold.count(it)}" } ?: "Choose a device to sign out"

    fun label(name: String, app: String?): String = APP_NAMES[app]?.let { "$name ($it)" } ?: name

    /** The devices, not the plan: after a trial a plan of one device can have three signed in. [name], [app] and [lastUsed] are those of the only one. */
    fun inUse(devices: Int, name: String, app: String?, lastUsed: String): String =
        if (devices == 1) "JotDrop Cloud is in use on ${label(name, app)}, last used $lastUsed." else "$devices devices are signed in."

    /** There is a subscription already, and its last payment did not come in. */
    const val UNPAID = "We have not received the last payment for your JotDrop Plus subscription. Once it is paid, you can sign in here as well."

    fun choice(devices: Int, name: String, app: String?, lastUsed: String): String =
        if (devices == 1) "Use JotDrop Cloud on this phone instead" else "Sign out ${label(name, app)}\nLast used $lastUsed"

    /** Asked before a device is signed out. Android, Obsidian and Joplin keep the notes as files of their own; a browser, the clipper or an AI agent only shows the cloud's. */
    fun question(name: String, app: String?): String =
        "$name will be signed out of JotDrop Cloud. ${if (app in setOf("android", "obsidian", "joplin")) "The notes on it stay there." else "Your notes stay in the cloud."}"
}
