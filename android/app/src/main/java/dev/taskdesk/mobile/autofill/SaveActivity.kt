package dev.taskdesk.mobile.autofill

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CreatePasswordResponse
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.provider.PendingIntentHandler
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.secure.Auth
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.secure.Cancelled
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.SkeletonRows
import dev.taskdesk.mobile.ui.DreamshiftTheme
import dev.taskdesk.mobile.ui.busy
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwItem
import dev.taskdesk.mobile.vault.PwKeys
import dev.taskdesk.mobile.vault.PwLevel
import dev.taskdesk.mobile.vault.PwMatch
import dev.taskdesk.mobile.vault.PwSave
import dev.taskdesk.mobile.vault.PwVault
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Saving a login from another app into a Dreamshift vault (docs/passwords.md, "Saving from other apps"): the autofill
 * service's save (the person tapped Save in the system's sheet) and Credential Manager's create (an app saves a
 * password) open it. It shows the login, the site or app and the vault; Save asks for the approval (fingerprint, face
 * or screen lock), and only then are the fields sealed here to the vault's public key and sent
 * (POST /api/vault/passwords/item). A vault this phone can open is opened for that moment, so a login already there
 * gets the new password instead of a copy. While the server is out of reach the sealed save waits on the phone.
 */
class SaveActivity : ComponentActivity() {
    companion object {
        private const val MODE = "mode"
        private const val PKG = "pkg"
        private const val DOMAIN = "domain"
        private const val USER = "user"
        private const val PASS = "pass"
        private const val VAULT = "vault"
        private const val AUTOFILL = "autofill"
        private const val CREDENTIAL = "credential"

        /** The autofill save: what the screen held when the person tapped Save. */
        fun autofill(ctx: Context, pkg: String?, domain: String?, user: String, password: String): PendingIntent =
            PendingIntent.getActivity(ctx, 3000, Intent(ctx, SaveActivity::class.java).putExtra(MODE, AUTOFILL).putExtra(PKG, pkg).putExtra(DOMAIN, domain).putExtra(USER, user).putExtra(PASS, password),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_ONE_SHOT)

        // The system adds the create request to the intent: it must be mutable.
        fun credential(ctx: Context, vault: String, code: Int): PendingIntent =
            PendingIntent.getActivity(ctx, 4000 + code, Intent(ctx, SaveActivity::class.java).putExtra(MODE, CREDENTIAL).putExtra(VAULT, vault),
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private val mode get() = intent.getStringExtra(MODE) ?: AUTOFILL
    private var pkg: String? = null
    private var domain: String? = null
    private var user = ""
    private var password = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Runs outside MainActivity (autofill, Credential Manager): the language is loaded by DreamshiftApp, this only covers a miss.
        if (I18n.german.isEmpty()) I18n.init(this)
        window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)
        Auth.attach(this)
        Passwords.load(this)
        if (mode == CREDENTIAL && Build.VERSION.SDK_INT >= 34) {
            val req = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent)
            val pw = req?.callingRequest as? CreatePasswordRequest
            if (req == null || pw == null) return cancel()
            pkg = req.callingAppInfo.packageName
            user = pw.id
            password = pw.password
        } else {
            pkg = intent.getStringExtra(PKG)
            domain = intent.getStringExtra(DOMAIN)
            user = intent.getStringExtra(USER).orEmpty()
            password = intent.getStringExtra(PASS).orEmpty()
        }
        if (password.isEmpty()) return cancel()
        setContent { DreamshiftTheme { SaveScreen() } }
    }

    override fun onResume() { super.onResume(); Auth.attach(this) }
    override fun onDestroy() { Auth.detach(this); super.onDestroy() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { cancel() }

    private fun cancel() {
        if (mode == CREDENTIAL && Build.VERSION.SDK_INT >= 34) {
            val r = Intent()
            PendingIntentHandler.setCreateCredentialException(r, CreateCredentialCancellationException("Cancelled."))  // i18n-ignore: to the calling app
            setResult(RESULT_CANCELED, r)
        } else setResult(RESULT_CANCELED)
        finish()
    }

    private fun done(message: String) {
        val r = Intent()
        if (mode == CREDENTIAL && Build.VERSION.SDK_INT >= 34) PendingIntentHandler.setCreateCredentialResponse(r, CreatePasswordResponse())
        setResult(RESULT_OK, r)
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
        finish()
    }

    /** The approval, then the sealed save. A vault this phone opens is checked for the same login first. */
    private suspend fun save(v: PwVault, title: String, url: String?, username: String) {
        val list = Passwords.list.value ?: throw IllegalStateException(tr("The vaults are not loaded yet."))
        val what = tr("Save {what}", "what" to title.ifBlank { username }.ifBlank { tr("this login") })
        var existing: PwItem? = null
        if (v.keep != null) {
            val key = Passwords.unlock(listOf(v.slug), what, tr("to {vault}", "vault" to v.name), holdMs = 0).getValue(v.slug)
            val items = Passwords.items.value[v.slug]?.items.orEmpty()
            existing = PwSave.existing(items, pkg, domain, username) { it.fields["username"]?.let { s -> runCatching { PwKeys.openField(key, v.publicKey, it.id, "username", s) }.getOrNull() } }
            val same = existing?.fields?.get("password")?.let { s -> runCatching { PwKeys.openField(key, v.publicKey, existing!!.id, "password", s) }.getOrNull() }
            if (same == password) return done(tr("Already saved in {vault}", "vault" to v.name))
        } else Auth.confirm(what, tr("to {vault}", "vault" to v.name))
        val body = PwSave.body(list.person, v, title, url, username, password, existing)
        val waits = Passwords.sendSave(this, Passwords.api(this), body)
        done(when {
            waits -> tr("Saved on this phone. It goes to {vault} when your Dreamshift answers.", "vault" to v.name)
            existing != null -> tr("Password changed in {vault}", "vault" to v.name)
            else -> tr("Saved to {vault}", "vault" to v.name)
        })
    }

    @Composable
    private fun SaveScreen() {
        val p = LocalPalette.current
        val scope = rememberCoroutineScope()
        val list by Passwords.list.collectAsState()
        val items by Passwords.items.collectAsState()
        val vaults = list?.vaults.orEmpty()
        val target = PwMatch.trustedDomain(pkg, domain) ?: FillActivity.appLabel(this, pkg)
        var chosen by remember { mutableStateOf(intent.getStringExtra(VAULT)) }
        var title by remember { mutableStateOf(PwMatch.trustedDomain(pkg, domain) ?: if (pkg != null && pkg !in PwMatch.BROWSERS) FillActivity.appLabel(this, pkg) else "") }
        var url by remember { mutableStateOf(PwSave.urlFor(pkg, domain).orEmpty()) }
        var username by remember { mutableStateOf(user) }
        var show by remember { mutableStateOf(false) }
        var busy by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf<String?>(null) }
        // The newest vaults first (a login saved elsewhere since), then the suggestion.
        // Until that answer (or 4 s), no vaults means "still loading", not "none".
        var refreshing by remember { mutableStateOf(true) }
        LaunchedEffect(Unit) {
            Passwords.api(this@SaveActivity)?.let { a -> withTimeoutOrNull(4_000) { runCatching { Passwords.refresh(this@SaveActivity, a) } } }
            refreshing = false
        }
        if (chosen == null || vaults.none { it.slug == chosen }) chosen = PwSave.suggestedVault(vaults, items, pkg, domain)?.slug
        val vault = vaults.firstOrNull { it.slug == chosen }
        val appUrl = url.startsWith("androidapp://")
        Column(Modifier.fillMaxSize().background(p.bg).safeDrawingPadding().padding(16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(tr("Save to Dreamshift"), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleLarge)
                    Text(tr("A login for {target}", "target" to target), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted)
                }
                TextButton(onClick = ::cancel) { Text(tr("Not now")) }
            }
            error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodyMedium) }
            if (!Passwords.usable()) { Text(tr("Open Dreamshift › Settings › Passwords and keys and set up website logins first."), color = p.inkMuted); return@Column }
            if (vaults.isEmpty() && refreshing) { SkeletonRows(3); return@Column }
            if (vaults.isEmpty()) { Text(tr("No Dreamshift vaults on this phone yet. Open Dreamshift › Settings › Passwords and keys once while your server is reachable."), color = p.inkMuted); return@Column }
            OutlinedTextField(title, { title = it }, singleLine = true, label = { Text(tr("Title")) }, modifier = Modifier.fillMaxWidth())
            // An app's address is fixed (it is how the fill finds the app again); a page's can be corrected.
            OutlinedTextField(url, { url = it }, singleLine = true, enabled = !appUrl, label = { Text(if (appUrl) tr("App") else tr("Website")) }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(username, { username = it }, singleLine = true, label = { Text(tr("Username")) }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(password, {}, readOnly = true, singleLine = true, label = { Text(tr("Password")) },
                visualTransformation = if (show) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = { TextButton(onClick = { show = !show }) { Text(if (show) tr("Hide") else tr("Show")) } }, modifier = Modifier.fillMaxWidth())
            Text(tr("Vault"), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
            vaults.forEach { v ->
                Row(Modifier.fillMaxWidth().clickable { chosen = v.slug }, verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected = v.slug == chosen, onClick = { chosen = v.slug })
                    Column {
                        Text(v.name)
                        Text(PwLevel.label(v.level), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                }
            }
            if (vault != null && vault.keep == null) Text(tr("This vault does not open on this phone, so the login is added as a new one even if the vault has it already."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            Button(enabled = vault != null && !busy, onClick = {
                val v = vault ?: return@Button
                busy = true; error = null
                scope.launch {
                    try { save(v, title, url.trim().ifEmpty { null }, username) }
                    catch (_: Cancelled) { busy = false }
                    catch (e: Exception) { error = e.message ?: tr("Failed."); busy = false }
                }
            }, modifier = Modifier.fillMaxWidth()) { Text(tr("Save"), Modifier.busy(busy)) }
        }
    }
}
