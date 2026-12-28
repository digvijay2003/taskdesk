package dev.taskdesk.mobile.autofill

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.service.autofill.Dataset
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.credentials.GetCredentialResponse
import androidx.credentials.PasswordCredential
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.provider.PendingIntentHandler
import dev.taskdesk.mobile.R
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.secure.Auth
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.secure.Cancelled
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.SkeletonRows
import dev.taskdesk.mobile.ui.DreamshiftTheme
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwMatch
import dev.taskdesk.mobile.vault.PwRef
import dev.taskdesk.mobile.vault.Totp
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The one screen behind every fill from Dreamshift's vaults in another app (docs/passwords.md, "On the phone"): the
 * autofill service's suggestions and the Credential Manager's entries open it, with one login (then it asks for the
 * approval at once) or without (then the person picks one from the list, which names the app or site). Every fill
 * asks for the fingerprint, face or screen lock; the vault's key is opened for that fill only, never kept.
 */
class FillActivity : ComponentActivity() {
    companion object {
        private const val MODE = "mode"
        private const val VAULT = "vault"
        private const val ITEM = "item"
        private const val PKG = "pkg"
        private const val DOMAIN = "domain"
        private const val TARGET = "target"
        private const val USER = "userIds"
        private const val PASS = "passIds"
        private const val OTP = "otpIds"
        private const val AUTOFILL = "autofill"
        private const val CREDENTIAL = "credential"

        private fun base(ctx: Context, mode: String, pkg: String?, domain: String?, target: String, ref: PwRef?) =
            Intent(ctx, FillActivity::class.java).putExtra(MODE, mode).putExtra(PKG, pkg).putExtra(DOMAIN, domain).putExtra(TARGET, target)
                .apply { ref?.let { putExtra(VAULT, it.vault.slug).putExtra(ITEM, it.item.id) } }

        // The system adds the request (the screen's structure, the credential request) to the intent: it must be mutable.
        private fun pending(ctx: Context, i: Intent, code: Int) =
            PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /** An autofill dataset's authentication: one login (`ref`) or the list (null). */
        fun autofill(ctx: Context, f: Fields, target: String, ref: PwRef?, code: Int): PendingIntent =
            pending(ctx, base(ctx, AUTOFILL, f.pkg, PwMatch.trustedDomain(f.pkg, f.webDomain), target, ref)
                .putParcelableArrayListExtra(USER, ArrayList(f.username)).putParcelableArrayListExtra(PASS, ArrayList(f.password)).putParcelableArrayListExtra(OTP, ArrayList(f.otp)), 1000 + code)

        /** A Credential Manager entry (one login) or its action (the list). */
        fun credential(ctx: Context, pkg: String?, target: String, ref: PwRef?, code: Int): PendingIntent =
            pending(ctx, base(ctx, CREDENTIAL, pkg, null, target, ref), 2000 + code)

        /** The name of the app being filled, for the list and the approval. */
        fun appLabel(ctx: Context, pkg: String?): String {
            pkg ?: return tr("this app")
            val pm = ctx.packageManager
            return runCatching {
                val info = if (Build.VERSION.SDK_INT >= 33) pm.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0)) else @Suppress("DEPRECATION") pm.getApplicationInfo(pkg, 0)  // i18n-ignore: annotation
                pm.getApplicationLabel(info).toString()
            }.getOrNull() ?: pkg
        }

        /** The look of a suggestion in the autofill list. */
        fun row(ctx: Context, title: String, subtitle: String): RemoteViews = RemoteViews(ctx.packageName, R.layout.autofill_item).apply {
            setTextViewText(R.id.autofill_title, title)
            setTextViewText(R.id.autofill_subtitle, subtitle)
        }
    }

    private val mode get() = intent.getStringExtra(MODE) ?: AUTOFILL
    private val pkg get() = intent.getStringExtra(PKG)
    private val domain get() = intent.getStringExtra(DOMAIN)
    private val target get() = intent.getStringExtra(TARGET) ?: tr("this app")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Runs outside MainActivity (autofill, Credential Manager): the language is loaded by DreamshiftApp, this only covers a miss.
        if (I18n.german.isEmpty()) I18n.init(this)
        // Logins on screen: no screenshots, no recents preview (like the Protected pages).
        window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)
        Auth.attach(this)
        Passwords.load(this)
        val vault = intent.getStringExtra(VAULT)
        val item = intent.getStringExtra(ITEM)
        setContent { DreamshiftTheme { FillScreen(vault, item) } }
    }

    override fun onResume() { super.onResume(); Auth.attach(this) }
    override fun onDestroy() { Auth.detach(this); super.onDestroy() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { cancel() }

    private fun cancel() {
        if (mode == CREDENTIAL && Build.VERSION.SDK_INT >= 34) {
            val r = Intent()
            PendingIntentHandler.setGetCredentialException(r, GetCredentialCancellationException("Cancelled."))  // i18n-ignore: to the calling app
            setResult(RESULT_CANCELED, r)
        } else setResult(RESULT_CANCELED)
        finish()
    }

    /** The approval, then the login's fields to the app (a fresh copy of the vault first when the server answers). */
    private suspend fun fill(slug: String, id: String) {
        Passwords.api(this)?.let { a -> withTimeoutOrNull(4_000) { runCatching { Passwords.refreshVault(this@FillActivity, a, slug) } } }
        val item = Passwords.item(slug, id) ?: throw IllegalStateException(tr("This login is gone from the vault."))
        val key = Passwords.unlock(listOf(slug), tr("Fill {title}", "title" to item.title), tr("into {target}", "target" to target), holdMs = 0)[slug]
        val s = Passwords.secrets(slug, item, key)
        if (s.username.isNullOrEmpty() && s.password.isNullOrEmpty()) throw IllegalStateException(tr("{title} has no username or password.", "title" to item.title))
        val result = Intent()
        if (mode == CREDENTIAL) {
            check(Build.VERSION.SDK_INT >= 34) { tr("Needs Android 14.") }
            if (s.password.isNullOrEmpty()) throw IllegalStateException(tr("{title} has no password.", "title" to item.title))
            PendingIntentHandler.setGetCredentialResponse(result, GetCredentialResponse(PasswordCredential(s.username?.takeIf { it.isNotEmpty() } ?: item.title, s.password)))
        } else {
            @Suppress("DEPRECATION")
            val b = Dataset.Builder(row(this, item.title, s.username ?: item.hosts.firstOrNull().orEmpty()))
            var any = false
            fun put(ids: List<AutofillId>?, v: String?) { if (v.isNullOrEmpty()) return; ids.orEmpty().forEach { @Suppress("DEPRECATION") b.setValue(it, AutofillValue.forText(v)); any = true } }  // i18n-ignore: annotation
            put(ids(USER), s.username)
            put(ids(PASS), s.password)
            put(ids(OTP), s.otp?.let { runCatching { Totp.code(it) }.getOrNull() })
            if (!any) throw IllegalStateException(tr("Nothing of {title} fits these fields.", "title" to item.title))
            result.putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, b.build())
        }
        setResult(RESULT_OK, result)
        finish()
    }

    private fun ids(k: String): List<AutofillId>? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(k, AutofillId::class.java) else @Suppress("DEPRECATION") intent.getParcelableArrayListExtra(k)  // i18n-ignore: annotation

    @Composable
    private fun FillScreen(vault: String?, item: String?) {
        val p = LocalPalette.current
        val scope = rememberCoroutineScope()
        var busy by remember { mutableStateOf(vault != null) }
        var error by remember { mutableStateOf<String?>(null) }
        var query by remember { mutableStateOf("") }
        val list by Passwords.list.collectAsState()
        val loaded by Passwords.items.collectAsState()
        fun go(slug: String, id: String) {
            busy = true; error = null
            scope.launch {
                try { fill(slug, id) }
                catch (_: Cancelled) { if (vault != null) cancel() else busy = false }
                catch (e: Exception) { error = e.message ?: tr("Failed."); busy = false }
            }
        }
        // Until the server's copy came, an empty list means "still loading", not "no logins".
        var refreshing by remember { mutableStateOf(vault == null || item == null) }
        LaunchedEffect(Unit) {
            if (vault != null && item != null) go(vault, item)
            // The list: the newest copy from the server behind the cached one.
            else Passwords.api(this@FillActivity)?.let { a -> runCatching { Passwords.refresh(this@FillActivity, a) } }
            refreshing = false
        }
        val all = remember(list, loaded, pkg, domain) { Passwords.logins(pkg, domain) }
        val q = query.trim().lowercase()
        val shown = if (q.isEmpty()) all else all.filter { r -> r.item.title.lowercase().contains(q) || r.item.hosts.any { it.contains(q) } || (r.item.user ?: "").lowercase().contains(q) }
        Column(Modifier.fillMaxSize().background(p.bg).safeDrawingPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Dreamshift", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleLarge)
                    Text(tr("Fill a login into {target}", "target" to target), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted)
                }
                TextButton(onClick = ::cancel) { Text(tr("Cancel")) }
            }
            error?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodyMedium) }
            if (busy) { SkeletonRows(2); return@Column }
            if (!Passwords.usable()) { Text(tr("Open Dreamshift › Settings › Passwords and keys and set up website logins first."), color = p.inkMuted); return@Column }
            OutlinedTextField(query, { query = it }, singleLine = true, label = { Text(tr("Search")) }, modifier = Modifier.fillMaxWidth())
            if (all.isEmpty() && refreshing) SkeletonRows(3)
            else if (all.isEmpty()) Text(tr("No Dreamshift logins on this phone yet. Open Dreamshift › Settings › Passwords and keys once while your server is reachable."), color = p.inkMuted)
            if (domain == null && pkg != null) Text(tr("Pick only a login that belongs to {target}: Dreamshift cannot check which site an app is for.", "target" to target), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
            LazyColumn(Modifier.fillMaxSize()) {
                items(shown, key = { it.vault.slug + "/" + it.item.id }) { r ->
                    Column(Modifier.fillMaxWidth().clickable { go(r.vault.slug, r.item.id) }.padding(vertical = 10.dp)) {
                        Text(r.item.title + if (r.score > 0) "  ·  " + tr("fits") else "", fontWeight = if (r.score > 0) FontWeight.SemiBold else null)
                        Text(listOfNotNull(r.item.user?.takeIf { it.isNotEmpty() }, r.item.hosts.firstOrNull(), r.vault.name).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                }
            }
        }
    }
}
