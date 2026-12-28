package dev.taskdesk.mobile.autofill

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.annotation.RequiresApi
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
import androidx.compose.ui.unit.dp
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.provider.CallingAppInfo
import androidx.credentials.provider.PendingIntentHandler
import dev.taskdesk.mobile.R
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.secure.Auth
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.secure.Cancelled
import dev.taskdesk.mobile.secure.Crypto
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.SkeletonRows
import dev.taskdesk.mobile.ui.DreamshiftTheme
import dev.taskdesk.mobile.vault.PasskeyRequest
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwLevel
import dev.taskdesk.mobile.vault.PwPasskeySave
import dev.taskdesk.mobile.vault.PwRef
import dev.taskdesk.mobile.vault.WebAuthn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.net.HttpURLConnection
import java.net.URL

/**
 * Passkeys from Dreamshift's vaults in other apps and browsers (docs/passwords.md "Passkeys"; Credential Manager,
 * Android 14+). TaskdeskCredentials' entries open it: a sign-in with one passkey (or the site's list), or "Save to
 * <vault>" for a new passkey. First it checks who asks: a browser on Google's list of privileged browsers names the
 * page (its origin must fit the site), any other app must be allowed by the site's Digital Asset Links. Then the
 * approval (fingerprint, face or screen lock): a sign-in opens the vault's key for that moment and signs here; a new
 * passkey is made here and sealed to the vault's key before it goes to the server (or waits on the phone).
 */
@RequiresApi(34)
class PasskeyActivity : ComponentActivity() {
    companion object {
        private const val MODE = "mode"
        private const val VAULT = "vault"
        private const val ITEM = "item"
        private const val GET = "get"
        private const val CREATE = "create"

        // The system adds the request to the intent: it must be mutable.
        fun get(ctx: Context, ref: PwRef?, code: Int): PendingIntent =
            PendingIntent.getActivity(ctx, 5000 + code, Intent(ctx, PasskeyActivity::class.java).putExtra(MODE, GET).apply { ref?.let { putExtra(VAULT, it.vault.slug).putExtra(ITEM, it.item.id) } },
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        fun create(ctx: Context, vault: String, code: Int): PendingIntent =
            PendingIntent.getActivity(ctx, 6000 + code, Intent(ctx, PasskeyActivity::class.java).putExtra(MODE, CREATE).putExtra(VAULT, vault),
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /** The privileged browsers (gstatic.com/gpm-passkeys-privileged-apps/apps.json, the list Google Password Manager uses). */
        fun allowlist(ctx: Context): String = ctx.resources.openRawResource(R.raw.privileged_browsers).bufferedReader().use { it.readText() }

        /** The page a privileged browser names, or null for an app. Throws for a browser not on the list. */
        fun browserOrigin(ctx: Context, info: CallingAppInfo): String? =
            try { info.getOrigin(allowlist(ctx))?.trimEnd('/') } catch (_: Exception) { throw IllegalStateException(tr("{app} is not a browser Dreamshift trusts with passkeys.", "app" to FillActivity.appLabel(ctx, info.packageName))) }
    }

    private val mode get() = intent.getStringExtra(MODE) ?: GET
    private var info: CallingAppInfo? = null
    private var req: PasskeyRequest? = null
    private var clientDataHash: ByteArray? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Runs outside MainActivity (autofill, Credential Manager): the language is loaded by DreamshiftApp, this only covers a miss.
        if (I18n.german.isEmpty()) I18n.init(this)
        window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)
        Auth.attach(this)
        Passwords.load(this)
        try {
            if (mode == CREATE) {
                val r = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent) ?: return cancel()
                val pk = r.callingRequest as? CreatePublicKeyCredentialRequest ?: return cancel()
                info = r.callingAppInfo
                req = WebAuthn.parseRequest(pk.requestJson)
                clientDataHash = pk.clientDataHash
            } else {
                val r = PendingIntentHandler.retrieveProviderGetCredentialRequest(intent) ?: return cancel()
                val o = r.credentialOptions.filterIsInstance<GetPublicKeyCredentialOption>().firstOrNull() ?: return cancel()
                info = r.callingAppInfo
                val fallback = runCatching { browserOrigin(this, r.callingAppInfo) }.getOrNull()?.substringAfter("://")?.substringBefore('/')?.substringBefore(':')
                req = WebAuthn.parseRequest(o.requestJson, fallback)
                clientDataHash = o.clientDataHash
            }
        } catch (e: Exception) { return fail(e.message ?: tr("The request could not be read.")) }
        if (info?.packageName == packageName) return cancel()
        setContent { DreamshiftTheme { Screen() } }
    }

    override fun onResume() { super.onResume(); Auth.attach(this) }
    override fun onDestroy() { Auth.detach(this); super.onDestroy() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { cancel() }

    private fun cancel() {
        val r = Intent()
        if (mode == CREATE) PendingIntentHandler.setCreateCredentialException(r, CreateCredentialCancellationException("Cancelled."))  // i18n-ignore: to the calling app
        else PendingIntentHandler.setGetCredentialException(r, GetCredentialCancellationException("Cancelled."))  // i18n-ignore: to the calling app
        setResult(RESULT_CANCELED, r)
        finish()
    }

    private fun fail(message: String) {
        val r = Intent()
        if (mode == CREATE) PendingIntentHandler.setCreateCredentialException(r, CreateCredentialUnknownException(message))
        else PendingIntentHandler.setGetCredentialException(r, GetCredentialUnknownException(message))
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
        setResult(RESULT_OK, r)
        finish()
    }

    /** Who asks, as the origin of the client data: the browser's page, or this app's own origin when the site's
     *  Digital Asset Links allow it. Anything else is refused. */
    private suspend fun origin(info: CallingAppInfo, rpId: String): Pair<String, String?> {
        browserOrigin(this, info)?.let { o ->
            check(WebAuthn.originFits(o, rpId)) { tr("{origin} may not use passkeys of {site}.", "origin" to o, "site" to rpId) }
            return o to null
        }
        val cert = info.signingInfo.apkContentsSigners.firstOrNull()?.toByteArray() ?: error(tr("{app} is not signed.", "app" to FillActivity.appLabel(this, info.packageName)))
        val links = withContext(Dispatchers.IO) {
            withTimeoutOrNull(8_000) {
                runCatching {
                    val c = URL("https://$rpId/.well-known/assetlinks.json").openConnection() as HttpURLConnection
                    c.instanceFollowRedirects = false
                    c.connectTimeout = 6_000; c.readTimeout = 6_000
                    try { if (c.responseCode == 200) c.inputStream.use { String(it.readNBytes(256 * 1024)) } else null } finally { c.disconnect() }
                }.getOrNull()
            }
        }
        check(links != null && WebAuthn.assetLinksAllow(links, info.packageName, WebAuthn.fingerprint(cert))) {
            tr("{site} does not let {app} use its passkeys.", "site" to rpId, "app" to FillActivity.appLabel(this, info.packageName))
        }
        return WebAuthn.appOrigin(cert) to info.packageName
    }

    /** A sign-in: the approval, the vault's key for that moment, the signature. */
    private suspend fun signIn(slug: String, id: String) {
        val info = info ?: return
        val req = req ?: return
        val (origin, pkg) = origin(info, req.rpId)
        Passwords.api(this)?.let { a -> withTimeoutOrNull(4_000) { runCatching { Passwords.refresh(this@PasskeyActivity, a) } } }
        val item = Passwords.item(slug, id) ?: throw IllegalStateException(tr("This passkey is gone from the vault."))
        val v = Passwords.vault(slug) ?: throw IllegalStateException(tr("No such vault."))
        val key = Passwords.unlock(listOf(slug), tr("Sign in to {site}", "site" to req.rpId), tr("with your passkey from {vault}", "vault" to v.name), holdMs = 0).getValue(slug)
        val p = PwPasskeySave.open(key, v.publicKey, item)
        val client = WebAuthn.clientDataJSON("webauthn.get", req.challenge, origin, pkg)
        val (ad, sig) = WebAuthn.assert(p, req.rpId, clientDataHash ?: Crypto.sha256(client), req.allowed)
        val r = Intent()
        PendingIntentHandler.setGetCredentialResponse(r, GetCredentialResponse(PublicKeyCredential(WebAuthn.assertionJson(p, client, ad, sig))))
        setResult(RESULT_OK, r)
        finish()
    }

    /** A new passkey: the approval, a new key made here, sealed to the vault, the answer to the site. */
    private suspend fun register(slug: String) {
        val info = info ?: return
        val req = req ?: return
        check(req.algs.isEmpty() || -7 in req.algs) { tr("Dreamshift makes ES256 passkeys only, and this site does not take them.") }
        val (origin, pkg) = origin(info, req.rpId)
        val list = Passwords.list.value ?: throw IllegalStateException(tr("The vaults are not loaded yet."))
        val v = Passwords.vault(slug) ?: throw IllegalStateException(tr("No such vault."))
        Auth.confirm(tr("Save a passkey for {site}", "site" to req.rpId), tr("to {vault}", "vault" to v.name))
        val (p, pub) = WebAuthn.make(req.rpId, req.userName, WebAuthn.unb64u(req.userId), req.userDisplayName)
        val (ad, att) = WebAuthn.register(p, pub)
        val client = WebAuthn.clientDataJSON("webauthn.create", req.challenge, origin, pkg)
        val body = PwPasskeySave.body(list.person, v, p)
        Passwords.addLocal(this, body)
        val waits = Passwords.sendSave(this, Passwords.api(this), body)
        val r = Intent()
        PendingIntentHandler.setCreateCredentialResponse(r, CreatePublicKeyCredentialResponse(WebAuthn.registrationJson(p, pub, client, ad, att)))
        setResult(RESULT_OK, r)
        Toast.makeText(this, if (waits) tr("Passkey saved on this phone. It goes to {vault} when your Dreamshift answers.", "vault" to v.name) else tr("Passkey saved to {vault}", "vault" to v.name), Toast.LENGTH_SHORT).show()
        finish()
    }

    @Composable
    private fun Screen() {
        val p = LocalPalette.current
        val scope = rememberCoroutineScope()
        val req = req ?: return
        val target = info?.let { i -> runCatching { browserOrigin(this, i) }.getOrNull()?.substringAfter("://") ?: FillActivity.appLabel(this, i.packageName) } ?: tr("this app")
        val given = intent.getStringExtra(ITEM)
        var busy by remember { mutableStateOf(mode == GET && given != null) }
        var error by remember { mutableStateOf<String?>(null) }
        val list by Passwords.list.collectAsState()
        val loaded by Passwords.items.collectAsState()
        var chosen by remember { mutableStateOf(intent.getStringExtra(VAULT)) }
        fun run(f: suspend () -> Unit) {
            busy = true; error = null
            scope.launch {
                try { f() }
                catch (_: Cancelled) { if (given != null) cancel() else busy = false }
                catch (e: Exception) { error = e.message ?: tr("Failed."); busy = false }
            }
        }
        // Until the server's copy came (or 4 s), an empty list means "still loading", not "none".
        var refreshing by remember { mutableStateOf(true) }
        LaunchedEffect(Unit) {
            val slug = intent.getStringExtra(VAULT)
            if (mode == GET && slug != null && given != null) run { signIn(slug, given) }
            else Passwords.api(this@PasskeyActivity)?.let { a -> withTimeoutOrNull(4_000) { runCatching { Passwords.refresh(this@PasskeyActivity, a) } } }
            refreshing = false
        }
        Column(Modifier.fillMaxSize().background(p.bg).safeDrawingPadding().padding(16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(if (mode == CREATE) tr("Save passkey") else tr("Sign in with a passkey"), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleLarge)
                    Text(tr("{site} · asked by {target}", "site" to req.rpId, "target" to target), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted)
                }
                TextButton(onClick = ::cancel) { Text(tr("Cancel")) }
            }
            error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodyMedium) }
            if (busy) { SkeletonRows(2); return@Column }
            if (!Passwords.usable()) { Text(tr("Open Dreamshift › Settings › Passwords and keys and set up website logins first."), color = p.inkMuted); return@Column }
            if (mode == CREATE) {
                val vaults = list?.vaults.orEmpty().filter { it.keep != null }
                if (vaults.isEmpty() && refreshing) { SkeletonRows(3); return@Column }
                if (vaults.isEmpty()) { Text(tr("No Dreamshift vault opens on this phone yet. Open Dreamshift › Settings › Passwords and keys once while your server is reachable."), color = p.inkMuted); return@Column }
                if (chosen == null || vaults.none { it.slug == chosen }) chosen = vaults.first().slug
                if (req.userName.isNotEmpty()) Text(tr("Account: {name}", "name" to req.userName))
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
                Text(tr("The passkey is made and sealed on this phone to the vault's key. Signing in with it asks for your approval each time. Agents never use it."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                Button(onClick = { chosen?.let { s -> run { register(s) } } }, modifier = Modifier.fillMaxWidth()) { Text(tr("Save")) }
            } else {
                val shown = remember(list, loaded, req.rpId) { Passwords.passkeys(req.rpId) }
                if (shown.isEmpty() && refreshing) SkeletonRows(2)
                else if (shown.isEmpty()) Text(tr("No Dreamshift passkey for {site} on this phone.", "site" to req.rpId), color = p.inkMuted)
                shown.forEach { r ->
                    Column(Modifier.fillMaxWidth().clickable { run { signIn(r.vault.slug, r.item.id) } }.padding(vertical = 10.dp)) {
                        Text(r.item.title, fontWeight = FontWeight.SemiBold)
                        Text(listOfNotNull(r.item.user?.takeIf { it.isNotEmpty() }, r.item.hosts.firstOrNull(), r.vault.name).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                }
            }
        }
    }
}
