plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/** A Gradle property or "" (Firebase values: optional, docs/android.md). */
fun prop(name: String): String = (findProperty(name) as String?)?.trim().orEmpty()

/**
 * Protected accounts (docs/android.md, "Protected"): Google's sign-in comes back to the reversed client id of the
 * iOS-type OAuth client the server names (TASKDESK_VAULT_GOOGLE_ANDROID_CLIENT_ID, on Dreamshift Cloud the Cloud's); the build takes it from the property
 * taskdesk.vault.googleClientId (never from the repository: Google's API terms allow no client in open source
 * projects); without it Google is left out of the build;
 * Microsoft's to msauth.<applicationId>.
 */
val googleClientId = prop("taskdesk.vault.googleClientId")
val googleRedirectScheme = if (googleClientId.isEmpty()) "" else "com.googleusercontent.apps." + googleClientId.removeSuffix(".apps.googleusercontent.com")

/** The upload key (Google Play) from the environment; without it the release build stays unsigned (forks, CI). */
fun env(name: String): String = System.getenv(name)?.trim().orEmpty()
val uploadKeystore = env("TASKDESK_UPLOAD_KEYSTORE")

android {
    namespace = "dev.taskdesk.mobile"
    compileSdk = 36

    defaultConfig {
        // Forks: your own id here (and in your Firebase project).
        applicationId = prop("taskdesk.applicationId").ifEmpty { "dev.dreamshift.mobile" }
        minSdk = 28
        targetSdk = 36  // Google Play: new apps and updates need 36 since 31.08.2026
        versionCode = prop("taskdesk.versionCode").ifEmpty { "1" }.toInt()
        versionName = prop("taskdesk.versionName").ifEmpty { "0.1.0" }
        buildConfigField("String", "FCM_APP_ID", "\"${prop("taskdesk.fcm.appId")}\"")
        buildConfigField("String", "FCM_API_KEY", "\"${prop("taskdesk.fcm.apiKey")}\"")
        buildConfigField("String", "FCM_PROJECT_ID", "\"${prop("taskdesk.fcm.projectId")}\"")
        buildConfigField("String", "FCM_SENDER_ID", "\"${prop("taskdesk.fcm.senderId")}\"")
        buildConfigField("String", "GOOGLE_REDIRECT_SCHEME", "\"$googleRedirectScheme\"")
        // Without a Google client the filter takes a scheme nobody sends.
        manifestPlaceholders["googleRedirectScheme"] = googleRedirectScheme.ifEmpty { "dev.taskdesk.none" }
    }

    signingConfigs {
        if (uploadKeystore.isNotEmpty()) {
            create("release") {
                storeFile = file(uploadKeystore)
                storePassword = env("TASKDESK_UPLOAD_KEYSTORE_PASSWORD")
                keyAlias = env("TASKDESK_UPLOAD_KEY_ALIAS").ifEmpty { "upload" }
                keyPassword = env("TASKDESK_UPLOAD_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            if (uploadKeystore.isNotEmpty()) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    // The shared list rule's cases (web/view.cases.json) for ViewRuleTest.
    sourceSets["test"].resources.srcDir("../../web")
    // The chat's item and feed cases (shared/items, shared/feed: toolargs, noteitem, toolgroup, turnfold, …).
    sourceSets["test"].resources.srcDir("../../shared/items")
    sourceSets["test"].resources.srcDir("../../shared/feed")
    sourceSets["test"].resources.srcDir("../../shared/contracts")
    // When a token refresh is tried again (shared/oauth/tokenretry.cases.json) for ConnMintTest.
    sourceSets["test"].resources.srcDir("../../shared/oauth")
    // The UI languages (shared/i18n/languages.json) for I18n.kt's tests; the app has them as an asset (demoAssets below).
    sourceSets["test"].resources.srcDir("../../shared/i18n")
    // Shared chat canary scenario catalog (scripts/chat-canary.scenarios.json) for ChatScenarioUiTest.
    sourceSets["test"].resources.srcDir("../../scripts")
    // The 1Password SDK for website logins (scripts/onepassword-sdk-android.sh fetches and checks it; not in git).
    sourceSets["main"].assets.srcDir("build/onepassword")
    testOptions.unitTests.isReturnDefaultValues = true
    testOptions.unitTests.isIncludeAndroidResources = true
    testOptions.unitTests.all {
        // Robolectric fetches its android-all jars itself at test time (not through Gradle), from repo1.maven.org by
        // default, which answers busy CI runners 429: most tests of a run failed. Google's mirror of Maven Central has
        // the same files (Robolectric checks each jar against its .sha512).
        it.systemProperty("robolectric.dependency.repo.url", "https://maven-central.storage-download.googleapis.com/maven2")
        it.systemProperty("robolectric.dependency.repo.id", "google-maven-central")
    }
}

/**
 * The demo tasks, the preview's element picker (web/phone-pick.js, pickInPage of web/picker.ts) and the UI language list (shared/i18n/languages.json, I18n.kt), copied
 * into generated assets (the rest of web/ and shared/ stays out of the APK). Unit tests read them from the test
 * resources (web/ and shared/i18n above).
 */
abstract class DemoAssets : DefaultTask() {
    @get:InputFile abstract val picker: RegularFileProperty
    @get:InputFile abstract val source: RegularFileProperty
    @get:InputFile abstract val languages: RegularFileProperty
    @get:OutputDirectory abstract val outputDir: DirectoryProperty
    @TaskAction fun copy() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        out.mkdirs()
        source.get().asFile.copyTo(out.resolve("demo.json"), overwrite = true)
        picker.get().asFile.copyTo(out.resolve("phone-pick.js"), overwrite = true)
        languages.get().asFile.copyTo(out.resolve("languages.json"), overwrite = true)
    }
}
val demoAssets = tasks.register<DemoAssets>("demoAssets") {
    source.set(layout.projectDirectory.file("../../web/demo.json"))
    picker.set(layout.projectDirectory.file("../../web/phone-pick.js"))
    languages.set(layout.projectDirectory.file("../../shared/i18n/languages.json"))
}
androidComponents {
    onVariants { variant -> variant.sources.assets?.addGeneratedSourceDirectory(demoAssets, DemoAssets::outputDir) }
}

/**
 * The Dreamshift network's node (MeshNode.kt): mesh/mobile built with gomobile by scripts/mesh-android.sh (not in git).
 */
val meshAar = file("build/mesh/taskdesk-net.aar")
if (!meshAar.exists()) throw GradleException("Missing ${meshAar.path}: run ../scripts/mesh-android.sh first (needs Go and the Android NDK).")

dependencies {
    implementation(files(meshAar))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime)
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.androidx.lifecycle.process)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.firebase.messaging)
    implementation(libs.auth.api.phone)
    implementation(libs.androidx.fragment)
    implementation(libs.camerax.camera2)
    implementation(libs.camerax.lifecycle)
    implementation(libs.camerax.view)
    implementation(libs.zxing.core)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.window)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
}
