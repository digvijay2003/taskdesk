package dev.taskdesk.mobile.setup

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.ui.LocalPalette
import kotlinx.serialization.json.JsonObject

/**
 * Create my server on the phone (docs/phone-setup.md): draws the models of PhoneSetup (createflow.cjs `view()` and
 * setupclaim.cjs `viewOf`) and sends the person's actions back. The same screens as the iPhone app: the provider list,
 * its API token, the plan with its price and Create, then the install live, and at its end the join.
 * `watchOnly`: opened from the welcome screen's "Your server is being set up" (straight to the install).
 * `onConnect(code, done)`: pairs with the new server's join code (Store.pair); `done(true)` once paired.
 */
@Composable
fun CreateServerScreen(watchOnly: Boolean, onBack: () -> Unit, onConnect: (String, (Boolean) -> Unit) -> Unit, joinError: String? = null) {
    val model by PhoneSetup.model.collectAsState()
    val watch by PhoneSetup.watch.collectAsState()
    val end by PhoneSetup.end.collectAsState()
    val ask by PhoneSetup.join.collectAsState()
    val pageError by PhoneSetup.error.collectAsState()
    val leave by PhoneSetup.leave.collectAsState()
    val leaveAt = remember { leave }
    LaunchedEffect(leave) { if (leave != leaveAt) onBack() }
    LaunchedEffect(Unit) { if (!watchOnly) PhoneSetup.open() else if (watch == null) PhoneSetup.open() }

    val m = model
    val step = m?.str("step").orEmpty()
    val showWatch = watchOnly || step == "done"
    fun back() {
        when {
            end != null || showWatch -> onBack()
            m == null || step == "provider" -> { PhoneSetup.act("cancel"); onBack() }
            m.bool("creating") -> {}
            else -> PhoneSetup.act("back")
        }
    }
    BackHandler { back() }
    val p = LocalPalette.current
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (m?.bool("creating") != true) TextButton(onClick = ::back, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) { Text(tr("Back")) }
        pageError?.let { Text(tr(it), color = p.danger) }
        joinError?.let { Text(it, color = p.danger) }
        val e = end
        when {
            e != null -> EndView(e) { PhoneSetup.forget(joined = e.str("why") == "joined"); onBack() }
            showWatch -> WatchView(watch)
            m == null -> Busy(tr("One moment…"))
            step == "provider" -> ProviderStep(m)
            step == "token" -> TokenStep(m)
            step == "plan" -> PlanStep(m)
            step == "failed" -> {
                Text(tr("Create my server"), style = MaterialTheme.typography.headlineSmall, color = p.ink)
                ErrorText(m)
            }
            else -> { // creating
                Text(tr("Create my server"), style = MaterialTheme.typography.headlineSmall, color = p.ink)
                Busy(if (m.str("busy").isEmpty()) tr("Starting") else engineText(m, "busy"))
                ErrorText(m)
            }
        }
    }
    ask?.let { a ->
        var connecting by remember(a) { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { if (!connecting) PhoneSetup.dismissJoin() },
            title = { Text(tr("Connect to your new server?")) },
            text = { Text(tr("Taskdesk at {control} ({ip}). Connect only to your own server.", "control" to a.control, "ip" to a.ip)) },
            confirmButton = {
                Button(enabled = !connecting, onClick = {
                    connecting = true
                    onConnect(a.code) { ok -> connecting = false; if (ok) PhoneSetup.forget(joined = true) else PhoneSetup.dismissJoin() }
                }) { Text(if (connecting) tr("Connecting…") else tr("Connect")) }
            },
            dismissButton = { TextButton(enabled = !connecting, onClick = { PhoneSetup.dismissJoin() }) { Text(tr("Not now")) } },
        )
    }
}

@Composable
private fun ProviderStep(m: JsonObject) {
    val p = LocalPalette.current
    val providers = m.objs("providers")
    val chosen = m.str("provider")
    Text(tr("Create my server"), style = MaterialTheme.typography.headlineSmall, color = p.ink)
    Pending(m)
    for ((kind, title) in listOf("create" to tr("Taskdesk creates it for you"), "setup" to tr("With steps"))) {
        val rows = providers.filter { it.str("kind") == kind }
        if (rows.isEmpty()) continue
        Text(title, style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
        Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            rows.forEach { r ->
                Row1(r.str("id") == chosen, r.str("name"), tr(r.str("note"))) { PhoneSetup.act("provider", mapOf("id" to r.str("id"))) }
            }
        }
    }
    ErrorText(m)
    Button(onClick = { PhoneSetup.act("next") }, modifier = Modifier.fillMaxWidth()) { Text(tr("Continue")) }
}

@Composable
private fun TokenStep(m: JsonObject) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var token by remember { mutableStateOf("") }
    val name = m.str("providerName")
    val busy = m.str("busy")
    Text(name, style = MaterialTheme.typography.headlineSmall, color = p.ink)
    InfoBox(tr("Taskdesk needs an API token of {provider} once. It stays in this app's memory until the server exists and is never saved.", "provider" to name))
    m.str("tokenUrl").takeIf { it.isNotEmpty() }?.let { url -> OutlinedButton(onClick = { openUrl(ctx, url) }) { Text(tr("Open the token page")) } }
    m.str("tokenHelp").takeIf { it.isNotEmpty() }?.let { Text(tr(it), color = p.inkMuted, style = MaterialTheme.typography.bodySmall) }
    m.str("tokenMasked").takeIf { it.isNotEmpty() && busy.isNotEmpty() }?.let { Text(it, color = p.inkFaint, style = MaterialTheme.typography.bodySmall) }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = token, onValueChange = { token = it }, singleLine = true, modifier = Modifier.weight(1f),
            label = { Text(tr("API token")) },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
            enabled = busy.isEmpty(),
        )
        OutlinedButton(onClick = { token = clip.getText()?.text?.trim().orEmpty() }, enabled = busy.isEmpty()) { Text(tr("Paste token")) }
    }
    if (busy.isNotEmpty()) Busy(engineText(m, "busy"))
    ErrorText(m)
    Button(
        onClick = { PhoneSetup.token(token); token = "" },
        enabled = busy.isEmpty() && token.isNotBlank(),
        modifier = Modifier.fillMaxWidth(),
    ) { Text(tr("Continue")) }
}

@Composable
private fun PlanStep(m: JsonObject) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val name = m.str("providerName")
    Text(name, style = MaterialTheme.typography.headlineSmall, color = p.ink)
    Pending(m)
    if (m.str("kind") == "setup") {
        val vps = m.objs("vps")
        if (vps.isEmpty()) Text(tr("No VPS waits for its setup at {provider}.", "provider" to name), color = p.inkMuted)
        else Text(tr("Pick the VPS to set up"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
        Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            vps.forEach { v -> Row1(v.str("id") == m.str("vpsId"), v.str("hostname").ifEmpty { v.str("ip") }, listOf(v.str("plan"), engineText(v, "spec"), v.str("ip")).filter { it.isNotEmpty() }.joinToString(" · ")) { PhoneSetup.act("vps", mapOf("id" to v.str("id"))) } }
        }
        TextButton(onClick = { PhoneSetup.act("reload") }) { Text(tr("Load again")) }
        m.str("buyUrl").takeIf { it.isNotEmpty() }?.let { url -> TextButton(onClick = { openUrl(ctx, url) }) { Text(tr("Buy a VPS at {provider}", "provider" to name)) } }
    } else {
        val regions = m.objs("regions")
        if (regions.isNotEmpty()) {
            Text(tr("Region"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
            Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                regions.forEach { r -> Row1(r.str("id") == m.str("region"), tr(r.str("label")), null) { PhoneSetup.act("region", mapOf("id" to r.str("id"))) } }
            }
        }
        val tiers = m.objs("tiers")
        if (tiers.isNotEmpty()) {
            Text(tr("Size"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
            Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                tiers.forEach { t ->
                    val sub = listOf(tr(t.str("note")), if (t.bool("available")) t.str("price") else tr("Not sold in this region")).filter { it.isNotEmpty() }.joinToString(" · ")
                    Row1(t.str("id") == m.str("tier"), tr(t.str("label")), sub, enabled = t.bool("available")) { PhoneSetup.act("tier", mapOf("id" to t.str("id"))) }
                }
            }
        }
    }
    ErrorText(m)
    val busy = m.str("busy")
    if (busy.isNotEmpty()) Busy(engineText(m, "busy"))
    val price = m.str("price")
    Button(
        onClick = { PhoneSetup.act("create") },
        enabled = busy.isEmpty() && !m.bool("creating") && (m.str("kind") == "setup" && m.str("vpsId").isNotEmpty() || m.str("size").isNotEmpty()),
        modifier = Modifier.fillMaxWidth(),
    ) { Text(if (m.str("kind") == "setup") tr("Set up this server") else if (price.isNotEmpty()) tr("Create server · {price}", "price" to price) else tr("Create server")) }
    Text(tr("{provider} bills you directly. One server per tap.", "provider" to name), color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
}

/** An unfinished create (the pending record): what it means, its console and Forget it (asked twice). */
@Composable
private fun Pending(m: JsonObject) {
    val pd = m.obj("pending") ?: return
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val name = pd.str("providerName")
    WarnBox {
        Text(tr("A server creation at {provider} did not finish.", "provider" to name), color = p.ink)
        pd.obj("server")?.let { s -> s.str("name").ifEmpty { s.str("id") } }?.takeIf { it.isNotEmpty() }?.let { Text(tr("Server: {name}", "name" to it), color = p.ink) }
        Text(
            if (pd.str("blocked").isNotEmpty() || !pd.bool("same")) tr("Check its console, then forget it here.")
            else tr("Create finds its server instead of making a second one."),
            color = p.ink,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            pd.str("consoleUrl").takeIf { it.isNotEmpty() }?.let { url -> TextButton(onClick = { openUrl(ctx, url) }) { Text(tr("Open the console")) } }
            if (m.bool("confirmForget")) {
                TextButton(onClick = { PhoneSetup.act("forget", mapOf("sure" to "1")) }) { Text(tr("Forget it for good"), color = p.danger) }
                TextButton(onClick = { PhoneSetup.act("unforget") }) { Text(tr("Keep it")) }
            } else TextButton(onClick = { PhoneSetup.act("forget") }) { Text(tr("Forget it")) }
        }
        if (m.bool("confirmForget")) Text(tr("Only when no server was made, or you deleted it: Taskdesk then no longer looks for it."), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
    }
}

/** The install, live (setupclaim.cjs `viewOf`). */
@Composable
private fun WatchView(v: JsonObject?) {
    val p = LocalPalette.current
    val clip = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    if (v == null) {
        Text(tr("Waiting for your server"), style = MaterialTheme.typography.headlineSmall, color = p.ink)
        Busy(tr("Starting"))
        Text(tr("This takes about 10 minutes. You can close the app: it goes on when you open it again."), color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
        return
    }
    LinearProgressIndicator(progress = { PhoneSetupRules.progress(v) }, modifier = Modifier.fillMaxWidth())
    Text(tr(v.str("title")), style = MaterialTheme.typography.headlineSmall, color = p.ink)
    v.str("body").takeIf { it.isNotEmpty() }?.let { Text(tr(it), color = p.inkMuted) }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        v.objs("steps").forEach { s ->
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                    when (s.str("status")) {
                        "done" -> Text("✓", color = p.live, fontWeight = FontWeight.Bold) // i18n-ignore: a tick
                        "running" -> CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                        "failed" -> Text("✕", color = p.danger, fontWeight = FontWeight.Bold) // i18n-ignore: a cross
                        else -> Box(Modifier.size(6.dp).background(p.inkFaint, RoundedCornerShape(50)))
                    }
                }
                Column(Modifier.weight(1f)) {
                    Text(tr(s.str("label")), color = if (s.str("status") == "pending") p.inkFaint else p.ink)
                    s.str("text").takeIf { it.isNotEmpty() }?.let { Text(it, color = p.inkMuted, style = MaterialTheme.typography.bodySmall) }
                }
            }
        }
    }
    v.obj("fix")?.let { f ->
        WarnBox {
            Text(tr("Open these ports in {name}'s firewall: {ports}", "name" to f.str("name"), "ports" to f.str("ports")), color = p.ink, fontWeight = FontWeight.Medium)
            Text(tr(f.str("text")), color = p.ink, style = MaterialTheme.typography.bodySmall)
        }
    }
    v.str("error").takeIf { it.isNotEmpty() }?.let { Text(tr(it), color = p.danger) }
    if (v.obj("join") != null) Button(onClick = { PhoneSetup.askJoin(v) }, modifier = Modifier.fillMaxWidth()) { Text(tr("Connect")) }
    if (PhoneSetupRules.offersCopy(v)) {
        OutlinedButton(onClick = { clip.setText(AnnotatedString(PhoneSetupRules.agentCopy(v))); copied = true }) {
            Text(if (copied) tr("Copied") else tr("Copy for my agent"))
        }
    }
    Text(tr("This takes about 10 minutes. You can close the app: it goes on when you open it again."), color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun EndView(e: JsonObject, onDone: () -> Unit) {
    val p = LocalPalette.current
    val v = e.obj("view")
    Text(tr(v?.str("title").orEmpty().ifEmpty { "The setup ended" }), style = MaterialTheme.typography.headlineSmall, color = p.ink)
    v?.str("body")?.takeIf { it.isNotEmpty() }?.let { Text(tr(it), color = p.inkMuted) }
    Button(onClick = onDone) { Text(tr("Back")) }
}

@Composable
private fun Row1(on: Boolean, title: String, sub: String?, enabled: Boolean = true, onPick: () -> Unit) {
    val p = LocalPalette.current
    Surface(
        shape = RoundedCornerShape(12.dp), color = p.surface,
        border = BorderStroke(if (on) 2.dp else 1.dp, if (on) p.ink else p.line),
        modifier = Modifier.fillMaxWidth().selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = onPick),
    ) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            RadioButton(selected = on, onClick = null, enabled = enabled)
            Column(Modifier.padding(start = 8.dp)) {
                Text(title, color = if (enabled) p.ink else p.inkFaint, fontWeight = FontWeight.Medium)
                if (!sub.isNullOrEmpty()) Text(sub, color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
private fun Busy(text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
        Text(text, color = LocalPalette.current.inkMuted)
    }
}

@Composable
private fun ErrorText(m: JsonObject) {
    if (m.str("error").isNotEmpty()) Text(engineText(m, "error"), color = LocalPalette.current.danger)
}

@Composable
internal fun InfoBox(text: String) {
    val p = LocalPalette.current
    Surface(shape = RoundedCornerShape(12.dp), color = p.bubble, modifier = Modifier.fillMaxWidth()) {
        Text(text, color = p.ink, modifier = Modifier.padding(14.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun WarnBox(content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Surface(shape = RoundedCornerShape(12.dp), color = p.warn.copy(alpha = 0.12f), border = BorderStroke(1.dp, p.warn.copy(alpha = 0.5f)), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { content() }
    }
}

/** A provider's page (token, console, buy) in the phone's browser. */
internal fun openUrl(ctx: Context, url: String) {
    if (!PhoneSetupRules.httpsOnly(url)) return
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

/** An engine text in the app's language: its key with {marks} and values (PhoneSetupRules.engineKey) through `tr`. */
private fun engineText(m: JsonObject, field: String): String {
    val (key, vars) = PhoneSetupRules.engineKey(m, field)
    return if (key.isEmpty()) "" else tr(key, *vars)
}
