package dev.taskdesk.mobile.push

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * End-to-end sealed notifications through the Taskdesk push relay (server/pushrelay.ts, push-relay/), like
 * ios/Taskdesk/PushSeal.swift. The phone makes a random AES-256 key and gives it only to its own server (POST /api/push,
 * `key`). A server without the Firebase key of this app's project then seals the notification's data with it and sends
 * it through the relay as a data message with only `e`; Google and the relay never see a title, a text or a task.
 * The key is kept like the pairing token: AES-GCM with an Android Keystore key, in a file without backup.
 */
object PushSeal {
    const val AAD = "taskdesk-push/v1"

    /** Opens a sealed blob (base64 of nonce 12 + ciphertext + tag 16) into the FCM data map the server sealed
     *  (server/fcm.ts fcmData: every value a string). null: not ours, damaged, or another key. */
    fun open(sealed: String, key: ByteArray): Map<String, String>? = runCatching {
        val raw = Base64.getDecoder().decode(sealed)
        if (raw.size < 12 + 16 || key.size != 32) return null
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, raw, 0, 12))
        c.updateAAD(AAD.toByteArray())
        val text = String(c.doFinal(raw, 12, raw.size - 12), Charsets.UTF_8)
        Json.parseToJsonElement(text).jsonObject.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.content?.let { k to it } }.toMap()
    }.getOrNull()

    /** The data of a message: a sealed one (`e`) opened with this phone's key, else as it came (a server that sends to
     *  Firebase itself). null: sealed, but this phone cannot open it (a key from before a new pairing). */
    fun dataOf(ctx: Context, data: Map<String, String>): Map<String, String>? {
        val e = data["e"] ?: return data
        val key = Key.read(ctx) ?: return null
        // `sid` (which server sent it) stays outside the sealed part (docs/multi-server-push.md).
        val opened = open(e, key) ?: return null
        val sid = data["sid"]
        return if (sid != null && opened["sid"] == null) opened + ("sid" to sid) else opened
    }

    /** This phone's key, base64 (made once; a new one after unpairing). */
    fun keyBase64(ctx: Context): String? = (Key.read(ctx) ?: Key.make(ctx))?.let { Base64.getEncoder().encodeToString(it) }

    fun forget(ctx: Context) = Key.clear(ctx)

    private object Key {
        private const val ALIAS = "taskdesk-push-key"
        private fun file(ctx: Context) = File(ctx.noBackupFilesDir, "push-key.bin")

        private fun wrapKey(): SecretKey {
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            gen.init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build(),
            )
            return gen.generateKey()
        }

        fun make(ctx: Context): ByteArray? = runCatching {
            val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, wrapKey())
            file(ctx).writeText(Base64.getEncoder().encodeToString(c.iv + c.doFinal(key)))
            key
        }.getOrNull()

        fun read(ctx: Context): ByteArray? = runCatching {
            val f = file(ctx)
            if (!f.exists()) return null
            val raw = Base64.getDecoder().decode(f.readText())
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, wrapKey(), GCMParameterSpec(128, raw, 0, 12))
            c.doFinal(raw, 12, raw.size - 12)
        }.getOrNull()

        fun clear(ctx: Context) {
            file(ctx).delete()
            runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS) }
        }
    }
}
