package dev.taskdesk.mobile.setup

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The three records "Create my server" asks the app to keep (`persist` of electron/phonesetup.cjs, docs/phone-setup.md):
 * `pending` (request id, provider, the setup token; never the provider token), `setup` (the setup being watched) and
 * `created` (servers made and not joined yet). Each is JSON text, AES-GCM with a Keystore key of its own that never
 * leaves the phone, in the app's no-backup files. They hold a setup token, so no plain preferences. No approval is
 * needed to read them: the watch goes on when the app opens again.
 */
object SetupRecords {
    val KEYS = listOf("pending", "setup", "created")
    private const val ALIAS = "taskdesk-phonesetup"
    private fun dir(ctx: Context) = File(ctx.noBackupFilesDir, "phonesetup").apply { mkdirs() }
    private fun file(ctx: Context, key: String): File {
        require(key in KEYS)
        return File(dir(ctx), "$key.bin")
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        fun make(strongBox: Boolean): SecretKey {
            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            gen.init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setIsStrongBoxBacked(strongBox)
                    .build(),
            )
            return gen.generateKey()
        }
        return runCatching { make(true) }.getOrElse { make(false) }
    }

    /** The record's JSON text, or null (none, or it cannot be opened any more). */
    fun read(ctx: Context, key: String): String? = runCatching {
        val f = file(ctx, key)
        if (!f.exists()) return null
        val raw = Base64.decode(f.readText(), Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw.copyOfRange(0, 12)))
        c.updateAAD(key.toByteArray())
        String(c.doFinal(raw.copyOfRange(12, raw.size)))
    }.getOrNull()

    /** Saves the record; null (or JSON null) removes it. */
    fun write(ctx: Context, key: String, json: String?) {
        val f = file(ctx, key)
        if (json == null || json == "null") { f.delete(); return }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        c.updateAAD(key.toByteArray())
        val out = c.iv + c.doFinal(json.toByteArray())
        val tmp = File(f.parentFile, "$key.tmp")
        tmp.writeText(Base64.encodeToString(out, Base64.NO_WRAP))
        tmp.renameTo(f)
    }

    /** A setup is being watched (its record is there). */
    fun hasSetup(ctx: Context): Boolean = file(ctx, "setup").exists()
}
