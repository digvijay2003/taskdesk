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
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.AddComputer
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.launch

/**
 * "Connect from my phone": a desktop app that is on no server yet shows a QR code (web/ServerWizard.tsx,
 * electron/phonejoin.cjs) with `taskdesk://add-computer?c=<claim>&k=<public key>&name=<name>`. This phone, already on the person's
 * server, scans it (Settings › Environments › Add › Add computer opens the scanner), asks first
 * (`AddComputerDialog`) and then sends the claim (`sendAddComputer`); the server sends that computer a join code of
 * this person's own, which the person confirms on the computer. Only this scanner takes the code: a link opened from
 * outside (a message, a web page) is not handled, so nobody can phish a join with one (docs/mesh.md).
 */
suspend fun sendAddComputer(api: Api, add: AddComputer) {
    val r = api.meshClaim(add.claim, add.key)
    if (!r.sent) throw java.io.IOException(tr("The computer did not get the code. Try again."))
}

/** What a sent claim says, in the Environments page. */
val ADD_COMPUTER_SENT: String get() = tr("Sent. Confirm on the computer to finish.")

/**
 * Add › Add computer: the camera at once (asking for it first), "Get a code to paste instead" below it for a desktop
 * app without a QR code, and after a sent code the line "Sent. Confirm on the computer to finish."
 */
@Composable
internal fun ScanComputerCode(b: NetworkBlocks) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    var allowed by remember { mutableStateOf(cameraAllowed(ctx)) }
    var denied by remember { mutableStateOf(false) }
    var bad by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> allowed = ok; denied = !ok }
    val camera = hasCamera(ctx)
    // Opening the scanner asks for the camera right away (once per opening).
    LaunchedEffect(b.scanning) { if (b.scanning && camera && !allowed) ask.launch(Manifest.permission.CAMERA) }
    if (!b.scanning) {
        if (b.claimSent) Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth()) {
            Text(ADD_COMPUTER_SENT, color = p.live)
            TextButton(onClick = { b.claimSent = false }) { Text(tr("Done")) }
        }
        return
    }
    Column(Modifier.fillMaxWidth()) {
        Head(tr("Scan code from the computer"))
        Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val frame = Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(16.dp))
            when {
                !camera -> Text(tr("This phone has no camera to scan with."), color = p.inkMuted)
                allowed -> Box(frame) {
                    // A new round (after Cancel) starts the camera again, so the same code can be read once more.
                    key(b.scanRound) {
                        QrScanner(
                            onCode = { code ->
                                if (b.claim != null) return@QrScanner
                                val add = Pairing.parseAddComputer(code)
                                bad = add == null
                                if (add != null) b.claim = add
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    if (bad) {
                        Text(
                            tr("Not a Dreamshift computer code"),
                            color = Color.White,
                            style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                            modifier = Modifier.align(Alignment.BottomCenter).padding(12.dp)
                                .background(Color.Black.copy(alpha = 0.6f), RoundedCornerShape(50)).padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                    }
                }
                denied -> {
                    Text(tr("Dreamshift may not use the camera, so it cannot scan the code."), color = p.inkMuted)
                    OutlinedButton(onClick = {
                        // Asks again while Android still lets it, else the app's page in the system settings (like PairScreen).
                        val act = ctx as? android.app.Activity
                        if (act?.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) == true) {
                            ask.launch(Manifest.permission.CAMERA)
                        } else {
                            ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)))
                        }
                    }) { Text(tr("Allow the camera")) }
                }
                else -> Box(frame.background(Color.Black))  // while Android asks for the camera
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { bad = false; b.pasteInstead() }, enabled = !b.busy) { Text(tr("Get a code to paste instead")) }
                TextButton(onClick = { bad = false; b.scanning = false }) { Text(tr("Cancel")) }
            }
        }
    }
    // Back from the system settings with the camera allowed: the camera starts.
    val owner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = androidx.lifecycle.LifecycleEventObserver { _, e ->
            if (e == androidx.lifecycle.Lifecycle.Event.ON_RESUME && !allowed && cameraAllowed(ctx)) { allowed = true; denied = false }
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
}

/**
 * "Add “<name>” to your Dreamshift network?" before a scanned computer code goes out. Add sends it (`send`);
 * the server's own sentence shows in the dialog when it refuses. Called on every composition; shows only with `add`.
 */
@Composable
internal fun AddComputerDialog(add: AddComputer?, send: suspend (AddComputer) -> Unit, onCancel: () -> Unit, onSent: () -> Unit) {
    if (add == null) return
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var busy by remember(add) { mutableStateOf(false) }
    var error by remember(add) { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) onCancel() },
        title = {
            Text(add.name?.let { tr("Add “{name}” to your Dreamshift network?", "name" to it) }
                ?: tr("Add this computer to your Dreamshift network?"))
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(tr("Whoever uses that computer gets full access to your Dreamshift. Add only a computer in front of you, never a code someone sent you."))
                error?.let { Text(it, color = p.danger) }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                scope.launch {
                    busy = true; error = null
                    runCatching { send(add) }
                        .onSuccess { onSent() }
                        .onFailure { error = it.message ?: tr("Error") }
                    busy = false
                }
            }) { Text(if (busy) tr("Adding…") else tr("Add"), Modifier.busy(busy)) }
        },
        dismissButton = { TextButton(onClick = onCancel, enabled = !busy) { Text(tr("Cancel")) } },
    )
}
