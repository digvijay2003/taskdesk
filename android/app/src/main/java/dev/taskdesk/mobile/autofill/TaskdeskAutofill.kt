package dev.taskdesk.mobile.autofill

import android.content.pm.PackageManager
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwMatch
import java.security.MessageDigest

/**
 * Dreamshift as the phone's autofill service (docs/passwords.md, "On the phone"). It answers from the phone's copy of
 * the vaults at once, without the network and without opening anything: the logins that fit the page (a known
 * browser's address) or the app (`androidapp://` in the login), plus "Pick a Dreamshift login". Each suggestion is
 * locked; choosing it opens FillActivity, which asks for the approval and only then opens the vault and fills. A
 * screen with a password field also offers to save what was typed (SaveActivity).
 */
class TaskdeskAutofill : AutofillService() {
    override fun onFillRequest(request: FillRequest, cancellationSignal: CancellationSignal, callback: FillCallback) {
        val structure = request.fillContexts.lastOrNull()?.structure ?: return callback.onSuccess(null)
        val f = trusted(Fields.parse(structure))
        // Never into Dreamshift itself, and nothing without fields or without vaults this phone can open.
        if (!f.fillable || f.pkg == packageName || !Passwords.usable()) return callback.onSuccess(null)
        Passwords.load(this)
        val vaults = Passwords.list.value?.vaults.orEmpty()
        if (vaults.isEmpty()) return callback.onSuccess(null)
        val domain = PwMatch.trustedDomain(f.pkg, f.webDomain)
        val target = domain ?: FillActivity.appLabel(this, f.pkg)
        val r = FillResponse.Builder()
        // Offer to save what is typed into a password field (a vault's public key is enough to seal it).
        if (f.password.isNotEmpty()) {
            val save = SaveInfo.Builder(SaveInfo.SAVE_DATA_TYPE_PASSWORD or (if (f.username.isNotEmpty()) SaveInfo.SAVE_DATA_TYPE_USERNAME else 0), f.password.toTypedArray())
            if (f.username.isNotEmpty()) save.setOptionalIds(f.username.toTypedArray())
            r.setSaveInfo(save.build())
        }
        if (vaults.none { it.keep != null }) return callback.onSuccess(if (f.password.isNotEmpty()) r.build() else null)
        Passwords.matches(f.pkg, f.webDomain, 4).forEachIndexed { n, m ->
            @Suppress("DEPRECATION")
            val d = Dataset.Builder(FillActivity.row(this, m.item.title, listOfNotNull(m.item.user?.takeIf { it.isNotEmpty() }, m.vault.name).joinToString(" · ")))
            @Suppress("DEPRECATION") f.all.forEach { d.setValue(it, null) }
            d.setAuthentication(FillActivity.autofill(this, f, target, m, n).intentSender)
            r.addDataset(d.build())
        }
        @Suppress("DEPRECATION")
        val pick = Dataset.Builder(FillActivity.row(this, "Dreamshift", tr("Pick a login")))
        @Suppress("DEPRECATION") f.all.forEach { pick.setValue(it, null) }
        pick.setAuthentication(FillActivity.autofill(this, f, target, null, 99).intentSender)
        r.addDataset(pick.build())
        callback.onSuccess(r.build())
    }

    /**
     * The person tapped Save in the system's sheet: SaveActivity shows the login and the vault, asks for the approval,
     * seals the fields here and sends them (docs/passwords.md, "Saving from other apps"). Nothing is stored before that.
     */
    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        val screens = request.fillContexts.map { trusted(Fields.parse(it.structure)) }
        val last = screens.lastOrNull()
        val login = Fields.loginOf(screens.map { it.typedUser to it.typedPassword })
        if (last == null || login == null || last.pkg == packageName) return callback.onSuccess()
        callback.onSuccess(SaveActivity.autofill(this, last.pkg, last.webDomain, login.first, login.second).intentSender)
    }

    /**
     * The page's address only from a browser signed with its own key (PwMatch.signedBrowser): an app that took a
     * browser's package name keeps its fields, but no site's logins fit it and the approval names the app, not a site.
     */
    private fun trusted(f: Fields): Fields =
        if (f.webDomain == null || PwMatch.signedBrowser(f.pkg, certsOf(f.pkg), browsers)) f else f.copy(webDomain = null)

    private val browsers by lazy { PwMatch.browserCerts(PasskeyActivity.allowlist(this)) }

    /** The app's signing certificates as SHA-256 ("AB:CD:…"), empty when they cannot be read. */
    private fun certsOf(pkg: String?): List<String> = runCatching {
        val pm = packageManager
        val info = if (Build.VERSION.SDK_INT >= 33) pm.getPackageInfo(pkg!!, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
            else @Suppress("DEPRECATION") pm.getPackageInfo(pkg!!, PackageManager.GET_SIGNING_CERTIFICATES) // i18n-ignore: annotation
        val s = info.signingInfo ?: return emptyList()
        val sigs = if (s.hasMultipleSigners()) s.apkContentsSigners else s.signingCertificateHistory
        sigs.map { sig -> MessageDigest.getInstance("SHA-256").digest(sig.toByteArray()).joinToString(":") { "%02X".format(it) } }
    }.getOrDefault(emptyList())
}
