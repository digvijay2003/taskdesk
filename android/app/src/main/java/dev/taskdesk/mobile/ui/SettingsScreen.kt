package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BugReports
import dev.taskdesk.mobile.LinkOpening
import dev.taskdesk.mobile.LiveText
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.ServerInfo
import dev.taskdesk.mobile.SettingsRules
import dev.taskdesk.mobile.TaskdeskApp
import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.BugReportsPage
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.push.Push

class SettingsActions(
    val autoNext: (Boolean) -> Unit,
    val workingChip: (Boolean) -> Unit,
    val voice: (Boolean) -> Unit,
    val refreshUsage: () -> Unit,
    val unpair: () -> Unit,
    val reportBug: () -> Unit = {},
    val bugOffers: (Boolean) -> Unit = {},
    /** A report taken to GitHub: its task opens. */
    val openTask: (String) -> Unit = {},
    val protected: (() -> Unit)? = null,
    val computer: (() -> Unit)? = null,
    /** Settings › Usage of the web: what the work cost (UsageReportScreen). */
    val usageReport: (() -> Unit)? = null,
    /** Add a Claude account or a provider key (AddAccountScreen); a shared server or a single computer (Me.addsAccounts). */
    val addAccount: (() -> Unit)? = null,
    /** Settings › Places (DevicesScreen). */
    val devices: (() -> Unit)? = null,
    /** Settings › Notifications (NotificationsScreen): this phone's switch and one per kind. */
    val notifications: (() -> Unit)? = null,
    /** Loads the Usage page's numbers (Store.loadUsage without a check). */
    val loadUsage: () -> Unit = {},
    /** Shared server: Access › Connectors (ConnectorsScreen), with how many logins or keys need the person. */
    val connectors: (() -> Unit)? = null,
    val brokenLogins: Int = 0,
    /** The account switcher (AccountSwitchScreen): put another Claude account first. */
    val switchAccount: (() -> Unit)? = null,
    /** Settings › Server (ServerPage): the connection, version, updates and Disconnect. */
    val server: (() -> Unit)? = null,
    /** Loads the Server row's short state (ServerInfo.summary). */
    val loadServer: (suspend () -> ServerState?)? = null,
    /** Settings › Care (CarePage): its status and the person's own care settings; null: no Care row (the demo). */
    val loadCare: (suspend () -> dev.taskdesk.mobile.api.CareStatus)? = null,
    val setCare: (suspend (Map<String, Any?>) -> dev.taskdesk.mobile.api.CareStatus)? = null,
    /** Opens a link (a failure's upstream report). */
    val openUrl: (String) -> Unit = {},
)

/** Which page of Settings is open (Usage, Behavior, Care, the reported bugs); it stays while another tab is open. */
object SettingsNav {
    var page by mutableStateOf<String?>(null)
}

/**
 * Settings, in the order and with the words of the iPhone's SettingsView (ios/Taskdesk/NewTaskView.swift), in the web's
 * groups: App (Behavior, Notifications, Care), AI (Usage), Access, Devices, then the Server row (ServerPage).
 * Usage, Behavior (with Live text), Notifications and the reported bugs are pages of their own.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    me: Me?,
    autoNext: Boolean,
    accounts: List<AccountUsage>,
    providers: List<ProviderUsage>,
    server: String,
    offline: Boolean,
    usageRefreshing: Boolean,
    actions: SettingsActions,
    bugReports: BugReportsPage? = null,
    pairing: Pairing? = null,
    /** Your computer's connection (the row's hint); null: not known. */
    computerOnline: Boolean? = null,
) {
    val page = SettingsNav.page
    if (page != null) {
        val close = { SettingsNav.page = null }
        BackHandler { close() }
        when (page) {
            "usage" -> UsagePage(me, accounts, providers, offline, usageRefreshing, actions, close)
            "behavior" -> BehaviorPage(me, autoNext, offline, bugReports, actions, close)
            "bugs" -> BugReportsListPage(bugReports?.reports.orEmpty(), actions.openTask, close)
            "care" -> if (actions.loadCare != null && actions.setCare != null) CarePage(
                actions.loadCare, actions.setCare, offline, bugReports, actions.reportBug,
                showBugs = { SettingsNav.page = "care/bugs" },
                openTask = { id -> close(); actions.openTask(id) },
                openServer = actions.server,
                openUrl = actions.openUrl,
                onBack = close,
            ) else close()
            "care/bugs" -> BugReportsListPage(bugReports?.reports.orEmpty(), actions.openTask) { SettingsNav.page = "care" }
            else -> close()
        }
        return
    }
    val p = LocalPalette.current
    val ctx = LocalContext.current
    var serverState by remember { mutableStateOf<ServerState?>(null) }
    androidx.compose.runtime.LaunchedEffect(actions.loadServer != null) { serverState = actions.loadServer?.invoke() }
    val demo = pairing?.isDemo ?: server.contains(dev.taskdesk.mobile.Demo.HOST)
    val linksInApp by LinkOpening.inApp.collectAsState()
    val chatFullWidth by dev.taskdesk.mobile.Wide.fullWidth(androidx.compose.ui.platform.LocalContext.current).collectAsState()
    val pushOn by Push.enabled.collectAsState()
    val pushOff by Push.off.collectAsState()
    val systemOn = rememberSystemNotifications()
    val isServer = me?.multiplayer == true
    Scaffold(
        containerColor = p.bg,
        topBar = { TopAppBar(title = { Text(tr("Settings"), fontWeight = FontWeight.SemiBold) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg)) },
    ) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            // The web's groups (and the iPhone's): App, AI, Access, Devices, then the paired Taskdesk.
            item { Head(tr("App")) }
            item { SettingsRow(tr("Behavior"), value = SettingsRules.behaviorSummary(autoNext, me?.workingChip == true, me?.voice == false, linksInApp, chatFullWidth), onClick = { SettingsNav.page = "behavior" }) }
            item { SettingsRow(tr("Notifications"), value = notifySummaryText(dev.taskdesk.mobile.push.NotifyKinds.summary(TaskdeskApp.pushBuilt, systemOn, pushOn, pushOff)), enabled = actions.notifications != null, onClick = { actions.notifications?.invoke() }) }
            item { SetFoot(tr("How Taskdesk acts for you (cards, the list, voice, links), and which notifications reach this phone.")) }

            if (actions.loadCare != null && !demo) {
                // Settings › Care, as on the web: updates, repairs, the nightly care run, bug reports and what failed lately.
                item { Spacer8() }
                item { SettingsRow(tr("Care"), onClick = { SettingsNav.page = "care" }) }
                item { SetFoot(tr("How Taskdesk keeps itself healthy: updates, repairs at once, the nightly care run, bug reports and what failed lately.")) }
            } else {
                item { Head(tr("Bug reports")) }
                item { SettingsRow(tr("Report a bug"), onClick = actions.reportBug) }
                if (bugReports != null) item { InfoRow("GitHub", githubLineText(bugReports.github)) }
                if (bugReports?.sending == false) item { InfoRow(tr("Sending"), tr("Off on your Taskdesk: reports stay there")) }
                val reports = bugReports?.reports.orEmpty()
                if (reports.isNotEmpty()) item { SettingsRow(tr("Show all reported bugs"), value = "${reports.size}", onClick = { SettingsNav.page = "bugs" }) }
                item { SetFoot(tr("A bug or an idea: best taken to GitHub, where an agent opens the issue and, when it can, the fix. Or sent privately to the Taskdesk team. You see what leaves before it does.")) }
            }

            item { Head(tr("AI")) }
            item { SettingsRow(tr("Usage"), onClick = { SettingsNav.page = "usage" }) }
            item { SetFoot(tr("Your AI accounts and providers: how much of each limit is used, and what the work cost.")) }

            if (actions.connectors != null || actions.protected != null) {
                item { Head(tr("Access")) }
                actions.connectors?.let { c ->
                    item { SettingsRow(tr("Connectors"), value = actions.brokenLogins.takeIf { it > 0 }?.let { if (it == 1) tr("1 needs you") else tr("{n} need you", "n" to it) }, onClick = c) }
                }
                actions.protected?.let { v -> item { SettingsRow(tr("Protected"), onClick = v) } }
                item {
                    SetFoot(listOfNotNull(
                        tr("Connectors: everything your agents use on the server (mail, payments, code), by how it signs in. Fix a login or replace a key there.").takeIf { actions.connectors != null },
                        tr("Protected: your private accounts, website logins and SMS codes. Nothing reaches them without your fingerprint or face.").takeIf { actions.protected != null },
                    ).joinToString(" "))
                }
            }

            if (actions.computer != null || actions.devices != null) {
                item { Head(tr("Devices")) }
                actions.computer?.let { c -> item { SettingsRow(tr("Your computer"), value = computerOnline?.let { if (it) tr("Connected") else tr("Offline") }, onClick = c) } }
                actions.devices?.let { d -> item { SettingsRow(tr("Places"), onClick = d) } }
                item { SetFoot(tr("Your computer: Run on my computer without asking, linking it with this phone, and on a Mac the Computer guard. Places: where agents run, and your computers and phones on the Taskdesk network.")) }
            }

            if (demo) {
                item { Head("Demo") }
                item { Plain(tr("The demo: sample tasks, nothing runs.")) }
                item { SettingsRow(tr("Leave the demo"), danger = true, chevron = false, onClick = actions.unpair) }
                item { SetFoot(tr("To use your own Taskdesk, leave the demo and connect to it: press ⇧I in Taskdesk on your computer and scan the code.")) }
            } else if (actions.server != null) {
                // One row for the server (or the computer) this phone is connected to; ServerPage has the rest (the
                // iPhone's ServerView is the same page).
                val server = serverState
                val named = server?.isServer ?: isServer
                item { Head(tr("Server")) }
                item { SettingsRow(if (named) tr("Server") else "Taskdesk", value = if (server?.track?.mismatch == true) tr("Not on the server's channel") else ServerInfo.summary(offline, server?.update, server?.behind), onClick = actions.server) }
                item { SetFoot(if (named) tr("The server this phone is connected to: how it is reached, its version and updates. Switch to another server, add one or disconnect there.") else tr("The Taskdesk this phone is connected to: how it is reached, its version and updates. Switch to another server, add one or disconnect there.")) }
            }
            item { Spacer8() }
            item { SettingsRow(tr("Privacy policy"), chevron = false, onClick = { openPrivacy(ctx) }) }
            item { Spacer8() }
        }
    }
}

/** Live text's language: a row that opens the three choices. */
@Composable
internal fun LanguageRow(current: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        SettingsRow(tr("Live text"), value = tr(LiveText.name(current)), onClick = { open = true }, chevron = false)
        DropdownMenu(open, onDismissRequest = { open = false }, modifier = Modifier.align(Alignment.TopEnd)) {
            LiveText.languages.forEach { (id, name) ->
                DropdownMenuItem(
                    text = { Text(tr(name), fontWeight = if (id == current) FontWeight.SemiBold else null) },
                    onClick = { open = false; onPick(id) },
                )
            }
        }
    }
}

// Rows shared by Settings and its pages (SettingsPages.kt): one look, like the iPhone's grouped Form.

/** A group: its rows, then the footer's help text. */
internal fun LazyListScope.group(footer: String? = null, rows: LazyListScope.() -> Unit) {
    item { Spacer8() }
    rows()
    if (footer != null) item { SetFoot(footer) }
}

@Composable
internal fun Spacer8() = Box(Modifier.size(8.dp))

@Composable
internal fun Head(text: String, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint, modifier = modifier.padding(start = 16.dp, top = 24.dp, bottom = 6.dp))
}

/** The help under a group. */
@Composable
internal fun SetFoot(text: String) {
    HelpText(text, Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 4.dp))
}

@Composable
internal fun Plain(text: String) {
    Text(text, color = LocalPalette.current.ink, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp))
}

/** A row that opens something: its title, a short state on the right (`value`) and a chevron. */
@Composable
internal fun SettingsRow(title: String, value: String? = null, danger: Boolean = false, chevron: Boolean = true, enabled: Boolean = true, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).padding(start = 16.dp, end = 12.dp, top = 14.dp, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, color = if (danger) p.danger else if (enabled) p.ink else p.inkFaint, modifier = if (value == null) Modifier.weight(1f) else Modifier)
        if (value != null) Text(
            value, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End,
            modifier = Modifier.weight(1f).padding(start = 12.dp),
        )
        if (chevron) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint, modifier = Modifier.padding(start = 4.dp).size(20.dp))
    }
}

@Composable
internal fun SwitchRow(title: String, sub: String?, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = p.ink)
            if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        Switch(checked = on, onCheckedChange = onChange, enabled = enabled, colors = tdSwitchColors())
    }
}

/** A line that only says how something is (no action). */
@Composable
internal fun InfoRow(title: String, value: String) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, color = p.ink, modifier = Modifier.padding(end = 12.dp))
        Text(value, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.weight(1f), textAlign = TextAlign.End)
    }
}


@Composable
internal fun Divider() = HorizontalDivider(color = LocalPalette.current.line, modifier = Modifier.padding(start = 16.dp))

/** A page of Settings: the back arrow, its title, and its content at a readable width on a wide screen. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SettingsPage(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}, content: @Composable (androidx.compose.foundation.layout.PaddingValues) -> Unit) {
    val p = LocalPalette.current
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(title, fontWeight = FontWeight.SemiBold) },
                navigationIcon = { androidx.compose.material3.IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                actions = { actions() },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().background(p.bg), contentAlignment = Alignment.TopCenter) {
            Box(Modifier.widthIn(max = 720.dp).fillMaxWidth()) { content(pad) }
        }
    }
}

// Words of the tested rule files (NotifyKinds, BugReports), which stay English, shown in the app's
// language. The numbers are read back out of the English, so the rules need no change.

/** NotifyKinds.summary: "Off", "All", "3 of 7", … */
internal fun notifySummaryText(s: String): String =
    Regex("""^(\d+) of (\d+)$""").find(s)?.let { m -> tr("{n} of {total}", "n" to m.groupValues[1], "total" to m.groupValues[2]) } ?: tr(s)

/** BugReports.githubLine: "Signed in as <login>" or not signed in. */
internal fun githubLineText(github: String?): String =
    github?.takeIf { it.isNotBlank() }?.let { tr("Signed in as {name}", "name" to it) } ?: tr("Not signed in (the agent asks when needed)")
