package dev.taskdesk.mobile.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.ConnectorRules
import dev.taskdesk.mobile.ConnectorRules.Action
import dev.taskdesk.mobile.Store
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.LoginCatalogItem
import dev.taskdesk.mobile.api.LoginConnector
import dev.taskdesk.mobile.api.LoginSecret
import dev.taskdesk.mobile.api.LoginsPage
import dev.taskdesk.mobile.api.connectPrompt
import dev.taskdesk.mobile.api.loginAgain
import dev.taskdesk.mobile.api.logins
import dev.taskdesk.mobile.api.replaceSecret
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.launch

/**
 * Settings › Access › Connectors (multiplayer; server/logins.ts, the iPhone's LoginsView.swift): everything your agents
 * use on the server, grouped by how it signs in, so whatever broke can be fixed from the phone. "Sign in again" opens
 * the provider's page in an in-app browser tab (a Custom Tab); the server finishes the sign-in and sends the browser to
 * taskdesk://logins, which brings the app back (MainActivity, `Store.loginReturn`). "Replace key" sends a new value
 * straight into the key store on the server. Values never show here. Protected connectors live on their own page.
 */
@Composable
fun ConnectorsScreen(
    api: Api,
    loginReturn: Store.LoginReturn?,
    offline: Boolean,
    onBroken: (Int) -> Unit,
    onOpenTask: (String) -> Unit = {},
    onBack: () -> Unit,
) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var page by remember { mutableStateOf<LoginsPage?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var replacing by remember { mutableStateOf<Pair<LoginSecret, Boolean>?>(null) }
    val ago = { iso: String -> runCatching { ago(java.time.Instant.parse(iso).toEpochMilli()) }.getOrDefault("").replaceFirstChar { it.lowercase() } }

    suspend fun load() {
        runCatching { api.logins() }
            .onSuccess { page = it; error = null; onBroken(it.broken.size) }
            .onFailure { error = it.message }
    }
    LaunchedEffect(Unit) { load() }
    // Back from a sign-in page: how it went, and the new state.
    LaunchedEffect(loginReturn) {
        val r = loginReturn ?: return@LaunchedEffect
        note = Note(r.ok, ConnectorRules.returnNote(r.name, r.ok, r.error))
        load()
    }

    fun signIn(name: String) = scope.launch {
        busy = name
        runCatching { api.loginAgain(name) }
            .onSuccess { start -> if (start.url.isBlank()) note = Note(false, tr("{name}: no sign-in address", "name" to name)) else openInAppTab(ctx, start.url) }
            .onFailure { note = Note(false, "$name: ${it.message}") }
        busy = null
    }

    // Connect a service: the same task as the web's Connect; it opens at once.
    fun connect(e: LoginCatalogItem) = scope.launch {
        busy = "connect:" + e.id
        runCatching { api.newTask(api.connectPrompt(e.id), "~", null) }
            .onSuccess { onOpenTask(it.id) }
            .onFailure { note = Note(false, "${e.title}: ${it.message}") }
        busy = null
    }

    fun run(a: Action) = when (a) {
        is Action.SignIn -> { signIn(a.name); Unit }
        is Action.Key -> replacing = a.secret to a.add
    }

    Page(tr("Connectors"), onBack) {
        note?.let { n -> item { NoteRow(n) } }
        error?.let { e -> item { Text(e, color = p.danger, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(16.dp)) } }
        val pg = page
        when {
            pg == null -> if (error == null) item { CircularProgressIndicator(Modifier.padding(16.dp).size(20.dp), strokeWidth = 2.dp) }
            !pg.available -> item { Foot(tr("Connectors are per person on a shared server. This Taskdesk uses the computer's own sign-ins.")) }
            else -> {
                // Status: what needs you, each with the one button that fixes it.
                item { Head(if (pg.broken.isEmpty()) tr("Status") else tr("Needs you")) }
                item {
                    Panel {
                        if (pg.broken.isEmpty()) Text(tr("Everything works"), color = p.live)
                        pg.broken.forEachIndexed { i, b ->
                            if (i > 0) HorizontalDivider(color = p.line)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(b.name, color = p.ink, fontWeight = FontWeight.SemiBold)
                                    Text(b.reason, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                                }
                                val fix = ConnectorRules.fix(b, pg)
                                if (busy == b.name || busy == b.id) Spinner()
                                else if (fix != null) TextButton(onClick = { run(fix) }, enabled = !offline) { Text(fix.label, fontWeight = FontWeight.SemiBold) }
                            }
                        }
                    }
                }
                item { Foot(tr("Connectors give your agents access to services: mail, payments, code, files. Each signs in one of the ways below.")) }
                if (pg.catalog.isNotEmpty()) {
                    item { Head(tr("Connect a service")) }
                    item {
                        Panel {
                            pg.catalog.forEachIndexed { i, e ->
                                if (i > 0) HorizontalDivider(color = p.line)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text(e.title, color = p.ink, fontWeight = FontWeight.SemiBold)
                                        Text(tr(e.about), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                                    }
                                    when {
                                        e.connected != null -> Text(tr("Connected"), color = p.live, style = MaterialTheme.typography.bodySmall)
                                        busy == "connect:" + e.id -> Spinner()
                                        else -> TextButton(onClick = { connect(e) }, enabled = !offline && busy == null) { Text(tr("Connect"), fontWeight = FontWeight.SemiBold) }
                                    }
                                }
                            }
                        }
                    }
                    item { Foot(tr("A Taskdesk task connects it with you and opens right away. Every other service: Settings › Connectors on the web or in the desktop app.")) }
                }
                ConnectorRules.groups.forEach { g ->
                    val rows = pg.connectors.filter { it.group == g.id }
                    if (rows.isNotEmpty()) {
                        item(key = "h-" + g.id) { Head(g.title) }
                        item(key = "g-" + g.id) {
                            Panel {
                                rows.forEachIndexed { i, c ->
                                    if (i > 0) HorizontalDivider(color = p.line)
                                    ConnectorRow(c, pg, busy == c.name, offline, ago, ::run)
                                }
                            }
                        }
                        item(key = "f-" + g.id) { Foot(g.about) }
                    }
                }
                val other = ConnectorRules.otherKeys(pg)
                if (other.isNotEmpty()) {
                    item { Head(tr("Other keys")) }
                    item {
                        Panel {
                            other.forEachIndexed { i, s ->
                                if (i > 0) HorizontalDivider(color = p.line)
                                SecretRow(s, pg, busy == s.id, offline, ago) { replacing = s to false }
                            }
                        }
                    }
                    item { Foot(tr("Keys your agents use in scripts and deploys, not through a connector. Only names show; a new value goes straight into your key store on the server.")) }
                }
            }
        }
    }

    replacing?.let { (s, add) ->
        var value by remember(s.id) { mutableStateOf("") }
        val close = { replacing = null }
        AlertDialog(
            onDismissRequest = close,
            title = { Text(if (add) tr("Add key") else tr("Replace key")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(s.label, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                    OutlinedTextField(
                        value, { value = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text(tr("New value")) },
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                    )
                    Text(tr("Paste the new key from the service. It is stored on the server and checked; it never shows again. Agents use it from their next step."),
                        style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            },
            confirmButton = {
                TextButton(enabled = value.isNotEmpty(), onClick = {
                    val v = value
                    close()
                    busy = s.id
                    scope.launch {
                        runCatching { api.replaceSecret(s.service, s.name, v) }
                            .onSuccess { (r, pg) -> page = pg; onBroken(pg.broken.size); note = Note(r?.ok != false, ConnectorRules.replacedNote(s, r?.ok, r?.detail)) }
                            .onFailure { note = Note(false, "${s.label}: ${it.message}") }
                        busy = null
                    }
                }) { Text(tr("Save")) }
            },
            dismissButton = { TextButton(onClick = close) { Text(tr("Cancel")) } },
        )
    }
}

@Composable
private fun ConnectorRow(c: LoginConnector, page: LoginsPage, busy: Boolean, offline: Boolean, ago: (String) -> String, run: (Action) -> Unit) {
    val p = LocalPalette.current
    val bad = ConnectorRules.isBad(c, page)
    val actions = ConnectorRules.rowActions(c, page)
    Row(verticalAlignment = Alignment.CenterVertically) {
        StatusDot(if (bad) DotTone.bad else DotTone.ok)
        Column(Modifier.weight(1f)) {
            Text(c.name, color = p.ink, fontWeight = FontWeight.Medium)
            Text(ConnectorRules.sub(c, page, ago), style = MaterialTheme.typography.bodySmall, color = if (bad) p.danger else p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (busy) Spinner()
        else {
            actions.primary?.let { a ->
                TextButton(onClick = { run(a) }, enabled = !offline) { Text(a.label, fontWeight = FontWeight.SemiBold, color = if (bad) p.ink else p.inkMuted) }
            }
            if (actions.menu.isNotEmpty()) {
                var open by remember { mutableStateOf(false) }
                Box {
                    IconButton(onClick = { open = true }, enabled = !offline) { Icon(Icons.Filled.MoreVert, tr("More for {name}", "name" to c.name), tint = p.inkMuted) }
                    DropdownMenu(open, { open = false }) {
                        actions.menu.forEach { a -> DropdownMenuItem(text = { Text(a.label) }, onClick = { open = false; run(a) }) }
                    }
                }
            }
        }
    }
}

@Composable
private fun SecretRow(s: LoginSecret, page: LoginsPage, busy: Boolean, offline: Boolean, ago: (String) -> String, onReplace: () -> Unit) {
    val p = LocalPalette.current
    val bad = page.broken.any { it.id == "secret:${s.id}" }
    val gateway = ConnectorRules.isGateway(s)
    Row(verticalAlignment = Alignment.CenterVertically) {
        StatusDot(if (bad) DotTone.bad else if (s.check?.ok == true) DotTone.ok else DotTone.muted)
        Column(Modifier.weight(1f)) {
            Text(s.label, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = p.ink)
            Text(if (gateway) tr("Taskdesk's own key to your connectors") else ConnectorRules.sub(s, ago),
                style = MaterialTheme.typography.bodySmall, color = if (bad) p.danger else p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (busy) Spinner()
        else if (!gateway) TextButton(onClick = onReplace, enabled = !offline) { Text(tr("Replace key"), fontWeight = FontWeight.SemiBold, color = p.inkMuted) }
    }
}

@Composable
private fun StatusDot(tone: DotTone) {
    Dot(tone)
    Spacer(Modifier.width(10.dp))
}

@Composable
private fun Spinner() = CircularProgressIndicator(Modifier.padding(horizontal = 12.dp).size(18.dp), strokeWidth = 2.dp)

/**
 * A page in an in-app browser tab (a Custom Tab, through the browser's own protocol, no extra library): the sign-in
 * keeps the browser's cookies and passkeys, and its end (taskdesk://logins) brings the app back, which closes the tab.
 * A browser without Custom Tabs opens it as a normal page.
 */
internal fun openInAppTab(ctx: Context, url: String) {
    val i = Intent(Intent.ACTION_VIEW, Uri.parse(url))
    i.putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
    runCatching { ctx.startActivity(i) }
}
