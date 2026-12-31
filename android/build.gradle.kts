// A newer R8 than AGP 8.5.2 brings (8.5.x): LiteRT-LM (Ask JotDrop on this phone) is built with Java 21's switch on
// types (java.lang.runtime.SwitchBootstraps), which R8 8.5 cannot rewrite for Android and stops on. Take this out
// when AGP itself brings R8 8.13 or newer.
buildscript {
    repositories { google() }
    dependencies { classpath("com.android.tools:r8:8.13.25") }
}

plugins {
    id("com.android.application") version "8.5.2" apply false
    id("com.android.test") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "2.4.0" apply false
    // Kotlin 2: the Compose compiler comes with Kotlin itself (was composeOptions.kotlinCompilerExtensionVersion).
    id("org.jetbrains.kotlin.plugin.compose") version "2.4.0" apply false
    // Baseline Profile generator (see baselineprofile/build.gradle.kts). Only
    // :app:generateBaselineProfile runs it; normal release builds just read the
    // checked-in profile under app/src/main/generated/baselineProfiles.
    id("androidx.baselineprofile") version "1.3.4" apply false
}

// The check tasks below compile a few sources with the Kotlin compiler itself. Kotlin 2's Gradle plugin no longer
// carries that compiler on the build classpath, so it gets its own configuration, same version as the app.
val kotlinCompiler: Configuration by configurations.creating
dependencies { kotlinCompiler("org.jetbrains.kotlin:kotlin-compiler-embeddable:2.4.0") }

val cloudCryptoClasses = layout.buildDirectory.dir("cloud-crypto-check")
val cloudCryptoSources = files("app/src/main/kotlin/com/diexar/keepcapture/CloudCrypto.kt", "../cloud/android/CloudCryptoCheck.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudSyncEngine.kt", "../cloud/android/CloudSyncEngineCheck.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudNoteMerge.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudDiagnostics.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudUpload.kt")
val cloudCryptoCompile = tasks.register<JavaExec>("cloudCryptoCompile") {
    inputs.files(cloudCryptoSources)
    outputs.dir(cloudCryptoClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", cloudCryptoClasses.get().asFile.absolutePath)
        args(cloudCryptoSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkCloudCrypto") {
    dependsOn(cloudCryptoCompile)
    classpath(cloudCryptoClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.CloudCryptoCheckKt")
    doFirst {
        args(requireNotNull(System.getenv("JOTDROP_CRYPTO_INPUT")), requireNotNull(System.getenv("JOTDROP_CRYPTO_OUTPUT")))
    }
}

tasks.register<JavaExec>("checkCloudSync") {
    dependsOn(cloudCryptoCompile)
    classpath(cloudCryptoClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.CloudSyncEngineCheckKt")
    // The sync scale check moves 300 MB through this heap; holding them all at once would fail.
    maxHeapSize = "160m"
}

// Mail to JotDrop: Android must derive the same key pair and open the same sealed mail as every other platform.
val cloudMailClasses = layout.buildDirectory.dir("cloud-mail-check")
val cloudMailSources = files("app/src/main/kotlin/com/diexar/keepcapture/CloudCrypto.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudMail.kt", "../cloud/android/CloudMailCheck.kt")
val cloudMailCompile = tasks.register<JavaExec>("cloudMailCompile") {
    inputs.files(cloudMailSources)
    outputs.dir(cloudMailClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", cloudMailClasses.get().asFile.absolutePath)
        args(cloudMailSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkCloudMail") {
    dependsOn(cloudMailCompile)
    classpath(cloudMailClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.CloudMailCheckKt")
    doFirst {
        args(requireNotNull(System.getenv("JOTDROP_MAIL_INPUT")))
    }
}

val listEditorClasses = layout.buildDirectory.dir("list-editor-check")
val listEditorSources = files("app/src/main/kotlin/com/diexar/keepcapture/ListEditing.kt", "app/src/main/kotlin/com/diexar/keepcapture/FormatCore.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/ListLayout.kt", "app/src/main/kotlin/com/diexar/keepcapture/BodyPieces.kt", "app/src/main/kotlin/com/diexar/keepcapture/EditHistory.kt", "checks/ListEditorCheck.kt", "checks/EditHistoryCheck.kt")
val listEditorCompile = tasks.register<JavaExec>("listEditorCompile") {
    inputs.files(listEditorSources)
    outputs.dir(listEditorClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", listEditorClasses.get().asFile.absolutePath)
        args(listEditorSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkListEditor") {
    dependsOn(listEditorCompile)
    classpath(listEditorClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.ListEditorCheckKt")
}

// Undo and Redo in the editor (design checklists-77-v2, part 4): the stack itself, without a screen.
tasks.register<JavaExec>("checkEditHistory") {
    dependsOn(listEditorCompile)
    classpath(listEditorClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.EditHistoryCheckKt")
}

// TikTok link previews: the video's own data is read from the page, not from oEmbed or the generic title.
val tikTokPageClasses = layout.buildDirectory.dir("tiktok-page-check")
val tikTokPageSources = files("app/src/main/kotlin/com/diexar/keepcapture/JsonText.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/TikTokPage.kt", "checks/TikTokPageCheck.kt")
val tikTokPageCompile = tasks.register<JavaExec>("tikTokPageCompile") {
    inputs.files(tikTokPageSources)
    outputs.dir(tikTokPageClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", tikTokPageClasses.get().asFile.absolutePath)
        args(tikTokPageSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkTikTokPage") {
    dependsOn(tikTokPageCompile)
    classpath(tikTokPageClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.TikTokPageCheckKt")
}

val versionDiffClasses = layout.buildDirectory.dir("version-diff-check")
val versionDiffSources = files("app/src/main/kotlin/com/diexar/keepcapture/CloudVersionDiff.kt", "checks/VersionDiffCheck.kt")
val versionDiffCompile = tasks.register<JavaExec>("versionDiffCompile") {
    inputs.files(versionDiffSources)
    outputs.dir(versionDiffClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", versionDiffClasses.get().asFile.absolutePath)
        args(versionDiffSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkVersionDiff") {
    dependsOn(versionDiffCompile)
    classpath(versionDiffClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.VersionDiffCheckKt")
}

// The open version's text reader: finding lines, letters and reading order, without its models.
val openReaderClasses = layout.buildDirectory.dir("open-reader-check")
val openReaderSources = files("app/src/open/kotlin/com/diexar/keepcapture/PaddleLines.kt", "checks/PaddleLinesCheck.kt")
val openReaderCompile = tasks.register<JavaExec>("openReaderCompile") {
    inputs.files(openReaderSources)
    outputs.dir(openReaderClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("openDebugCompileClasspath").asPath,
            "-d", openReaderClasses.get().asFile.absolutePath)
        args(openReaderSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkOpenReader") {
    dependsOn(openReaderCompile)
    classpath(openReaderClasses)
    classpath(provider { project(":app").configurations.getByName("openDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.PaddleLinesCheckKt")
}

// Sync on hold above the plan's devices: when this phone stops trying, when the board says so, and what a full account shows.
val syncHoldClasses = layout.buildDirectory.dir("sync-hold-check")
val syncHoldSources = files("app/src/main/kotlin/com/diexar/keepcapture/CloudSyncHold.kt", "checks/CloudSyncHoldCheck.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudPlanWall.kt", "checks/CloudPlanWallCheck.kt")
val syncHoldCompile = tasks.register<JavaExec>("syncHoldCompile") {
    inputs.files(syncHoldSources)
    outputs.dir(syncHoldClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", syncHoldClasses.get().asFile.absolutePath)
        args(syncHoldSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkSyncHold") {
    dependsOn(syncHoldCompile)
    classpath(syncHoldClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.CloudSyncHoldCheckKt")
}

// Starting the cloud over: when a signed-in phone shows the notice, and when it asks before notes go up to another cloud.
val startOverClasses = layout.buildDirectory.dir("start-over-check")
val startOverSources = files("app/src/main/kotlin/com/diexar/keepcapture/CloudStartOver.kt", "checks/CloudStartOverCheck.kt")
val startOverCompile = tasks.register<JavaExec>("startOverCompile") {
    inputs.files(startOverSources)
    outputs.dir(startOverClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", startOverClasses.get().asFile.absolutePath)
        args(startOverSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkStartOver") {
    dependsOn(startOverCompile)
    classpath(startOverClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.CloudStartOverCheckKt")
}

// A drawing is a PNG with its lines inside; the same format as the web app and the plugins.
val drawingFormatClasses = layout.buildDirectory.dir("drawing-format-check")
val drawingFormatSources = files("app/src/main/kotlin/com/diexar/keepcapture/DrawingFormat.kt", "checks/DrawingFormatCheck.kt")
val drawingFormatCompile = tasks.register<JavaExec>("drawingFormatCompile") {
    inputs.files(drawingFormatSources)
    outputs.dir(drawingFormatClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", drawingFormatClasses.get().asFile.absolutePath)
        args(drawingFormatSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkDrawingFormat") {
    dependsOn(drawingFormatCompile)
    classpath(drawingFormatClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.DrawingFormatCheckKt")
    args(file("checks/fixtures/drawing-v1.png").absolutePath)
}

val paperDrawerClasses = layout.buildDirectory.dir("paper-drawer-check")
val paperDrawerSources = files("app/src/main/kotlin/com/diexar/keepcapture/PaperDrawer.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/Metadata.kt", "app/src/main/kotlin/com/diexar/keepcapture/InlineTags.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/ExpiryWords.kt", "checks/PaperDrawerR.kt", "checks/PaperDrawerColor.kt", "checks/PaperDrawerCheck.kt")
val paperDrawerCompile = tasks.register<JavaExec>("paperDrawerCompile") {
    inputs.files(paperDrawerSources)
    outputs.dir(paperDrawerClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", paperDrawerClasses.get().asFile.absolutePath)
        args(paperDrawerSources.files.map { it.absolutePath })
    }
}

// Paper drawer: the same expiry and warning rules as cloud/shared/paper.mjs.
tasks.register<JavaExec>("checkPaperDrawer") {
    dependsOn(paperDrawerCompile)
    classpath(paperDrawerClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.PaperDrawerCheckKt")
    args(file("../cloud/shared/fixtures/expiry-cases.tsv").absolutePath)
}

val archiveInLabelClasses = layout.buildDirectory.dir("archive-in-label-check")
val archiveInLabelSources = files("app/src/main/kotlin/com/diexar/keepcapture/ArchiveInLabel.kt", "app/src/main/kotlin/com/diexar/keepcapture/NotePreviews.kt", "app/src/main/kotlin/com/diexar/keepcapture/PaperDrawer.kt", "app/src/main/kotlin/com/diexar/keepcapture/ExpiryWords.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/Metadata.kt", "app/src/main/kotlin/com/diexar/keepcapture/InlineTags.kt",
    "checks/PaperDrawerR.kt", "checks/PaperDrawerColor.kt", "checks/ArchiveInLabelCheck.kt")
val archiveInLabelCompile = tasks.register<JavaExec>("archiveInLabelCompile") {
    inputs.files(archiveInLabelSources)
    outputs.dir(archiveInLabelClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", archiveInLabelClasses.get().asFile.absolutePath)
        args(archiveInLabelSources.files.map { it.absolutePath })
    }
}

// A label also shows its archived notes: which ones, and what archiving a mixed selection does.
tasks.register<JavaExec>("checkArchiveInLabel") {
    dependsOn(archiveInLabelCompile)
    classpath(archiveInLabelClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.ArchiveInLabelCheckKt")
}

val inlineTagsClasses = layout.buildDirectory.dir("inline-tags-check")
val inlineTagsSources = files("app/src/main/kotlin/com/diexar/keepcapture/InlineTags.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CardText.kt", "checks/InlineTagsCheck.kt")
val inlineTagsCompile = tasks.register<JavaExec>("inlineTagsCompile") {
    inputs.files(inlineTagsSources)
    outputs.dir(inlineTagsClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", inlineTagsClasses.get().asFile.absolutePath)
        args(inlineTagsSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkInlineTags") {
    dependsOn(inlineTagsCompile)
    classpath(inlineTagsClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.InlineTagsCheckKt")
}

// Live list links: the same rules for what a guest may change and the same sealing as cloud/shared/list-links.mjs.
val listLinkClasses = layout.buildDirectory.dir("list-link-check")
val listLinkSources = files("app/src/main/kotlin/com/diexar/keepcapture/CloudCrypto.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudListRules.kt", "checks/ListLinkCheck.kt")
val listLinkCompile = tasks.register<JavaExec>("listLinkCompile") {
    inputs.files(listLinkSources)
    outputs.dir(listLinkClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", listLinkClasses.get().asFile.absolutePath)
        args(listLinkSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkListLinks") {
    dependsOn(listLinkCompile)
    classpath(listLinkClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.ListLinkCheckKt")
    doFirst {
        args(requireNotNull(System.getenv("JOTDROP_LIST_LINK_INPUT")), requireNotNull(System.getenv("JOTDROP_LIST_LINK_OUTPUT")))
    }
}

// Tables and formatting: the same rules as cloud/shared/format.mjs (scripts/check-format-android.mjs).
val formatClasses = layout.buildDirectory.dir("format-check")
val formatSources = files("app/src/main/kotlin/com/diexar/keepcapture/FormatCore.kt", "checks/FormatCheck.kt")
val formatCompile = tasks.register<JavaExec>("formatCompile") {
    inputs.files(formatSources)
    outputs.dir(formatClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", formatClasses.get().asFile.absolutePath)
        args(formatSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkFormat") {
    dependsOn(formatCompile)
    classpath(formatClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.FormatCheckKt")
    doFirst {
        args(requireNotNull(System.getenv("JOTDROP_FORMAT_INPUT")), requireNotNull(System.getenv("JOTDROP_FORMAT_OUTPUT")))
    }
}

// Ask JotDrop: the same requests, answers, tool rules and note edits as cloud/shared/ai and cloud/web/ai-web.mjs.
val aiClasses = layout.buildDirectory.dir("ai-check")
val aiNames = listOf("AiJson", "AiRedact", "AiTools", "AiContext", "AiProviders", "AiAssistant", "AiNoteEdits", "AiAsk", "AiMarkdown", "CloudVersionDiff", "AiParts", "AiReceipt", "PaperDrawer", "ExpiryWords", "DrawingFormat", "Similar", "Digest", "CloudCrypto", "AiKeySync")
val aiSources = files(aiNames.map { "app/src/main/kotlin/com/diexar/keepcapture/$it.kt" } + "checks/AiCheck.kt")
val aiCompile = tasks.register<JavaExec>("aiCompile") {
    inputs.files(aiSources)
    outputs.dir(aiClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", aiClasses.get().asFile.absolutePath)
        args(aiSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkAi") {
    dependsOn(aiCompile)
    classpath(aiClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.AiCheckKt")
    doFirst {
        args(listOf("JOTDROP_AI_VECTORS", "JOTDROP_AI_TOOLS", "JOTDROP_AI_PROMPT", "JOTDROP_AI_EDITS", "JOTDROP_AI_VECTORS_V2", "JOTDROP_AI_KEY_VECTORS", "JOTDROP_AI_KEY_CROSS", "JOTDROP_AI_KEY_OUT").map { requireNotNull(System.getenv(it)) { "Run through npm run check:ai-android" } })
    }
}

// Ask JotDrop on this phone (phase 9): the model download and the engine with a fake model, without a phone.
val aiLocalClasses = layout.buildDirectory.dir("ai-local-check")
val aiLocalSources = files((aiNames + "AiLocal").map { "app/src/main/kotlin/com/diexar/keepcapture/$it.kt" } + "checks/AiLocalCheck.kt")
val aiLocalCompile = tasks.register<JavaExec>("aiLocalCompile") {
    inputs.files(aiLocalSources)
    outputs.dir(aiLocalClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", aiLocalClasses.get().asFile.absolutePath)
        args(aiLocalSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkAiLocal") {
    dependsOn(aiLocalCompile)
    classpath(aiLocalClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.AiLocalCheckKt")
}

// Labels that stay: the same rules, cases and sealing as cloud/shared/labels.mjs (scripts/check-labels-android.mjs).
// CloudLabels.kt reads and writes JSON with AiJson, which needs the Ask JotDrop sources to compile.
val labelsClasses = layout.buildDirectory.dir("labels-check")
val labelsSources = files((aiNames + "CloudLabels").map { "app/src/main/kotlin/com/diexar/keepcapture/$it.kt" } + "checks/LabelsCheck.kt")
val labelsCompile = tasks.register<JavaExec>("labelsCompile") {
    inputs.files(labelsSources)
    outputs.dir(labelsClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", labelsClasses.get().asFile.absolutePath)
        args(labelsSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkLabels") {
    dependsOn(labelsCompile)
    classpath(labelsClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.LabelsCheckKt")
}

val cloudAccountClasses = layout.buildDirectory.dir("cloud-account-check")
val cloudAccountSources = files("app/src/main/kotlin/com/diexar/keepcapture/CloudCrypto.kt",
    "app/src/main/kotlin/com/diexar/keepcapture/CloudAccountCrypto.kt", "app/src/main/kotlin/com/diexar/keepcapture/CloudWords.kt",
    "../cloud/android/CloudAccountCryptoCheck.kt")
val cloudAccountCompile = tasks.register<JavaExec>("cloudAccountCompile") {
    inputs.files(cloudAccountSources)
    outputs.dir(cloudAccountClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", cloudAccountClasses.get().asFile.absolutePath)
        args(cloudAccountSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkCloudAccount") {
    dependsOn(cloudAccountCompile)
    classpath(cloudAccountClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.CloudAccountCryptoCheckKt")
    doFirst {
        args(requireNotNull(System.getenv("JOTDROP_ACCOUNT_INPUT")), requireNotNull(System.getenv("JOTDROP_ACCOUNT_OUTPUT")))
    }
}

// Google Keep: the same notes from a Takeout as src/keepImport.ts (scripts/check-keep-import-android.mjs).
val keepClasses = layout.buildDirectory.dir("keep-check")
val keepSources = files((aiNames + listOf("InlineTags", "KeepImport", "Metadata")).map { "app/src/main/kotlin/com/diexar/keepcapture/$it.kt" } +
    listOf("checks/KeepImportCheck.kt", "checks/PaperDrawerR.kt", "checks/PaperDrawerColor.kt"))
val keepCompile = tasks.register<JavaExec>("keepCompile") {
    inputs.files(keepSources)
    outputs.dir(keepClasses)
    classpath(kotlinCompiler)
    mainClass.set("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")
    doFirst {
        args("-Xdisable-default-scripting-plugin", "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath",
            project(":app").configurations.getByName("playDebugCompileClasspath").asPath,
            "-d", keepClasses.get().asFile.absolutePath)
        args(keepSources.files.map { it.absolutePath })
    }
}

tasks.register<JavaExec>("checkKeepImport") {
    dependsOn(keepCompile)
    classpath(keepClasses)
    classpath(provider { project(":app").configurations.getByName("playDebugCompileClasspath") })
    mainClass.set("com.diexar.keepcapture.KeepImportCheckKt")
    doFirst {
        args(requireNotNull(System.getenv("JOTDROP_KEEP_INPUT")), requireNotNull(System.getenv("JOTDROP_KEEP_OUTPUT")))
    }
}
