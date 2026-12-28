package dev.taskdesk.mobile.ui

import android.content.Context
import android.content.Intent
import android.net.Uri

/** The privacy policy (Google Play wants it reachable inside the app). */
const val PRIVACY_URL = "https://dreamshift.dev/privacy.html"

fun openPrivacy(context: Context) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(PRIVACY_URL))) }
}
