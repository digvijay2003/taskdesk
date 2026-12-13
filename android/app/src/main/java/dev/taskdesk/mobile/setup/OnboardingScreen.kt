package dev.taskdesk.mobile.setup

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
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
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.ui.LocalPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** The server's welcome tour from the phone (GET/POST /api/onboarding, server/routes/setup.ts). */
object Onboarding {
    /** The phone's screens, in order (docs/phone-setup.md "The tour and the checklist"). */
    val STEPS = listOf("hello", "use", "model", "github", "intro")

    fun parse(text: String): JsonObject = Json.parseToJsonElement(text) as JsonObject

    /** The tour is not finished yet: the phone shows it once per launch after the pairing. */
    suspend fun unfinished(api: Api): Boolean = !parse(api.call("/api/onboarding")).bool("finished")

    /** "Step n of 5" for the current step (1-based), or 0 when it is none of the phone's. */
    fun number(current: String?): Int = STEPS.indexOf(current) + 1
}

/**
 * The welcome tour after the pairing, the same screens as the iPhone app: the name, the use, the model (the account add
 * of Settings › Accounts), GitHub by device code and three cards; "Start setup" finishes it and opens the setup session.
 * `onFinish(task)`: the setup task's id (or null), the tour closes. Every screen has Skip.
 */
@Composable
fun OnboardingScreen(api: Api, shared: Boolean, adds: Boolean, onFinish: (String?) -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var view by remember { mutableStateOf<JsonObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var added by remember { mutableStateOf(false) }

    fun post(body: Map<String, Any?>, then: (JsonObject) -> Unit = {}) {
        busy = true; error = null
        scope.launch {
            runCatching { Onboarding.parse(api.call("/api/onboarding", "POST", body)) }
                .onSuccess { view = it; then(it) }
                .onFailure { error = it.message }
            busy = false
        }
    }
    fun mark(step: String, action: String, value: Any? = null) = post(buildMap { put("step", step); put("action", action); if (value != null) put("value", value) })
    fun finish() = post(mapOf("action" to "finish", "then" to "agent")) { v -> onFinish(v.str("task").ifEmpty { null }) }

    LaunchedEffect(Unit) { post(mapOf("action" to "steps", "steps" to Onboarding.STEPS)) }

    if (adding) {
        BackHandler { adding = false; if (added) mark("model", "done") }
        dev.taskdesk.mobile.ui.AddAccountScreen(api, shared = shared, adds = adds, onChanged = { added = true }, onBack = { adding = false; if (added) mark("model", "done") })
        return
    }
    val v = view
    val current = v?.str("current")?.ifEmpty { null } ?: if (v != null) "intro" else null
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (v == null) {
            if (error == null) CircularProgressIndicator(Modifier.size(24.dp))
            error?.let { e ->
                Text(e, color = p.danger)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { post(mapOf("action" to "steps", "steps" to Onboarding.STEPS)) }) { Text(tr("Try again")) }
                    TextButton(onClick = { onFinish(null) }) { Text(tr("Skip")) }
                }
            }
            return@Column
        }
        val n = Onboarding.number(current)
        if (n > 0) Text(tr("Step {n} of {total}", "n" to n, "total" to Onboarding.STEPS.size), color = p.inkFaint, style = MaterialTheme.typography.labelMedium)
        when (current) {
            "hello" -> HelloStep(busy, onDone = { name -> if (name.isBlank()) mark("hello", "skip") else mark("hello", "done", name.trim()) }, onSkip = { mark("hello", "skip") })
            "use" -> UseStep(busy, onDone = { e, d -> mark("use", "done", mapOf("everyday" to e, "dev" to d)) }, onSkip = { mark("use", "skip") })
            "model" -> ModelStep(busy, added, onClaude = { adding = true }, onDone = { mark("model", "done") }, onSkip = { mark("model", "skip") })
            "github" -> GithubStep(api, busy, onDone = { mark("github", "done") }, onSkip = { mark("github", "skip") })
            else -> IntroStep(busy, onStart = { finish() }, onSkip = { finish() })
        }
        error?.let { Text(it, color = p.danger) }
    }
}

@Composable
private fun Title(text: String) = Text(text, style = MaterialTheme.typography.headlineSmall, color = LocalPalette.current.ink, fontWeight = FontWeight.SemiBold)

@Composable
private fun Buttons(busy: Boolean, primary: String, enabled: Boolean = true, onPrimary: () -> Unit, onSkip: () -> Unit) {
    Button(onClick = onPrimary, enabled = enabled && !busy, modifier = Modifier.fillMaxWidth()) { Text(primary) }
    TextButton(onClick = onSkip, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(tr("Skip")) }
}

@Composable
private fun HelloStep(busy: Boolean, onDone: (String) -> Unit, onSkip: () -> Unit) {
    var name by remember { mutableStateOf("") }
    Title(tr("What should Taskdesk call you?"))
    OutlinedTextField(value = name, onValueChange = { name = it }, singleLine = true, label = { Text(tr("Your first name")) }, modifier = Modifier.fillMaxWidth())
    Buttons(busy, tr("Continue"), onPrimary = { onDone(name) }, onSkip = onSkip)
}

@Composable
private fun UseStep(busy: Boolean, onDone: (Boolean, Boolean) -> Unit, onSkip: () -> Unit) {
    val p = LocalPalette.current
    var everyday by remember { mutableStateOf(true) }
    var dev by remember { mutableStateOf(true) }
    Title(tr("How will you use Taskdesk?"))
    Row(verticalAlignment = Alignment.CenterVertically) { Text(tr("Everyday work"), color = p.ink, modifier = Modifier.weight(1f)); Switch(checked = everyday, onCheckedChange = { everyday = it }) }
    Row(verticalAlignment = Alignment.CenterVertically) { Text(tr("Coding"), color = p.ink, modifier = Modifier.weight(1f)); Switch(checked = dev, onCheckedChange = { dev = it }) }
    Buttons(busy, tr("Continue"), enabled = everyday || dev, onPrimary = { onDone(everyday, dev) }, onSkip = onSkip)
}

@Composable
private fun ModelStep(busy: Boolean, added: Boolean, onClaude: () -> Unit, onDone: () -> Unit, onSkip: () -> Unit) {
    val p = LocalPalette.current
    Title(tr("Which model should your agents use?"))
    Card(tr("Claude"), tr("Pro or Max, sign in in the browser"), onClaude)
    Card(tr("Other providers"), tr("Settings › Accounts on any device"), null)
    if (added) Text(tr("Account added."), color = p.live)
    Buttons(busy, tr("Continue"), onPrimary = onDone, onSkip = onSkip)
}

@Composable
private fun GithubStep(api: Api, busy: Boolean, onDone: () -> Unit, onSkip: () -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val clip = LocalClipboardManager.current
    var terminal by remember { mutableStateOf<String?>(null) }
    var code by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var signedIn by remember { mutableStateOf(false) }
    var installUrl by remember { mutableStateOf("") }
    var note by remember { mutableStateOf<String?>(null) }
    var starting by remember { mutableStateOf(false) }

    suspend fun readApp() {
        runCatching { Onboarding.parse(api.call("/api/github/app")) }.onSuccess { installUrl = it.str("installUrl"); if (it.bool("signedIn")) signedIn = true }
    }
    LaunchedEffect(Unit) { readApp() }
    LaunchedEffect(terminal) {
        val id = terminal ?: return@LaunchedEffect
        while (true) {
            val r = runCatching { Onboarding.parse(api.call("/api/github/login/" + java.net.URLEncoder.encode(id, "UTF-8"))) }.getOrNull()
            if (r != null) {
                code = r.str("code"); url = r.str("url")
                if (r.bool("done")) {
                    terminal = null
                    if (r.bool("ok")) { signedIn = true; readApp() } else note = tr("The sign-in did not finish. Try again.")
                    return@LaunchedEffect
                }
            }
            delay(2_000)
        }
    }

    Title(tr("Sign in to GitHub"))
    Text(tr("Taskdesk sends bug reports through GitHub, and your agents code in the repositories you pick."), color = p.inkMuted)
    when {
        signedIn -> {
            Text(tr("Signed in to GitHub."), color = p.live)
            if (installUrl.isNotEmpty()) TextButton(onClick = { openUrl(ctx, installUrl) }) { Text(tr("Pick repositories")) }
            Buttons(busy, tr("Continue"), onPrimary = onDone, onSkip = onSkip)
        }
        terminal != null -> {
            if (code.isEmpty()) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                Text(tr("Starting…"), color = p.inkMuted)
            }
            else {
                Text(tr("Type this code on GitHub:"), color = p.inkMuted)
                Text(code, style = MaterialTheme.typography.headlineMedium.copy(fontFamily = FontFamily.Monospace, fontSize = 32.sp), color = p.ink)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { clip.setText(AnnotatedString(code)) }) { Text(tr("Copy")) }
                    Button(onClick = { openUrl(ctx, url.ifEmpty { "https://github.com/login/device" }) }) { Text(tr("Open github.com/login/device")) }
                }
                Text(tr("Waiting for GitHub…"), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
            }
            TextButton(onClick = onSkip, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(tr("Skip")) }
        }
        else -> {
            note?.let { Text(it, color = p.danger) }
            Buttons(busy || starting, tr("Sign in"), onPrimary = {
                starting = true; note = null
                scope.launch {
                    runCatching { Onboarding.parse(api.call("/api/github/login", "POST", mapOf("star" to false))) }
                        .onSuccess { terminal = it.str("terminalId").ifEmpty { null }; code = ""; if (terminal == null) note = tr("The sign-in did not finish. Try again.") }
                        .onFailure { note = it.message }
                    starting = false
                }
            }, onSkip = onSkip)
        }
    }
}

@Composable
private fun IntroStep(busy: Boolean, onStart: () -> Unit, onSkip: () -> Unit) {
    Title(tr("How Taskdesk works"))
    Card(tr("Tasks"), tr("Each task is an agent that works until it is done or needs you."), null)
    Card(tr("Cards and Needs you"), tr("When an agent needs you, a card lands in Needs you. Answer it right there."), null)
    Card(tr("This phone"), tr("Approvals, sign-ins and a push when a task needs you."), null)
    if (busy) CircularProgressIndicator(Modifier.size(24.dp))
    Buttons(busy, tr("Start setup"), onPrimary = onStart, onSkip = onSkip)
}

@Composable
private fun Card(title: String, text: String, onClick: (() -> Unit)?) {
    val p = LocalPalette.current
    val m = Modifier.fillMaxWidth()
    val body: @Composable () -> Unit = {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, color = p.ink, fontWeight = FontWeight.SemiBold)
            Text(text, color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
        }
    }
    if (onClick != null) Surface(onClick = onClick, shape = RoundedCornerShape(12.dp), color = p.surface, border = BorderStroke(1.dp, p.line), modifier = m) { body() }
    else Surface(shape = RoundedCornerShape(12.dp), color = p.surface, border = BorderStroke(1.dp, p.line), modifier = m) { body() }
}
