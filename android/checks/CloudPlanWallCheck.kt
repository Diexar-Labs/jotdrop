package com.diexar.keepcapture

// The wall on Android (Hand-off/ontwerp-free-een-apparaat.md, deel 5), the same words as cloud/web/app.js and src/planWall.ts.
// Played by CloudSyncHoldCheck.kt (Gradle task checkSyncHold).
internal fun checkPlanWall() {
    fun same(got: String, wanted: String) = check(got == wanted) { "$got\nshould be\n$wanted" }

    same(CloudPlanWall.title(1), "Your plan syncs 1 device")
    same(CloudPlanWall.title(2), "Your plan syncs 2 devices")
    same(CloudPlanWall.title(null), "Choose a device to sign out")

    same(CloudPlanWall.inUse(1, "Chrome on Windows", "web", "5 Nov 2026"), "JotDrop Cloud is in use on Chrome on Windows (web app), last used 5 Nov 2026.")
    same(CloudPlanWall.inUse(1, "Old one", null, "5 Nov 2026"), "JotDrop Cloud is in use on Old one, last used 5 Nov 2026.")
    // The title follows the plan and the text the devices: after a trial a plan of one device can have three signed in.
    same(CloudPlanWall.inUse(3, "Chrome on Windows", "web", "5 Nov 2026"), "3 devices are signed in.")

    same(CloudPlanWall.choice(1, "Redmi", "android", "5 Nov 2026"), "Use JotDrop Cloud on this phone instead")
    same(CloudPlanWall.choice(2, "Redmi", "android", "5 Nov 2026"), "Sign out Redmi (Android app)\nLast used 5 Nov 2026")
    same(CloudPlanWall.choice(2, "Something", "unknown", "5 Nov 2026"), "Sign out Something\nLast used 5 Nov 2026")

    for (app in listOf("android", "obsidian", "joplin")) same(CloudPlanWall.question("Redmi", app), "Redmi will be signed out of JotDrop Cloud. The notes on it stay there.")
    for (app in listOf("web", "clipper", "mcp", null)) same(CloudPlanWall.question("Redmi", app), "Redmi will be signed out of JotDrop Cloud. Your notes stay in the cloud.")
    println("Plan wall checks passed")
}
