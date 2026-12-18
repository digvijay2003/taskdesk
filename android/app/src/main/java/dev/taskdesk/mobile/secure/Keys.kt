package dev.taskdesk.mobile.secure

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import dev.taskdesk.mobile.tr
import java.io.File
import java.lang.ref.WeakReference
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine

class Cancelled : Exception(tr("Cancelled."))

/**
 * The phone's approval (the iPhone's Face ID, `LAContext`): the system's own prompt, a strong biometric or the screen
 * lock. Every protected key below needs it: they are bound to the user's authentication for [VALID_SECONDS] after the
 * prompt (Keystore time-bound keys), so one confirmation covers the few operations of one approval (sign the text and
 * open its sealed tokens), as one LAContext does on the iPhone. The app never uses a key without asking first.
 */
object Auth {
    /** How long one confirmation lets the keys work (a login approval opens a few tokens right after it). */
    const val VALID_SECONDS = 10

    private var activity: WeakReference<Activity>? = null
    fun attach(a: Activity) { activity = WeakReference(a) }
    fun detach(a: Activity) { if (activity?.get() === a) activity = null }

    /** The device has a screen lock (a key bound to the user cannot be made without one). */
    fun secure(ctx: Context): Boolean = ctx.getSystemService(KeyguardManager::class.java).isDeviceSecure

    /** Fingerprint or face, for the texts ("Approve with fingerprint or face", like the website). */
    const val NAME = "fingerprint or face"

    /** Shows the system prompt; true once the person confirmed. Throws [Cancelled] when they did not. */
    suspend fun confirm(title: String, subtitle: String, description: String? = null, crypto: java.security.Signature? = null): Boolean {
        val a = activity?.get() ?: throw IllegalStateException(tr("Open Dreamshift to approve."))
        if (!secure(a)) throw IllegalStateException(tr("Set a screen lock on this phone first: protected keys need it."))
        return suspendCancellableCoroutine { c ->
            val b = BiometricPrompt.Builder(a).setTitle(title.take(80)).setSubtitle(subtitle.take(120))
            description?.let { b.setDescription(it.take(1000)) }
            when {
                Build.VERSION.SDK_INT >= 30 -> b.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                Build.VERSION.SDK_INT == 29 -> @Suppress("DEPRECATION") b.setDeviceCredentialAllowed(true) // i18n-ignore: annotation
                else -> b.setNegativeButton(tr("Cancel"), a.mainExecutor) { _, _ -> if (c.isActive) c.resume(false) }
            }
            val cancel = CancellationSignal()
            c.invokeOnCancellation { cancel.cancel() }
            val cb = object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) { if (c.isActive) c.resume(true) }
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                    if (!c.isActive) return
                    // The person's own No (cancel, back, the negative button) stays silent; anything else says why.
                    val quiet = errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED || errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                    if (quiet) c.resume(false) else c.resumeWithException(IllegalStateException(errString?.toString()?.ifBlank { null } ?: tr("The phone could not ask for your approval ({code}).", "code" to errorCode)))
                }
            }
            // A signature bound to this very prompt (the computer guard key): the Keystore lets it sign once, only now.
            if (crypto != null) b.build().authenticate(BiometricPrompt.CryptoObject(crypto), cancel, a.mainExecutor, cb)
            else b.build().authenticate(cancel, a.mainExecutor, cb)
        }.also { if (!it) throw Cancelled() }
    }
}

/** The shared Keystore bits: a key bound to the screen lock and the approval, in StrongBox when the phone has one. */
private object Store {
    val ks: KeyStore get() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun bound(b: KeyGenParameterSpec.Builder): KeyGenParameterSpec.Builder {
        b.setUserAuthenticationRequired(true)
        if (Build.VERSION.SDK_INT >= 30) b.setUserAuthenticationParameters(Auth.VALID_SECONDS, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
        else @Suppress("DEPRECATION") b.setUserAuthenticationValidityDurationSeconds(Auth.VALID_SECONDS) // i18n-ignore: annotation
        // Only while the phone is unlocked (Keystore refuses the key on the lock screen).
        b.setUnlockedDeviceRequired(true)
        return b
    }

    /** StrongBox first; a phone without it (or without the algorithm in it) gets the TEE key. */
    fun <T> withStrongBox(make: (Boolean) -> T): T = try {
        make(true)
    } catch (e: StrongBoxUnavailableException) {
        make(false)
    } catch (e: java.security.ProviderException) {
        make(false)
    } catch (e: java.security.InvalidAlgorithmParameterException) {
        make(false)
    }
}

/**
 * The Mac guard key (ios MacGuardKey): P-256 in the Keystore, signs grants, revokes and unpairs (SHA256withECDSA, DER
 * signature) after the approval. Its public half is what the Mac trusts after a pairing.
 */
object GuardKey {
    private const val ALIAS = "taskdesk-mac-guard"

    fun existingPublicKey(): String? = runCatching {
        (Store.ks.getCertificate(ALIAS)?.publicKey as? ECPublicKey)?.let { Crypto.b64(Crypto.x963(it)) }
    }.getOrNull()

    /** The public key (x9.63, base64), made on first use. */
    fun publicKey(): String {
        existingPublicKey()?.let { return it }
        Store.withStrongBox { sb ->
            val g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
            val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setIsStrongBoxBacked(sb)
            if (PER_USE) {
                // Every signature needs its own prompt (timeout 0 + CryptoObject): unlocking the phone opens nothing.
                spec.setUserAuthenticationRequired(true)
                spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
                spec.setUnlockedDeviceRequired(true)
            } else Store.bound(spec) // Android 9 and 10: a per-use key would refuse the screen lock, so the 10 s window
            g.initialize(spec.build())
            g.generateKeyPair()
        }
        return existingPublicKey() ?: throw IllegalStateException(tr("The Keystore made no key."))
    }

    /** Android 11+: the key works for one operation per prompt. */
    private val PER_USE = Build.VERSION.SDK_INT >= 30

    private fun signer(): Signature {
        val k = Store.ks.getKey(ALIAS, null) as? PrivateKey ?: throw IllegalStateException(tr("This phone has no computer guard key."))
        return Signature.getInstance("SHA256withECDSA").apply { initSign(k) }
    }

    /** A signature to bind to the next prompt ([Auth.confirm]'s crypto); null on Android 9 and 10 (time-bound key). */
    fun prepare(): Signature? = if (PER_USE) signer() else null

    /** Signs exactly these bytes with the prompt's [prepare]d signature (once), DER, base64. */
    fun finish(s: Signature?, data: ByteArray): String =
        Crypto.b64((s ?: signer()).apply { update(data) }.sign())

    /** The prompt, then the signature it allowed: one approval, one signature. */
    suspend fun sign(text: String, title: String, subtitle: String, description: String? = null): String {
        val s = prepare()
        Auth.confirm(title, subtitle, description, s)
        return finish(s, text.toByteArray())
    }

    fun delete() { runCatching { Store.ks.deleteEntry(ALIAS) } }
}

/**
 * The website-logins key (ios LoginsKey): P-256 key agreement in the Keystore (Android 12 and newer). The on-request
 * vaults' tokens are sealed to it on the server (server/sealed.ts); only this phone opens them, after the approval.
 */
object LoginsKey {
    private const val ALIAS = "taskdesk-logins"
    val supported: Boolean get() = Build.VERSION.SDK_INT >= 31

    fun existing(): String? = runCatching {
        (Store.ks.getCertificate(ALIAS)?.publicKey as? ECPublicKey)?.let { Crypto.b64(Crypto.x963(it)) }
    }.getOrNull()

    /** Makes a new key (replacing an old one) and returns its public half. */
    fun make(): String {
        check(supported) { tr("Website logins on request need Android 12 or newer.") }
        runCatching { Store.ks.deleteEntry(ALIAS) }
        Store.withStrongBox { sb ->
            val g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
            g.initialize(Store.bound(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_AGREE_KEY)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setIsStrongBoxBacked(sb)).build())
            g.generateKeyPair()
        }
        return existing() ?: throw IllegalStateException(tr("The Keystore made no key."))
    }

    fun code(publicKey: String) = Crypto.keyCode(publicKey)

    /** Opens one sealed token for this purpose, person and vault: an on-request token only as [SealPurpose.RELEASE],
     *  this phone's own token only as [SealPurpose.KEEP]. Call it right after [Auth.confirm]. */
    fun open(s: Sealed, purpose: SealPurpose, person: String, vault: String, vaultName: String = vault): String {
        val mine = existing() ?: throw IllegalStateException(tr("Set up website logins on this phone first."))
        if (s.kid != Crypto.keyCode(mine)) throw IllegalStateException(otherKey(vaultName))
        val k = Store.ks.getKey(ALIAS, null) as? PrivateKey ?: throw IllegalStateException(tr("This phone has no logins key."))
        val plain = try {
            Crypto.open(s, mine, purpose, person, vault) { epk -> KeyAgreement.getInstance("ECDH", "AndroidKeyStore").apply { init(k); doPhase(epk, true) }.generateSecret() }
        } catch (e: javax.crypto.AEADBadTagException) {
            throw IllegalStateException(otherKey(vaultName))
        }
        return String(plain).also { plain.fill(0) }
    }

    fun otherKey(vault: String) = tr("“{vault}” is not handed to this phone yet: it still opens only on the phone it was set up with. Keep your computer on with Dreamshift running for a few minutes; it hands the vault over by itself. Then approve again. (A vault without a computer copy needs its setup again on this phone.)", "vault" to vault)
}

/**
 * Secrets that only the approval opens (the protected connectors' refresh tokens, ios VaultKeychain): AES-256-GCM
 * with a Keystore key bound to the approval, one file per account in the app's no-backup folder. Saving and reading
 * both need a fresh approval.
 */
object SecretStore {
    private const val ALIAS = "taskdesk-vault-secrets"
    private fun dir(ctx: Context) = File(ctx.noBackupFilesDir, "vault").apply { mkdirs() }
    private fun file(ctx: Context, name: String) = File(dir(ctx), Crypto.hex(Crypto.sha256(name.toByteArray())).take(32) + ".bin")

    private fun key(): SecretKey {
        (Store.ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return Store.withStrongBox { sb ->
            val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            g.init(Store.bound(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setIsStrongBoxBacked(sb)).build())
            g.generateKey()
        }
    }

    fun has(ctx: Context, name: String) = file(ctx, name).exists()

    /** Call right after [Auth.confirm]. */
    fun save(ctx: Context, name: String, secret: String) {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        c.updateAAD(name.toByteArray())
        val out = c.iv + c.doFinal(secret.toByteArray())
        file(ctx, name).writeText(Base64.encodeToString(out, Base64.NO_WRAP))
    }

    /** Call right after [Auth.confirm]. Null when there is none. */
    fun read(ctx: Context, name: String): String? {
        val f = file(ctx, name)
        if (!f.exists()) return null
        val raw = Base64.decode(f.readText(), Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw.copyOfRange(0, 12)))
        c.updateAAD(name.toByteArray())
        return String(c.doFinal(raw.copyOfRange(12, raw.size)))
    }

    fun delete(ctx: Context, name: String) { file(ctx, name).delete() }

    /** Unpair: every secret and the key go. */
    fun clear(ctx: Context) {
        dir(ctx).deleteRecursively()
        runCatching { Store.ks.deleteEntry(ALIAS) }
    }
}
