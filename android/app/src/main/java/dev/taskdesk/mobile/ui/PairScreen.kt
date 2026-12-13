package dev.taskdesk.mobile.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.taskdesk.mobile.tr

private enum class Cam { Asking, Granted, Denied, None }

/**
 * "Yes, I have a code" on the welcome screen (setup/WelcomeScreen.kt): any Taskdesk code works here, a server's setup
 * code or a computer's join code (the phone joins and asks for its own token, Store.join), a phone code from Settings ›
 * Places › Taskdesk network (a ⇧I code of a Tailscale server still pairs until that code goes, TAS-298). This screen asks for the camera and scans right
 * away; typing the details (or pasting the link) is the fallback below, opened by itself when the camera is denied or
 * missing. The phone's own camera app still opens such a link here too. `adding`: "Add server" (Settings › Server,
 * the list's switcher): a pairing adds the server and switches to it.
 */
@Composable
fun PairScreen(onPair: (String) -> Boolean, onBack: (() -> Unit)? = null, joining: Boolean = false, joinError: String? = null, adding: Boolean = false) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val owner = LocalLifecycleOwner.current
    var cam by remember {
        mutableStateOf(if (!hasCamera(context)) Cam.None else if (cameraAllowed(context)) Cam.Granted else Cam.Asking)
    }
    var manual by remember { mutableStateOf(false) }
    var notPairing by remember { mutableStateOf(false) }
    var link by remember { mutableStateOf("") }
    var badLink by remember { mutableStateOf(false) }

    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        cam = if (ok) Cam.Granted else Cam.Denied
        if (!ok) manual = true
    }
    LaunchedEffect(Unit) {
        when (cam) {
            Cam.Asking -> ask.launch(Manifest.permission.CAMERA)
            Cam.None -> manual = true
            else -> {}
        }
    }
    // Back from the system settings with the camera allowed: scan at once.
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_RESUME && cam == Cam.Denied && cameraAllowed(context)) cam = Cam.Granted
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (onBack != null) {
            androidx.activity.compose.BackHandler { onBack() }
            TextButton(onClick = onBack, contentPadding = PaddingValues(0.dp)) { Text(tr("Back")) }
        }
        Text(if (adding) tr("Add server") else tr("Connect to Taskdesk"), style = MaterialTheme.typography.headlineSmall, color = p.ink)
        Text(
            tr("Scan any Taskdesk code: your server's setup code, a computer code or a phone code from Settings › Places › Taskdesk network."),
            color = p.inkMuted,
        )
        if (joinError != null) Text(joinError, color = MaterialTheme.colorScheme.error)
        val frame = Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(16.dp))
        // Once a code is read and the phone joins, the camera gives way to a loading view of the same size.
        if (joining) Box(frame.background(p.inkMuted.copy(alpha = 0.08f)), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                CircularProgressIndicator(color = p.ink)
                Text(tr("Connecting to your server…"), color = p.ink, style = MaterialTheme.typography.titleMedium)
                Text(tr("This can take up to a minute."), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
            }
        } else when (cam) {
            Cam.Granted -> Box(frame) {
                QrScanner(
                    onCode = { code ->
                        if (joining) return@QrScanner
                        if (onPair(code)) {
                            notPairing = false
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        } else {
                            notPairing = true
                        }
                    },
                    modifier = Modifier.fillMaxSize(),
                )
                if (notPairing) {
                    Text(
                        tr("Not a Taskdesk connection code"),
                        color = Color.White,
                        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                        modifier = Modifier.align(Alignment.BottomCenter).padding(12.dp)
                            .background(Color.Black.copy(alpha = 0.6f), RoundedCornerShape(50)).padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
            }
            Cam.Asking -> Box(frame.background(Color.Black))
            Cam.Denied -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(tr("Taskdesk may not use the camera, so it cannot scan the code. Allow it, or paste the code below."), color = p.inkMuted)
                OutlinedButton(onClick = {
                    // Asks again while Android still lets it, else the app's page in the system settings.
                    val act = context as? android.app.Activity
                    if (act?.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) == true) {
                        ask.launch(Manifest.permission.CAMERA)
                    } else {
                        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
                    }
                }) { Text(tr("Allow the camera")) }
            }
            Cam.None -> Text(tr("This phone has no camera to scan with. Paste the code below."), color = p.inkMuted)
        }

        TextButton(onClick = { manual = !manual }, contentPadding = PaddingValues(0.dp)) {
            Text(if (manual) tr("Hide") else tr("Paste the code instead"))
        }
        if (manual) {
            OutlinedTextField(
                value = link,
                onValueChange = { link = it; badLink = false },
                label = { Text(tr("Or paste the connection link or invite link")) },
                isError = badLink,
                supportingText = {
                    if (badLink) Text(tr("Not a Taskdesk code."))
                },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedButton(onClick = {
                val text = link.ifBlank { clip.getText()?.text.orEmpty() }
                badLink = !onPair(text)
                if (!badLink) link = ""
            }) { Text(if (link.isBlank()) tr("Paste and connect") else tr("Connect with the link")) }
        }
        TextButton(onClick = { openPrivacy(context) }) { Text(tr("Privacy policy")) }
    }
}

