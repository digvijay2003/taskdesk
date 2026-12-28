package dev.taskdesk.mobile.autofill

import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.secure.Auth
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.secure.Cancelled
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.SkeletonRows
import dev.taskdesk.mobile.ui.DreamshiftTheme
import dev.taskdesk.mobile.ui.busy
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwCode
import dev.taskdesk.mobile.vault.PwItem
import dev.taskdesk.mobile.vault.PwKeys
import dev.taskdesk.mobile.vault.PwVault
import dev.taskdesk.mobile.vault.Totp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Keeping a verification code (docs/passwords.md "Verification codes"): an otpauth://totp/… link (a site's QR code
 * scanned with the camera, a tapped link) opens it. The approval (fingerprint, face or screen lock) opens the vaults
 * this phone holds, the login the code belongs to comes first (PwCode.ranks), and the link is saved as that login's
 * `otp` field, sealed here to the vault's key. Autofill then fills the code (FillActivity).
 */
class AddCodeActivity : ComponentActivity() {
    private var code: PwCode? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Runs outside MainActivity (autofill, Credential Manager): the language is loaded by DreamshiftApp, this only covers a miss.
        if (I18n.german.isEmpty()) I18n.init(this)
        window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)
        Auth.attach(this)
        Passwords.load(this)
        code = intent?.dataString?.let(PwCode::parse)
        if (code == null) {
            Toast.makeText(this, tr("Not a code Dreamshift can keep: only time-based one-time codes (TOTP) work."), Toast.LENGTH_LONG).show()
            return finish()
        }
        setContent { DreamshiftTheme { Screen(code!!) } }
    }

    override fun onResume() { super.onResume(); Auth.attach(this) }
    override fun onDestroy() { Auth.detach(this); super.onDestroy() }

    @Composable
    private fun Screen(c: PwCode) {
        val p = LocalPalette.current
        val scope = rememberCoroutineScope()
        val list by Passwords.list.collectAsState()
        val items by Passwords.items.collectAsState()
        var keys by remember { mutableStateOf<Map<String, PwKeys.VaultKey>>(emptyMap()) }
        var chosen by remember { mutableStateOf("") }  // "<vault>/<item>" or "new:<vault>"
        var title by remember { mutableStateOf(c.issuer.ifEmpty { c.account }) }
        var busy by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf<String?>(null) }
        var now by remember { mutableStateOf(System.currentTimeMillis()) }
        // Until the server's copy came (or did not within 4 s), an empty vault list means "still loading", not "none".
        var refreshing by remember { mutableStateOf(true) }
        LaunchedEffect(Unit) {
            Passwords.api(this@AddCodeActivity)?.let { a -> withTimeoutOrNull(4_000) { runCatching { Passwords.refresh(this@AddCodeActivity, a) } } }
            refreshing = false
        }
        LaunchedEffect(Unit) { while (true) { delay(1_000); now = System.currentTimeMillis() } }
        val vaults = list?.vaults.orEmpty().filter { it.keep != null }
        val rows: List<Triple<PwVault, PwItem, String?>> = vaults.filter { keys.containsKey(it.slug) }.flatMap { v ->
            items[v.slug]?.items.orEmpty().filter { it.kind == "login" }.map { i ->
                Triple(v, i, i.fields["username"]?.let { s -> runCatching { PwKeys.openField(keys.getValue(v.slug), v.publicKey, i.id, "username", s) }.getOrNull() })
            }
        }
        val ranked = c.ranks(rows)
        val rest = rows.filter { r -> ranked.none { it.second.id == r.second.id } }.sortedBy { it.second.title.lowercase() }
        Column(Modifier.fillMaxSize().background(p.bg).safeDrawingPadding().padding(16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(tr("Verification code"), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleLarge)
                    Text(listOf(c.issuer, c.account).filter { it.isNotBlank() }.joinToString(" · ").ifEmpty { tr("Unknown site") }, style = MaterialTheme.typography.bodyMedium, color = p.inkMuted)
                }
                TextButton(onClick = ::finish) { Text(tr("Cancel")) }
            }
            Text(tr("Code now: {code}", "code" to runCatching { Totp.code(c.uri, now) }.getOrDefault("—")), fontFamily = FontFamily.Monospace)
            Text(tr("Saved into your vault, sealed on this phone. Dreamshift fills it like a password."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodyMedium) }
            if (!Passwords.usable()) { Text(tr("Open Dreamshift › Settings › Passwords and keys and set up website logins first."), color = p.inkMuted); return@Column }
            if (vaults.isEmpty() && refreshing) { SkeletonRows(3); return@Column }
            if (vaults.isEmpty()) { Text(tr("No Dreamshift vault opens on this phone yet. Open Dreamshift › Settings › Passwords and keys once while your server is reachable."), color = p.inkMuted); return@Column }
            if (keys.isEmpty()) {
                Button(onClick = {
                    scope.launch {
                        try {
                            keys = Passwords.unlock(vaults.map { it.slug }, tr("Add a verification code"), c.issuer.ifEmpty { c.account }, holdMs = 0)
                            error = null
                        } catch (_: Cancelled) {} catch (e: Exception) { error = e.message ?: tr("Failed.") }
                    }
                }, modifier = Modifier.fillMaxWidth()) { Text(tr("Open vaults")) }
                return@Column
            }
            if (chosen.isEmpty()) chosen = ranked.firstOrNull()?.let { "${it.first.slug}/${it.second.id}" } ?: "new:${vaults.first().slug}"
            Text(tr("Add to"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
            @Composable fun option(tag: String, head: String, sub: String) {
                Row(Modifier.fillMaxWidth().clickable { chosen = tag }, verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected = chosen == tag, onClick = { chosen = tag })
                    Column { Text(head); Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
                }
            }
            ranked.forEach { r -> option("${r.first.slug}/${r.second.id}", r.second.title, listOfNotNull(r.third?.takeIf { it.isNotBlank() }, r.first.name).joinToString(" · ")) }
            vaults.filter { keys.containsKey(it.slug) }.forEach { v -> option("new:${v.slug}", tr("New login"), tr("in {vault}", "vault" to v.name)) }
            if (chosen.startsWith("new:")) OutlinedTextField(title, { title = it }, singleLine = true, label = { Text(tr("Title")) }, modifier = Modifier.fillMaxWidth())
            rest.forEach { r -> option("${r.first.slug}/${r.second.id}", r.second.title, listOfNotNull(r.third?.takeIf { it.isNotBlank() }, r.first.name).joinToString(" · ")) }
            val target = rows.firstOrNull { "${it.first.slug}/${it.second.id}" == chosen }
            if (target?.second?.fields?.containsKey("otp") == true) Text(tr("This login has a code already; it is replaced."), style = MaterialTheme.typography.bodySmall, color = p.danger)
            Button(enabled = !busy, onClick = {
                val person = list?.person ?: return@Button
                val v = if (chosen.startsWith("new:")) vaults.firstOrNull { "new:${it.slug}" == chosen } else target?.first
                v ?: return@Button
                busy = true; error = null
                scope.launch {
                    try {
                        val waits = Passwords.sendSave(this@AddCodeActivity, Passwords.api(this@AddCodeActivity), c.body(person, v, title, target?.second))
                        Toast.makeText(this@AddCodeActivity, if (waits) tr("Saved on this phone. It goes to {vault} when your Dreamshift answers.", "vault" to v.name) else tr("Code saved to {vault}", "vault" to v.name), Toast.LENGTH_SHORT).show()
                        finish()
                    } catch (e: Exception) { error = e.message ?: tr("Failed."); busy = false }
                }
            }, modifier = Modifier.fillMaxWidth()) { Text(tr("Save"), Modifier.busy(busy)) }
        }
    }
}
