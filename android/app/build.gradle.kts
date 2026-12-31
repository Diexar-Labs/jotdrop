import org.gradle.api.tasks.Exec

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("androidx.baselineprofile")
}

// Only F-Droid asks for this: a smaller APK for one kind of phone, instead of ours that has them all.
val fdroidAbis = listOf("armeabi-v7a", "arm64-v8a", "x86_64")
val fdroidAbi = providers.gradleProperty("jotdrop.fdroidAbi").orNull

android {
    namespace = "com.diexar.keepcapture"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.diexar.keepcapture"
        minSdk = 26
        targetSdk = 36
        versionCode = 163
        versionName = "0.28.109"
        // F-Droid needs another version code for each of them: ours with 1, 2 or 3 behind it. A phone gets the highest one it can run.
        if (fdroidAbi != null) {
            check(fdroidAbi in fdroidAbis) { "Unknown kind of phone: $fdroidAbi" }
            ndk.abiFilters += fdroidAbi
            versionCode = versionCode!! * 10 + fdroidAbis.indexOf(fdroidAbi) + 1
        }
    }

    // Stabiele debug-keystore in de repo. AGP's default genereert per CI-runner
    // een nieuwe keystore, waardoor opeenvolgende releases verschillende
    // signatures hebben en Android weigert ze over elkaar te installeren
    // ("App not installed"). Met deze gecommite keystore krijgt elke release
    // dezelfde signature en updaten APK's gewoon netjes over elkaar heen.
    // Dit is geen geheime productiesleutel: gebruik hem nooit voor Play App Signing.
    // Sinds de sleutelrotatie is hij alleen nog voor test-builds en de v2-handtekening
    // op Android 8. Openbare GitHub-APK's tekent de release-workflow opnieuw met de
    // geheime sleutel: scripts/sign-github-apk.mjs.
    signingConfigs {
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (System.getenv("JOTDROP_PLAY_UPLOAD_KEYSTORE") != null) {
            create("playUpload") {
                storeFile = file(System.getenv("JOTDROP_PLAY_UPLOAD_KEYSTORE"))
                storeType = "pkcs12"
                storePassword = System.getenv("JOTDROP_PLAY_UPLOAD_PASSWORD")
                keyAlias = "jotdrop-play-upload"
                keyPassword = System.getenv("JOTDROP_PLAY_UPLOAD_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // R8 aan: debug-builds van Compose zijn berucht traag bij scrollen
            // (geen inlining/optimalisatie, extra runtime-checks). De release-
            // build is de échte scroll-perf-fix voor eindgebruikers.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Lokaal en op main dezelfde (gecommite debug-)keystore als de debug-build;
            // alleen een release-tag tekent opnieuw met de geheime sleutel.
            // Play-bundels gebruiken de aparte upload-key via omgevingsvariabelen;
            // Google beheert de geheime app-signing-key.
            signingConfig = signingConfigs.findByName("playUpload") ?: signingConfigs.getByName("debug")
        }
        debug {
            isDebuggable = true
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Two versions of the same app, with one package name. "play" goes to Google Play. "open" has none
    // of Google's closed parts (ML Kit, Play services): it is the APK on GitHub, and F-Droid can build it from source.
    // What differs lives in src/play and src/open, nowhere else.
    flavorDimensions += "store"
    productFlavors {
        create("play") {
            dimension = "store"
            buildConfigField("boolean", "UPDATE_CHECK", "false")
        }
        create("open") {
            dimension = "store"
            proguardFile("open-rules.pro")
            // Off unless our own build asks for it: F-Droid brings its own updates, and an app there may not look for them itself.
            buildConfigField("boolean", "UPDATE_CHECK", "${providers.gradleProperty("jotdrop.updateCheck").orNull == "true"}")
        }
    }

    // The open text reader brings 23 MB for old 32-bit Intel chips, which no phone with Android 8 has. The app still installs
    // there, because the small file next to it stays; only reading text in a photo says that it cannot.
    packaging { jniLibs { excludes += "lib/x86/libonnxruntime.so" } }

    buildFeatures {
        viewBinding = true
        compose = true
        buildConfig = true
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

// Ask JotDrop reads the same tool list and prompt as the web app: one source in cloud/shared/ai.
abstract class CopyAiAssets : DefaultTask() {
    @get:InputFiles abstract val sources: ConfigurableFileCollection
    @get:OutputDirectory abstract val outputDir: DirectoryProperty
    @TaskAction fun copy() {
        val folder = outputDir.get().asFile.resolve("ai").apply { deleteRecursively(); mkdirs() }
        sources.forEach { it.copyTo(folder.resolve(it.name), overwrite = true) }
    }
}
val aiAssets = tasks.register<CopyAiAssets>("copyAiAssets") {
    sources.from(rootProject.file("../cloud/shared/ai/tools.json"), rootProject.file("../cloud/shared/ai/prompt.json"))
}
androidComponents { onVariants { variant -> variant.sources.assets?.addGeneratedSourceDirectory(aiAssets, CopyAiAssets::outputDir) } }

val verifyReleaseSource = tasks.register<Exec>("verifyReleaseSource") {
    workingDir(rootProject.projectDir.parentFile)
    val verificationMode = if (System.getenv("JOTDROP_ANDROID_TEST_RELEASE") == "true") "base" else "release"
    commandLine("node", "scripts/verify-release-source.mjs", verificationMode)
}

// F-Droid builds a release from its tag, which is never the head of main any more. Only that build skips this check, and
// only for the open version; scripts/check-android-variants.mjs keeps the property out of our own builds.
val fdroidBuild = providers.gradleProperty("jotdrop.fdroid").orNull == "true"
val releaseTask = Regex("(assemble|bundle|package|install)(Play|Open)?Release")
tasks.matching { releaseTask.matches(it.name) }.configureEach {
    if (!(fdroidBuild && name.contains("Open"))) dependsOn(verifyReleaseSource)
}

// Debug APKs have no R8 optimization and make Compose scrolling appear broken.
// Keep compilePlayDebugKotlin and compileOpenDebugKotlin available for CI validation, but make every debug APK
// or debug install fail instead of silently becoming a test artifact.
val debugTask = Regex("(assemble|bundle|package|install)(Play|Open)?Debug")
tasks.matching { debugTask.matches(it.name) }.configureEach {
    outputs.upToDateWhen { false }
    doFirst {
        throw GradleException(
            "Debug APKs are disabled for JotDrop. Build the R8 release variant instead.",
        )
    }
}

// Baseline Profile: AOT-compiles the startup + notes-list scroll code at install
// time, so a fresh install or update scrolls smoothly before ART's overnight
// compile. The profile is checked in; regenerate it with
// ./gradlew :app:generateBaselineProfile (emulator API 33+ or rooted device).
baselineProfile {
    mergeIntoMain = true
    // Never generate during a release build or CI; use the checked-in profile.
    automaticGenerationDuringBuild = false
}

// Written as names, without quotes: that is how F-Droid's scanner (and our own check) tells the two versions apart.
val playImplementation by configurations
val openImplementation by configurations

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.activity:activity-ktx:1.9.0")
    implementation("androidx.documentfile:documentfile:1.0.1")
    implementation("androidx.preference:preference-ktx:1.2.1")
    implementation("androidx.work:work-runtime-ktx:2.9.0")
    // Installs the Baseline Profile on sideloaded (adb/GitHub APK) installs too.
    // 1.4+ is required on Android 15+: 1.3.x (what Compose pulls in) stops at API 34
    // and reports "unsupported ART version" there, so the profile was never installed.
    implementation("androidx.profileinstaller:profileinstaller:1.4.1")
    baselineProfile(project(":baselineprofile"))

    val composeBom = platform("androidx.compose:compose-bom:2024.06.00")
    implementation(composeBom)
    implementation("androidx.activity:activity-compose:1.9.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.2")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.2")
    implementation("io.coil-kt:coil-compose:2.6.0")
    // ML Kit Text Recognition v2 — standalone (geen Play Services nodig). Bundelt
    // het Latijns-schrift-model in de APK (~3-4MB), zodat de app ook werkt op
    // toestellen zonder Google Play (en op GitHub-gedistribueerde builds).
    playImplementation("com.google.mlkit:text-recognition:16.0.1")
    // The open version reads with PaddleOCR's models on ONNX Runtime. Keep it at 1.23.2: from 1.29.0 on the Android library
    // starts by itself and sends usage data to Microsoft (its docs/Privacy.md); check:android-variants stops a newer one.
    openImplementation("com.microsoft.onnxruntime:onnxruntime-android:1.23.2")
    // Paper drawer in China and India: Chinese and Devanagari readers from Play services (small;
    // fetched when a scan starts). Without Play services the Latin reader above still works.
    playImplementation("com.google.android.gms:play-services-mlkit-text-recognition-chinese:16.0.2")
    playImplementation("com.google.android.gms:play-services-mlkit-text-recognition-devanagari:16.0.2")
    // Paper drawer: Google's document scanner, delivered by Play services (camera, edges, PDF).
    playImplementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")
    // Argon2id for cloud accounts (docs/cloud-accounts-design.md); used directly, not as a JCA provider.
    implementation("org.bouncycastle:bcprov-jdk18on:1.78.1")
    // Ask JotDrop on this phone, without a key: Google's LiteRT-LM runs a Gemma model the user downloads (Apache 2.0).
    implementation("com.google.ai.edge.litertlm:litertlm-android:0.19.1")
    // Android's own Google account picker for "Continue with Google"; the browser stays the fallback.
    // 1.3.0: the newest that builds against compileSdk 34.
    playImplementation("androidx.credentials:credentials:1.3.0")
    playImplementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    playImplementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
