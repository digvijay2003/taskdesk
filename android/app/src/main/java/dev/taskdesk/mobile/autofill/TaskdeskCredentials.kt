package dev.taskdesk.mobile.autofill

import android.os.CancellationSignal
import android.os.OutcomeReceiver
import androidx.annotation.RequiresApi
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.provider.Action
import androidx.credentials.provider.BeginCreateCredentialRequest
import androidx.credentials.provider.BeginCreateCredentialResponse
import androidx.credentials.provider.BeginCreatePasswordCredentialRequest
import androidx.credentials.provider.BeginCreatePublicKeyCredentialRequest
import androidx.credentials.provider.BeginGetPublicKeyCredentialOption
import androidx.credentials.provider.PublicKeyCredentialEntry
import androidx.credentials.provider.CreateEntry
import androidx.credentials.provider.BeginGetCredentialRequest
import androidx.credentials.provider.BeginGetCredentialResponse
import androidx.credentials.provider.BeginGetPasswordOption
import androidx.credentials.provider.CredentialEntry
import androidx.credentials.provider.CredentialProviderService
import androidx.credentials.provider.PasswordCredentialEntry
import androidx.credentials.provider.ProviderClearCredentialStateRequest
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwLevel
import dev.taskdesk.mobile.vault.PwSave
import dev.taskdesk.mobile.vault.WebAuthn

/**
 * Dreamshift as a Credential Manager provider (Android 14+, docs/passwords.md "On the phone"): an app that asks the
 * system for a saved password gets the Dreamshift logins that name that app (`androidapp://<package>`) and "Pick a
 * login". Like autofill, an entry is locked until the person approves it in FillActivity. An app that saves a password
 * gets "Save to <vault>" entries (SaveActivity). Passkeys (docs/passwords.md "Passkeys"): a sign-in gets one entry per
 * Dreamshift passkey for the site, a new passkey "Save to <vault>"; both open PasskeyActivity.
 */
@RequiresApi(34)
class TaskdeskCredentials : CredentialProviderService() {
    override fun onBeginGetCredentialRequest(request: BeginGetCredentialRequest, cancellationSignal: CancellationSignal, callback: OutcomeReceiver<BeginGetCredentialResponse, GetCredentialException>) {
        Passwords.load(this)
        val options = request.beginGetCredentialOptions.filterIsInstance<BeginGetPasswordOption>()
        val passkeyOptions = request.beginGetCredentialOptions.filterIsInstance<BeginGetPublicKeyCredentialOption>()
        if ((options.isEmpty() && passkeyOptions.isEmpty()) || !Passwords.usable() || Passwords.list.value?.vaults.orEmpty().none { it.keep != null }) return callback.onResult(BeginGetCredentialResponse())
        val pkg = request.callingAppInfo?.packageName
        if (pkg == packageName) return callback.onResult(BeginGetCredentialResponse())
        val target = FillActivity.appLabel(this, pkg)
        val entries = mutableListOf<CredentialEntry>()
        // Passkeys: the site's own (by its rpId); who asks is checked when one is picked (PasskeyActivity).
        val host = request.callingAppInfo?.let { i -> runCatching { PasskeyActivity.browserOrigin(this, i) }.getOrNull() }?.substringAfter("://")?.substringBefore('/')?.substringBefore(':')
        passkeyOptions.forEach { o ->
            val rp = runCatching { WebAuthn.parseRequest(o.requestJson, host).rpId }.getOrNull() ?: return@forEach
            Passwords.passkeys(rp).take(5).forEachIndexed { n, r ->
                entries += PublicKeyCredentialEntry.Builder(this, r.item.user?.takeIf { it.isNotEmpty() } ?: r.item.title, PasskeyActivity.get(this, r, n), o)
                    .setDisplayName("${r.item.title} · ${r.vault.name}")
                    .build()
            }
        }
        if (options.isEmpty()) return callback.onResult(BeginGetCredentialResponse(entries))
        val fits = Passwords.matches(pkg, null, 5)
        options.forEach { o ->
            fits.forEachIndexed { n, m ->
                entries += PasswordCredentialEntry.Builder(this, m.item.user?.takeIf { it.isNotEmpty() } ?: m.item.title, FillActivity.credential(this, pkg, target, m, n), o)
                    .setDisplayName("${m.item.title} · ${m.vault.name}")
                    .build()
            }
        }
        callback.onResult(BeginGetCredentialResponse(entries, listOf(Action("Dreamshift", FillActivity.credential(this, pkg, target, null, 99), tr("Pick a login")))))
    }

    /**
     * An app saves a password (CreatePasswordRequest): one entry per vault ("Save to …"). Picking one opens
     * SaveActivity, which shows the login, asks for the approval and seals it here. A new passkey: "Save passkey to
     * <vault>" (PasskeyActivity).
     */
    override fun onBeginCreateCredentialRequest(request: BeginCreateCredentialRequest, cancellationSignal: CancellationSignal, callback: OutcomeReceiver<BeginCreateCredentialResponse, CreateCredentialException>) {
        Passwords.load(this)
        val pkg = request.callingAppInfo?.packageName
        val vaults = Passwords.list.value?.vaults.orEmpty()
        if (request is BeginCreatePublicKeyCredentialRequest) {
            // A new passkey goes only into a vault this phone opens (else it could not sign in with it here).
            val open = vaults.filter { it.keep != null }
            if (pkg == packageName || !Passwords.usable() || open.isEmpty()) return callback.onResult(BeginCreateCredentialResponse())
            return callback.onResult(BeginCreateCredentialResponse(open.take(5).mapIndexed { n, v ->
                CreateEntry.Builder(v.name, PasskeyActivity.create(this, v.slug, n)).setDescription(tr("Save passkey to Dreamshift · {level}", "level" to PwLevel.label(v.level))).build()
            }))
        }
        if (request !is BeginCreatePasswordCredentialRequest || pkg == packageName || !Passwords.usable() || vaults.isEmpty()) return callback.onResult(BeginCreateCredentialResponse())
        val first = PwSave.suggestedVault(vaults, Passwords.items.value, pkg, null)
        val entries = (listOfNotNull(first) + vaults.filter { it != first }).take(5).mapIndexed { n, v ->
            CreateEntry.Builder(v.name, SaveActivity.credential(this, v.slug, n)).setDescription(tr("Save to Dreamshift · {level}", "level" to PwLevel.label(v.level))).build()
        }
        callback.onResult(BeginCreateCredentialResponse(entries))
    }

    override fun onClearCredentialStateRequest(request: ProviderClearCredentialStateRequest, cancellationSignal: CancellationSignal, callback: OutcomeReceiver<Void?, ClearCredentialException>) =
        callback.onResult(null)
}
