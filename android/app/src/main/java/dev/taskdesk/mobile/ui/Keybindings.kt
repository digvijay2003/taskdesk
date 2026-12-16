package dev.taskdesk.mobile.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.KeyHints
import dev.taskdesk.mobile.PhoneKeys
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay

/** Settings › Keybindings: Shortcut hints (this device) and the keys of this app (PhoneKeys.kt). Listed in Settings while
 *  a hardware keyboard is connected; changing keys is the web's (web/settings.actions.json). */
@Composable
internal fun KeybindingsPage(onBack: () -> Unit) {
    val ctx = LocalContext.current
    val hints by KeyHints.on(ctx).collectAsState()
    val p = LocalPalette.current
    SettingsPage(tr(SettingsTree.section("keybindings").key), onBack) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item { Spacer8() }
            item { SwitchRow(tr(SettingsTree.Keys.HINTS), tr("After a tap on a main action (Archive, Later, New chat, …) with a keyboard connected, its key shows for a moment; rarely, and no more once you use the key; this device"), hints, true) { KeyHints.setOn(ctx, it) } }
            PhoneKeys.all.forEach { k ->
                item(key = k.id) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
                        Text(tr(k.label), color = p.ink, modifier = Modifier.weight(1f))
                        // Ctrl is Android's ⌘ (the cases' notation).
                        val keys = if (k.id == "cards.pick") "1 – 9" else k.keys.joinToString("  ") { it.replace("⌘", "Ctrl+") } // i18n-ignore: keys
                        Text(keys, color = p.inkMuted)
                    }
                }
            }
            item { SetFoot(tr("A key without Ctrl does nothing while you type in a text field. Meta+/ lists the keys too.")) }
        }
    }
}

/** The shortcut hint's pill (web/KeyHint.tsx): "Next time: E to archive", for 2.6 s. */
@Composable
internal fun KeyHintPill(modifier: Modifier) {
    val h by KeyHints.shown.collectAsState()
    val p = LocalPalette.current
    LaunchedEffect(h) { if (h != null) { delay(2_600); KeyHints.shown.value = null } }
    AnimatedVisibility(h != null, modifier.navigationBarsPadding().padding(bottom = 148.dp), enter = fadeIn(), exit = fadeOut()) {
        val (key, say) = h ?: ("" to "")
        Text(
            tr("Next time: {key} {say}", "key" to key, "say" to tr(say)),
            color = p.onInk,
            style = MaterialTheme.typography.labelLarge,
            modifier = Modifier.background(p.ink, RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 8.dp),
        )
    }
}
