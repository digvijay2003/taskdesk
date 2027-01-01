package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.BugReports
import dev.taskdesk.mobile.Store

/**
 * Report a bug (docs/bug-reports.md; the iPhone's and the web's sheet): Bug or Idea, what happened, an optional email for
 * a reply, what goes along (all on at first), "See what is sent", and the two ways out: "Take it to GitHub" (the
 * preferred one: a new task prepares a public issue and, when it can, the fix; no screenshot) and "Send privately".
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BugReportScreen(
    sheet: Store.BugSheet,
    sending: Boolean,
    error: String?,
    offline: Boolean,
    onBack: () -> Unit,
    onPreview: (BugReports.Form, (String) -> Unit) -> Unit,
    onSend: (BugReports.Form) -> Unit,
    onGithub: (BugReports.Form) -> Unit,
    onIssue: (BugReports.Form, (String, String, String) -> Unit) -> Unit = { _, _ -> },
    repo: String? = null,
    github: String? = null,
    perf: List<String> = emptyList(),
) {
    val p = LocalPalette.current
    val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
    val uri = androidx.compose.ui.platform.LocalUriHandler.current
    var copied by remember { mutableStateOf(false) }
    var kind by rememberSaveable { mutableStateOf("bug") }
    var text by rememberSaveable { mutableStateOf("") }
    var contact by rememberSaveable { mutableStateOf("") }
    var shot by rememberSaveable { mutableStateOf(sheet.shot != null) }
    var system by rememberSaveable { mutableStateOf(true) }
    var errors by rememberSaveable { mutableStateOf(true) }
    var steps by rememberSaveable { mutableStateOf(true) }
    var preview by remember { mutableStateOf<String?>(null) }
    val form = BugReports.Form(kind, text, contact, shot && sheet.shot != null, system, errors, steps)
    val thumb = remember(sheet.shot) { sheet.shot?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() } }
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(tr("Report a bug"), fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        Column(
            Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            sheet.summary?.let { s ->
                Column(Modifier.fillMaxWidth().border(1.dp, p.line, RoundedCornerShape(10.dp)).padding(12.dp)) {
                    Text(tr("The error"), style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
                    Text(s, color = p.ink, style = MaterialTheme.typography.bodyMedium)
                }
            }
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                listOf("bug" to "Bug", "idea" to "Idea").forEachIndexed { i, (k, label) ->
                    SegmentedButton(selected = kind == k, onClick = { kind = k }, shape = SegmentedButtonDefaults.itemShape(i, 2)) { Text(tr(label)) }
                }
            }
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                label = { Text(if (kind == "idea") tr("What would you like?") else tr("What happened?")) },
                modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp),
            )
            OutlinedTextField(
                value = contact,
                onValueChange = { contact = it },
                label = { Text(tr("Email for a reply (optional)")) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                modifier = Modifier.fillMaxWidth(),
            )
            Text(tr("What goes along"), style = MaterialTheme.typography.labelLarge, color = p.inkFaint, modifier = Modifier.padding(top = 8.dp))
            if (sheet.shot != null) {
                Part(tr("Screenshot"), tr("Of the screen before this page opened. Only by email, never on GitHub."), shot) { shot = it }
                if (shot && thumb != null) Image(
                    thumb, tr("Screenshot"),
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.width(120.dp).heightIn(max = 240.dp).border(1.dp, p.line, RoundedCornerShape(8.dp)),
                )
            }
            Part(tr("Versions and system"), tr("This app, your phone and your Dreamshift's versions."), system) { system = it }
            Part(tr("Errors and logs"), tr("The last errors of this app and of your Dreamshift."), errors) { errors = it }
            if (errors && perf.isNotEmpty()) {
                Text(tr("Performance"), style = MaterialTheme.typography.labelLarge, color = p.inkFaint, modifier = Modifier.padding(top = 8.dp))
                perf.forEach { line -> Text(line, fontFamily = GeistMono, fontSize = 11.sp, lineHeight = 14.sp, color = p.inkFaint, maxLines = 4) }
                Text(tr("Measured by this phone. Goes along with Errors and logs."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            }
            if (sheet.task != null) Part(tr("This chat's steps"), tr("Tool names, failed steps and statuses, never what you or the agent wrote."), steps) { steps = it }
            Text(tr("Keys, emails, phone numbers, addresses and names are masked before anything leaves."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            if (error != null) Text(error, color = p.danger, style = MaterialTheme.typography.bodySmall)
            val ready = !offline && !sending && BugReports.canSend(form, sheet.task, sheet.offer)
            Text(githubNoteText(repo, github), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(top = 8.dp))
            Button(onClick = { onGithub(form) }, enabled = ready, modifier = Modifier.fillMaxWidth()) {
                Text(if (sending) tr("Working…") else tr("Report it (via GitHub)"))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { onPreview(form) { preview = it } }, enabled = !offline && !sending) { Text(tr("See what is sent")) }
                OutlinedButton(onClick = { onSend(form) }, enabled = ready, modifier = Modifier.weight(1f)) { Text(tr("Report it (via Email)")) }
            }
            Text(tr("Report it (via Email) goes to support@dreamshift.dev, not public, with the screenshot when it is on."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            // The fallback when neither way goes (sending off, offline, no GitHub sign-in): the report as an issue text
            // to copy, or GitHub's new-issue page filled in, in the phone's browser.
            val canIssue = !offline && !sending && BugReports.canSend(form, sheet.task, sheet.offer)
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { onIssue(form) { t, b, _ -> clipboard.setText(androidx.compose.ui.text.AnnotatedString("$t\n\n$b")); copied = true } }, enabled = canIssue) {
                    Text(if (copied) tr("Copied") else tr("Copy report"))
                }
                TextButton(onClick = { onIssue(form) { _, _, url -> if (url.isNotBlank()) uri.openUri(url) } }, enabled = canIssue) {
                    Text(tr("Open a prefilled GitHub issue in my browser"))
                }
            }
        }
    }
    preview?.let { json ->
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text(tr("What is sent")) },
            text = {
                Column(Modifier.heightIn(max = 480.dp).verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState())) {
                    Text(json, fontFamily = GeistMono, fontSize = 11.sp, lineHeight = 14.sp, color = p.ink)
                }
            },
            confirmButton = { TextButton(onClick = { preview = null }) { Text(tr("Close")) } },
        )
    }
}

@Composable
private fun Part(title: String, sub: String, on: Boolean, onChange: (Boolean) -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = p.ink)
            Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        Switch(checked = on, onCheckedChange = onChange, colors = tdSwitchColors())
    }
}

/** BugReports.githubNote in the app's language: one sentence per case. */
private fun githubNoteText(repo: String?, github: String?): String {
    val r = repo?.takeIf { it.isNotBlank() } ?: BugReports.REPO
    return if (github.isNullOrBlank()) tr("Via GitHub, an agent writes a public issue in {repo} with steps to reproduce the problem and changes no code. You see the text before it posts. It asks you to sign in to GitHub first.", "repo" to r)
    else tr("Via GitHub, an agent writes a public issue in {repo} with steps to reproduce the problem and changes no code. You see the text before it posts.", "repo" to r)
}
