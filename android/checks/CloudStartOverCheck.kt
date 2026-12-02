package com.diexar.keepcapture

// Starting the cloud over, as a signed-in phone sees it: the same decisions as the Obsidian plugin (cloud/plugin.test.mjs).
fun main() {
    val asked = "2026-12-02T08:00:00.000Z"
    val ready = "2026-12-09T08:00:00.000Z"

    // What /status and /account say; anything the server does not send reads as "nothing waits".
    check(CloudStartOver.waiting(asked, ready) == CloudWaitingRestart(asked, ready))
    check(CloudStartOver.waiting(null, ready) == null)
    check(CloudStartOver.waiting(asked, null) == null)
    check(CloudStartOver.waiting("", "") == null)
    check(CloudStartOver.waiting(asked, "next week") == null)
    check(CloudStartOver.waiting("yesterday", ready) == null)

    // The notice: shown while a request waits, away after "It was me" for that request, back for a new request.
    val request = CloudStartOver.waiting(asked, ready)
    check(CloudStartOver.shown(request, null))
    check(!CloudStartOver.shown(request, asked))
    check(CloudStartOver.shown(request, "2026-11-20T08:00:00.000Z"))
    check(!CloudStartOver.shown(null, null))
    check(!CloudStartOver.shown(null, asked))

    // Before notes go up: only when these folders hold files of another cloud than the one signed in to now.
    val old = "00000000-0000-4000-8000-000000000001"
    val new = "00000000-0000-4000-8000-000000000002"
    val folders = "content://vault\nJotDrop\nattachments"
    check(CloudStartOver.otherCloud(old, folders, new, folders, 2))
    check(CloudStartOver.otherCloud(old, folders, new, folders, 1))
    // The same cloud, as after disconnecting and signing in again.
    check(!CloudStartOver.otherCloud(old, folders, old, folders, 2))
    // A phone that never synced, or whose record is empty.
    check(!CloudStartOver.otherCloud(null, null, new, folders, 2))
    check(!CloudStartOver.otherCloud("", folders, new, folders, 2))
    // Nothing to send.
    check(!CloudStartOver.otherCloud(old, folders, new, folders, 0))
    // Other folders on this phone never synced with that cloud.
    check(!CloudStartOver.otherCloud(old, folders, new, "content://other\nJotDrop\nattachments", 2))
    check(!CloudStartOver.otherCloud(old, null, new, folders, 2))

    println("Start over: the notice and the question before notes go up match the plugin.")
}
