package dev.taskdesk.mobile.ui

import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.MeshDevice
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.MeshPage
import dev.taskdesk.mobile.api.Place
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Settings › Places (the iPhone's DevicesView, the web's Settings › Places): the places where tasks run (an admin adds
 * an SSH place, removes one and picks the default, as on the web), and the person's devices on the server's own
 * Taskdesk network (server/mesh.ts, docs/mesh.md): a one-time code to add one, removing one. A computer's code is text
 * to paste into the desktop app, a phone's is a QR code the other phone's app scans. Only the person makes a code.
 */
@Composable
fun DevicesScreen(api: Api, me: Me? = null, onBack: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    val ctx = LocalContext.current
    var mesh by remember { mutableStateOf<MeshPage?>(null) }
    var places by remember { mutableStateOf<List<Place>?>(null) }
    var join by remember { mutableStateOf<Join?>(null) }
    var removing by remember { mutableStateOf<MeshDevice?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var addingPlace by remember { mutableStateOf(false) }
    var placeName by remember { mutableStateOf("") }
    var placeSsh by remember { mutableStateOf("") }
    var removingPlace by remember { mutableStateOf<Place?>(null) }
    var checking by remember { mutableStateOf(false) }
    val admin = me?.multiplayer != true || me.admin == true

    suspend fun loadMesh() { runCatching { api.mesh() }.onSuccess { mesh = it; error = null }.onFailure { error = it.message } }
    LaunchedEffect(Unit) {
        launch { loadMesh() }
        launch { runCatching { api.places() }.onSuccess { places = it } }
    }
    suspend fun loadPlaces(fresh: Boolean = false) { runCatching { api.places(fresh) }.onSuccess { places = it } }
    fun placeAction(block: suspend () -> Unit) = scope.launch {
        runCatching { block() }.onSuccess { error = null }.onFailure { error = it.message }
        loadPlaces()
    }
    // A new device shows up here once it joined.
    LaunchedEffect(join) { while (join != null) { delay(4000); loadMesh() } }
    // The code (or an error) shows at the top of the page, while its buttons sit below Places: scroll up to it, or
    // the tap looks like it did nothing.
    val list = rememberLazyListState()
    LaunchedEffect(join, error) { if (join != null || error != null) list.animateScrollToItem(0) }

    fun add(kind: String) = scope.launch {
        busy = true
        runCatching { api.meshJoin(kind) }
            .onSuccess { join = Join(kind, it.code, runCatching { Instant.parse(it.expires) }.getOrNull()); copied = false; error = null }
            .onFailure { error = it.message }
        busy = false
    }

    Page(tr("Places"), onBack, list) {
        error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
        join?.let { j ->
            item { Head(if (j.kind == "phone") tr("Scan it with the other phone's Taskdesk app") else tr("Paste it into the desktop app on the computer")) }
            item {
                Panel {
                    if (j.kind == "phone") {
                        val qr = remember(j.code) { qrBitmap(j.code) }
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            Image(qr.asImageBitmap(), tr("Invite link for the Taskdesk network"), Modifier.size(240.dp), filterQuality = FilterQuality.None)
                        }
                    } else {
                        Text(j.code, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, maxLines = 4)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { clipboard.setText(AnnotatedString(j.code)); copied = true }, modifier = Modifier.weight(1f)) { Text(if (copied) tr("Copied") else tr("Copy the code")) }
                            OutlinedButton(onClick = {
                                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, j.code)
                                ctx.startActivity(Intent.createChooser(send, tr("Send it to the computer")))
                            }) { Text(tr("Send")) }
                        }
                    }
                    TextButton(onClick = { join = null; copied = false }) { Text(tr("Done")) }
                }
            }
            item {
                val until = j.expires?.let { DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault()).format(it) }
                Foot((if (until != null) tr("Valid once, until {time}. Keep it private: whoever uses it acts as you.", "time" to until) else tr("Valid once. Keep it private: whoever uses it acts as you.")) + if (j.kind == "phone") "" else " " + tr("On the computer: the desktop app's start page, or its menu File › Server › Add Server…"))
            }
        }

        item { Head(tr("Places")) }
        val list = places
        if (list == null) item { CircularProgressIndicator(Modifier.padding(16.dp).size(20.dp), strokeWidth = 2.dp) }
        else {
            list.forEach { pl ->
                item(key = "p-" + pl.id) {
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(pl.name + if (pl.default) " · " + tr("New tasks") else "", color = p.ink)
                                val sub = listOfNotNull(pl.subtitle.takeIf { it.isNotEmpty() } ?: if (pl.isAuto) tr("Taskdesk picks per task") else null, pl.ssh?.let { "ssh $it" }).joinToString(" · ")
                                if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.labelSmall, color = if (pl.status?.ok == false) p.danger else p.inkFaint)
                            }
                            pl.tasks?.takeIf { it > 0 }?.let { n -> Text(if (n == 1) tr("1 task") else tr("{n} tasks", "n" to n), style = MaterialTheme.typography.labelSmall, color = p.inkFaint) }
                        }
                        if (admin && (!pl.default && pl.mac != true || pl.ssh != null && (pl.tasks ?: 0) == 0)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (!pl.default && pl.mac != true) TextButton(onClick = { placeAction { api.defaultPlace(pl.id) } }) { Text(tr("Default for new tasks")) }
                            if (pl.ssh != null && (pl.tasks ?: 0) == 0) TextButton(onClick = { removingPlace = pl }) { Text(tr("Remove"), color = p.danger) }
                        }
                    }
                }
            }
            item {
                Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (admin) Button(onClick = { placeName = ""; placeSsh = ""; addingPlace = true }, modifier = Modifier.weight(1f)) { Text(tr("Add a machine over SSH")) }
                    OutlinedButton(onClick = { scope.launch { checking = true; loadPlaces(fresh = true); checking = false } }, enabled = !checking) { Text(if (checking) tr("Checking…") else tr("Check again")) }
                }
            }
        }
        item { Foot(if (admin) tr("Where agents run. Make a place the default for new tasks, or remove a machine no task runs on.") else tr("Where agents run. An admin of the server adds machines and picks the default.")) }

        item { Head(tr("Taskdesk network · my devices")) }
        val m = mesh
        when {
            m == null -> item { CircularProgressIndicator(Modifier.padding(16.dp).size(20.dp), strokeWidth = 2.dp) }
            !m.on -> item { Foot(tr("The Taskdesk network is off on this server. Devices reach it through Tailscale.")) }
            else -> {
                if (m.devices.isEmpty()) item { Foot(tr("No device yet. Add your computer or a phone.")) }
                m.devices.forEach { d ->
                    item(key = "d-" + d.id) {
                        Panel {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(d.name, color = p.ink)
                                    d.ip?.let { Text(it, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelSmall, color = p.inkFaint) }
                                }
                                Text(stateOf(d), style = MaterialTheme.typography.labelSmall, color = if (d.online) p.live else p.inkFaint)
                                TextButton(onClick = { removing = d }) { Text(tr("Remove"), color = p.danger) }
                            }
                        }
                    }
                }
                item {
                    Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { add("desktop") }, enabled = !busy, modifier = Modifier.weight(1f)) { Text(tr("Add a computer")) }
                        OutlinedButton(onClick = { add("phone") }, enabled = !busy, modifier = Modifier.weight(1f)) { Text(tr("Add a phone")) }
                    }
                }
                item { Foot(tr("Your devices on this server's own network. Each one reaches only this server, never another person's devices.")) }
            }
        }

    }

    removingPlace?.let { pl ->
        AlertDialog(
            onDismissRequest = { removingPlace = null },
            title = { Text(tr("Remove {name}?", "name" to pl.name)) },
            text = { Text(tr("New tasks no longer run there. Add it again any time.")) },
            confirmButton = { TextButton(onClick = { removingPlace = null; placeAction { api.removePlace(pl.id) } }) { Text(tr("Remove"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { removingPlace = null }) { Text(tr("Cancel")) } },
        )
    }
    if (addingPlace) AlertDialog(
        onDismissRequest = { if (!busy) addingPlace = false },
        title = { Text(tr("Add a place")) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(placeName, { placeName = it }, label = { Text(tr("Name")) }, placeholder = { Text(tr("Build server")) }, singleLine = true)
                OutlinedTextField(placeSsh, { placeSsh = it }, label = { Text(tr("SSH host")) }, placeholder = { Text(tr("my-server or user@host")) }, singleLine = true)
                Text(tr("A machine the server reaches with SSH (key login, an alias from its ~/.ssh/config or user@host), with an AI CLI installed and signed in. Taskdesk checks it right away."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && placeName.isNotBlank() && placeSsh.isNotBlank(), onClick = {
                scope.launch {
                    busy = true
                    runCatching { api.addPlace(placeName.trim(), placeSsh.trim()) }
                        .onSuccess { pl -> addingPlace = false; error = if (pl.status?.ok == false) "${pl.name}: ${pl.status.error ?: tr("not reachable")}" else null }
                        .onFailure { error = it.message }
                    busy = false
                    loadPlaces()
                }
            }) { Text(if (busy) tr("Checking…") else tr("Add and check")) }
        },
        dismissButton = { TextButton(onClick = { addingPlace = false }, enabled = !busy) { Text(tr("Cancel")) } },
    )
    removing?.let { d ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(tr("Remove {name}?", "name" to d.name)) },
            text = { Text(tr("It can no longer reach this server until you add it again.")) },
            confirmButton = {
                TextButton(onClick = {
                    removing = null
                    scope.launch { runCatching { api.meshRemove(d.id) }.onSuccess { loadMesh() }.onFailure { error = it.message } }
                }) { Text(tr("Remove"), color = p.danger) }
            },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("Cancel")) } },
        )
    }
}

private data class Join(val kind: String, val code: String, val expires: Instant?)

private fun stateOf(d: MeshDevice): String {
    if (d.online) return tr("Online")
    val at = d.lastSeen?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return tr("Offline")
    val ago = Duration.between(at, Instant.now())
    return when {
        ago.toMinutes() < 60 -> tr("Seen {n} min ago", "n" to ago.toMinutes().coerceAtLeast(1))
        ago.toHours() < 24 -> tr("Seen {n} h ago", "n" to ago.toHours())
        else -> tr("Seen {n} d ago", "n" to ago.toDays())
    }
}

internal fun qrBitmap(text: String): Bitmap {
    val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 2))
    val scale = 8
    val bmp = Bitmap.createBitmap(m.width * scale, m.height * scale, Bitmap.Config.ARGB_8888)
    for (y in 0 until m.height) for (x in 0 until m.width) {
        val c = if (m.get(x, y)) android.graphics.Color.BLACK else android.graphics.Color.WHITE
        for (dy in 0 until scale) for (dx in 0 until scale) bmp.setPixel(x * scale + dx, y * scale + dy, c)
    }
    return bmp
}
