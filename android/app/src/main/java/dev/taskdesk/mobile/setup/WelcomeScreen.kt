package dev.taskdesk.mobile.setup

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.openPrivacy

/** What the welcome screen opens next (MainActivity keeps it while the phone is not paired). */
enum class WelcomeStep { WELCOME, CODE, CREATE, WATCH }

/**
 * The first screen of an unpaired app (docs/phone-setup.md "The first screen"), the same question as the desktop app's
 * tour (web/TourWhere.tsx) and the iPhone app: "Do you already have a Taskdesk server?" No (preselected) creates one
 * here, Yes scans its code (ui/PairScreen.kt), Taskdesk Cloud is coming soon; the demo is a small link below. While a
 * setup is watched (PhoneSetup.watching), a row opens it.
 */
@Composable
fun WelcomeScreen(watching: Boolean, onNext: (WelcomeStep) -> Unit, onDemo: () -> Unit) {
    val p = LocalPalette.current
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var pick by rememberSaveable { mutableStateOf("new") }
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(tr("Welcome"), style = MaterialTheme.typography.headlineMedium, color = p.ink, fontWeight = FontWeight.SemiBold)
        Text(tr("Agents that work for you. Let's start."), color = p.inkMuted)
        if (watching) {
            Surface(
                shape = RoundedCornerShape(12.dp), color = p.surface, border = BorderStroke(1.dp, p.line),
                modifier = Modifier.fillMaxWidth().clickable { onNext(WelcomeStep.WATCH) },
            ) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.material3.CircularProgressIndicator(Modifier.padding(end = 12.dp).size(20.dp), strokeWidth = 2.dp)
                    Text(tr("Your server is being set up"), color = p.ink, modifier = Modifier.weight(1f))
                    Text("›", color = p.inkFaint) // i18n-ignore: an arrow
                }
            }
        }
        Text(tr("Do you already have a Taskdesk server?"), style = MaterialTheme.typography.titleMedium, color = p.ink)
        Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Choice(pick == "new", tr("No, set one up for me"), tr("Taskdesk creates it at a provider of your choice")) { pick = "new" }
            Choice(pick == "code", tr("Yes, I have a code"), tr("Scan the QR code or paste the link")) { pick = "code" }
            Choice(false, tr("Taskdesk Cloud"), tr("Coming soon"), enabled = false) {}
        }
        Button(onClick = { onNext(if (pick == "code") WelcomeStep.CODE else WelcomeStep.CREATE) }, modifier = Modifier.fillMaxWidth()) { Text(tr("Continue")) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            TextButton(onClick = onDemo) { Text(tr("Try the demo"), style = MaterialTheme.typography.bodySmall) }
            TextButton(onClick = { openPrivacy(ctx) }) { Text(tr("Privacy policy"), style = MaterialTheme.typography.bodySmall) }
        }
    }
}

@Composable
private fun Choice(on: Boolean, title: String, sub: String, enabled: Boolean = true, onPick: () -> Unit) {
    val p = LocalPalette.current
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = p.surface,
        border = BorderStroke(if (on) 2.dp else 1.dp, if (on) p.ink else p.line),
        modifier = Modifier.fillMaxWidth().selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = onPick),
    ) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            RadioButton(selected = on, onClick = null, enabled = enabled)
            Column(Modifier.padding(start = 8.dp)) {
                Text(title, color = if (enabled) p.ink else p.inkFaint, fontWeight = FontWeight.Medium)
                Text(sub, color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
