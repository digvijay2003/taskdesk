package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.text.style.TextOverflow
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.ServerEntry
import dev.taskdesk.mobile.Servers
import dev.taskdesk.mobile.ServerInfo
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.ServerUpdate
import dev.taskdesk.mobile.api.TrackReport
import dev.taskdesk.mobile.api.VersionInfo
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/** What the Server row and page know of the server: its mode (server or a computer), version and updates. */
data class ServerState(val version: VersionInfo? = null, val update: ServerUpdate? = null, val track: TrackReport? = null) {
    /** A server (shared or not); a single computer's Taskdesk says `mac`. */
    val isServer: Boolean get() = version?.mode == "server" || update != null
    val behind: VersionInfo.Behind? get() = update?.version?.behind ?: version?.behind
}

/** One load for the Settings row and the page: the version (both modes), and on a server its updates. */
suspend fun loadServer(api: Api, build: Long = 0, version: String? = null): ServerState {
    val v = runCatching { api.version() }.getOrNull()
    val u = if (v?.mode == "mac") null else runCatching { api.serverUpdate() }.getOrNull()
    val t = if (build > 0) runCatching { api.track(build, version) }.getOrNull() else null
    return ServerState(v, u, t)
}

/** This app's version as every app shows it, "0.3.3 (build 195)": versionName (package.json's) and versionCode. */
fun appVersionLabel(context: android.content.Context): String? = runCatching {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    ServerInfo.appVersion(info.versionName, appBuild(context).takeIf { it > 0 }?.toString())
}.getOrNull()

/** This app's versionName (package.json's version). */
fun appVersionName(context: android.content.Context): String? = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull()

/** This app's versionCode, the build the server compares with its channels (server/track.ts). */
fun appBuild(context: android.content.Context): Long = runCatching {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong() // i18n-ignore: annotation
}.getOrDefault(0L)

/** The saved servers for a switcher (Settings › Server, the task list's top bar): their labels (Servers.labels), the
 *  current one and what a pick does. */
class ServerChoice(val entries: List<Entry>, val current: String?, val onSwitch: (String) -> Unit, val onAdd: () -> Unit) {
    class Entry(val id: String, val label: String, val host: String)
    val currentLabel: String? get() = entries.firstOrNull { it.id == current }?.label

    companion object {
        fun of(list: List<ServerEntry>, current: String?, onSwitch: (String) -> Unit, onAdd: () -> Unit) =
            ServerChoice(list.zip(Servers.labels(list.map { it.saved })).map { (e, l) -> Entry(e.id, l, e.host) }, current, onSwitch, onAdd)
    }
}

/** One saved server: a check on the current one, a tap switches to it, the cross removes it (after asking). */
@Composable
private fun ServerRow(e: ServerChoice.Entry, current: Boolean, onSwitch: () -> Unit, onRemove: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().clickable(enabled = !current, onClick = onSwitch).padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (current) Icon(Icons.Filled.Check, tr("Current"), tint = p.ink, modifier = Modifier.size(20.dp)) else Spacer(Modifier.size(20.dp))
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(e.label, color = p.ink, fontWeight = if (current) FontWeight.SemiBold else null, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (e.label != e.host) Text(e.host, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        IconButton(onClick = onRemove) { Icon(Icons.Filled.Close, tr("Remove {name}", "name" to e.label), tint = p.inkFaint, modifier = Modifier.size(20.dp)) }
    }
}

/**
 * Settings › Server (the iPhone's ServerView): the Taskdesk this phone is connected to, in one place. How the app
 * reaches it (Tailscale or the Taskdesk network), who is signed in, the version and how far it is behind, the server's
 * updates (Update now, and for an admin automatic updates and the channel), the saved servers (switch, add, remove; web/servers.ts)
 * and Disconnect (the current one is removed, the next saved one takes over). The words come from ServerInfo (web/serverinfo.ts).
 */
@Composable
fun ServerPage(
    api: Api, pairing: Pairing, me: Me?, offline: Boolean, onDisconnect: () -> Unit,
    servers: ServerChoice? = null, onRemove: (String) -> Unit = {}, onBack: () -> Unit,
) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf<ServerState?>(null) }
    var busy by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<Note?>(null) }
    var disconnecting by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<ServerChoice.Entry?>(null) }
    var channelOpen by remember { mutableStateOf(false) }

    val context = androidx.compose.ui.platform.LocalContext.current
    val uri = androidx.compose.ui.platform.LocalUriHandler.current
    suspend fun load() { state = loadServer(api, appBuild(context), appVersionName(context)) }
    LaunchedEffect(Unit) { load() }
    // Follow an update while it runs.
    val running = state?.update?.let { it.pending == true || it.state == "updating" || it.state == "waiting" } == true
    LaunchedEffect(running) { while (running) { delay(5000); load() } }

    fun ask(body: Map<String, Any?>, done: String) = scope.launch {
        busy = true
        val pickedChannel = body["channel"] as? String
        runCatching { api.askServerUpdate(body) }
            .onSuccess { u ->
                val merged = u.copy(
                    version = u.version ?: state?.update?.version,
                    // The server writes the channel request to disk and updates status.json asynchronously: show the picked channel right away.
                    channel = pickedChannel ?: u.channel,
                )
                state = (state ?: ServerState()).copy(update = merged)
                note = Note(true, done)
            }
            .onFailure { note = Note(false, it.message ?: tr("Did not work")) }
        busy = false
        delay(1500)
        load()
    }

    val s = state
    val isServer = s?.isServer ?: (me?.multiplayer == true)
    Page(if (isServer) tr("Server") else "Taskdesk", onBack) {
        // Transition banner while the pairing is over Tailscale; remove with the Tailscale code (TAS-298).
        ServerInfo.tailscaleNotice(pairing.overTailscale)?.let { t -> item { TailscaleNote(t) } }
        note?.let { n -> item { NoteRow(n) } }

        // The servers this phone is connected to: tap one to switch, add another, remove one.
        if (servers != null) {
            item { Head(tr("Servers")) }
            servers.entries.forEach { e -> item(key = "server:" + e.id) { ServerRow(e, e.id == servers.current, onSwitch = { servers.onSwitch(e.id) }, onRemove = { removing = e }) } }
            item { SettingsRow(tr("Add server")) { servers.onAdd() } }
            item { SetFoot(tr("Tap a server to switch to it. Notifications come from every saved server.")) }
        }

        // SERVER = DESKTOP = MOBILE: this app is not on the server's channel.
        s?.track?.takeIf { it.mismatch }?.let { t ->
            item { Head(tr("One track")) }
            item { Plain(t.warning ?: tr("This app is not on the server's channel.")) }
            t.actions.forEach { a ->
                if (a.kind == "switch" && a.channel != null) item {
                    SettingsRow(a.label, chevron = false, enabled = !busy && !offline && s?.update?.admin == true) {
                        ask(mapOf("channel" to a.channel), tr("Channel: {name}. The server and the desktop app follow it from the next check.", "name" to ServerInfo.channelName(a.channel)))
                    }
                } else if (a.url != null) item { SettingsRow(a.label) { runCatching { uri.openUri(a.url) } } }
            }
            item { SetFoot(if (s?.update?.admin == true) tr("Server, desktop app and phone app belong on the same channel.") else tr("Server, desktop app and phone app belong on the same channel. Only an admin can switch the server and the desktop app.")) }
        }

        item { Head(tr("Connection")) }
        item { InfoRow(tr("Address"), pairing.mesh?.let { pairing.host } ?: "${pairing.host}:${pairing.port}") }
        item { InfoRow(tr("Connected via"), ServerInfo.connectionWord(pairing.mesh != null)) }
        item { InfoRow(tr("Status"), if (offline) tr("Offline (view only)") else tr("Connected")) }
        if (me?.multiplayer == true && me.name != null) item { InfoRow(tr("Signed in as"), if (me.admin == true) "${me.name} · ${tr("admin")}" else me.name) }
        item {
            SetFoot(
                if (pairing.mesh != null) (if (isServer) tr("The app reaches the server over the Taskdesk network, through its own connection in the app. Nothing else to keep on.") else tr("The app reaches Taskdesk over the Taskdesk network, through its own connection in the app. Nothing else to keep on."))
                else if (isServer) tr("The app reaches the server over Tailscale. Keep Tailscale on, on this phone and where Taskdesk runs.") else tr("The app reaches Taskdesk over Tailscale. Keep Tailscale on, on this phone and where Taskdesk runs."),
            )
        }

        if (s == null) item { CircularProgressIndicator(Modifier.padding(16.dp).size(20.dp), strokeWidth = 2.dp) }
        val canSwitch = ServerInfo.canSwitchChannel(s?.update)
        val v = s?.update?.version ?: s?.version
        if (v?.commit != null) {
            item { Head(tr("Version")) }
            item { InfoRow(tr("Running"), (ServerInfo.serverVersion(v.version, v.commit) ?: v.commit.take(7)) + (v.at?.let { " · " + DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(it.toLong())) } ?: "")) }
            appVersionLabel(context)?.let { a -> item { InfoRow(tr("This app"), a) } }
            // When the person can switch the channel in Updates below, don't show a duplicate display-only Channel row here (#1325).
            if (!canSwitch) item { InfoRow(tr("Channel"), ServerInfo.channelName(s?.update?.channel ?: v.channel)) }
            item { InfoRow(tr("Newest"), ServerInfo.behindLabel(v.behind?.commits) ?: tr("Up to date")) }
            v.behind?.takeIf { it.commits > 0 }?.latest?.let { l -> item { SetFoot(tr("Compared with the newest Taskdesk of its channel on GitHub ({version}).", "version" to l)) } }
        }

        val u = s?.update
        if (u != null) {
            item { Head(tr("Updates")) }
            ServerInfo.updateLabel(u)?.let { l -> item { InfoRow(tr("State"), l.text) } }
            if (u.state == "waiting") item { InfoRow(tr("Why it waits"), waitLine(u)) }
            if (u.state == "failed" && !u.message.isNullOrEmpty()) item { Plain(u.message) }
            u.checkedAt?.let { at -> item { InfoRow(tr("Last check"), DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at.toLong()))) } }
            if (u.installed) item {
                SettingsRow(
                    if (u.state == "waiting") tr("Update now, tasks resume") else tr("Update now"),
                    value = if (busy) "…" else null, chevron = false,
                    enabled = !busy && !offline && u.pending != true && u.state != "updating",
                ) { ask(mapOf("now" to true), tr("Update started. Working tasks resume after the restart.")) }
            }
            if (u.admin == true && u.installed) {
                item {
                    SwitchRow(tr("Update automatically"), null, u.auto != false, !busy && !offline) { on ->
                        ask(mapOf("auto" to on), if (on) tr("Automatic updates on") else tr("Automatic updates paused (Update now still works)"))
                    }
                }
                item {
                    val currentChannel = ServerInfo.channelId(u.channel)
                    Box {
                        SettingsRow(tr("Channel"), value = ServerInfo.channelName(u.channel), enabled = !busy && !offline) { channelOpen = true }
                        DropdownMenu(channelOpen, onDismissRequest = { channelOpen = false }, modifier = Modifier.align(Alignment.TopEnd)) {
                            ServerInfo.channels.forEach { (id, label, tip) ->
                                DropdownMenuItem(
                                    text = {
                                        androidx.compose.foundation.layout.Column {
                                            Text(label, fontWeight = if (id == currentChannel) FontWeight.SemiBold else null)
                                            Text(tip, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = p.inkFaint)
                                        }
                                    },
                                    onClick = {
                                        channelOpen = false
                                        if (id != currentChannel) ask(mapOf("channel" to id), tr("Channel: {name}. The server follows it from the next check.", "name" to label))
                                    },
                                )
                            }
                        }
                    }
                }
            } else if (u.installed) {
                item { InfoRow(tr("Updates"), (if (u.auto == false) tr("Paused") else tr("Automatic")) + " · " + ServerInfo.channelName(u.channel)) }
            }
            item {
                SetFoot(
                    when {
                        !u.installed -> tr("Automatic updates are not set up on this server yet. Once as root on the server: sudo /opt/taskdesk-deploy/scripts/update-server.sh. After that every update goes through Taskdesk.")
                        u.admin == true -> tr("Checks every 5 minutes. A new version that restarts the service waits up to 10 minutes for a moment without a working task; tasks resume after it.") + " " +
                            (ServerInfo.channels.firstOrNull { it.first == ServerInfo.channelId(u.channel) }?.third ?: "")
                        else -> tr("Everyone of the server can update it now.") + " " +
                            (u.admins?.takeIf { it.isNotEmpty() }?.let { tr("{names} can change the channel and automatic updates.", "names" to it.joinToString(", ")) } ?: tr("An admin of the server can change the channel and automatic updates."))
                    },
                )
            }
        }

        val more = (servers?.entries?.size ?: 0) > 1
        item { Head(tr("Disconnect")) }
        item { SettingsRow(if (isServer) tr("Disconnect from the server") else tr("Disconnect from Taskdesk"), danger = true, chevron = false) { disconnecting = true } }
        item {
            SetFoot(
                if (more) tr("This phone forgets this server and goes on with the next one in the list. Your tasks stay where they are.")
                else if (isServer) tr("This phone forgets the server. To use another server as well, add it above with a code of the Taskdesk network.")
                else tr("This phone forgets Taskdesk. To use another server as well, add it above with a code of the Taskdesk network."),
            )
        }
    }

    removing?.let { e ->
        val last = (servers?.entries?.size ?: 1) <= 1
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(tr("Remove {name}?", "name" to e.label)) },
            text = {
                Text(
                    if (last) tr("Your tasks stay on the server. This phone forgets it and shows the connect screen; connect again any time.")
                    else if (e.id == servers?.current) tr("Your tasks stay on the server. This phone forgets it and switches to the next server in the list.")
                    else tr("Your tasks stay on the server. This phone forgets it; connect again any time."),
                )
            },
            confirmButton = { TextButton(onClick = { removing = null; if (last) onDisconnect() else onRemove(e.id) }) { Text(tr("Remove"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("Cancel")) } },
        )
    }

    if (disconnecting) AlertDialog(
        onDismissRequest = { disconnecting = false },
        title = { Text(if (isServer) tr("Disconnect from the server?") else tr("Disconnect from Taskdesk?")) },
        text = { Text(if (isServer) tr("Your tasks stay on the server. Connect this phone again, or to another server, any time.") else tr("Your tasks stay in Taskdesk. Connect this phone again, or to another server, any time.")) },
        confirmButton = { TextButton(onClick = { disconnecting = false; onDisconnect() }) { Text(tr("Disconnect"), color = p.danger) } },
        dismissButton = { TextButton(onClick = { disconnecting = false }) { Text(tr("Cancel")) } },
    )
}

private fun waitLine(u: ServerUpdate): String {
    var s = u.working?.let { if (it == 1) tr("1 task works") else tr("{n} tasks work", "n" to it) } ?: tr("Waits for no task working")
    u.waitUntil?.let { s += ", " + tr("by {time} at the latest", "time" to DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(it.toLong()))) }
    return s
}
