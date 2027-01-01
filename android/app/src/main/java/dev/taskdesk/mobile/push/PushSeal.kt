package dev.taskdesk.mobile.push

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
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
 * End-to-end sealed notifications through the Dreamshift push relay (server/pushrelay.ts, push-relay/), like
 * ios/Dreamshift/PushSeal.swift. The phone makes a random AES-256 key for each saved server and gives it only to that
 * server (POST /api/push, `key`); a blob opens only as a notification of the server whose key opened it, so one server
 * cannot make notifications of another. A server without the Firebase key of this app's project then seals the notification's data with it and sends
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

    /** The data of a message: a sealed one (`e`) opened with the saved servers' keys, as a notification of the server
     *  whose key opened it (`open` below), else as it came (a server that sends to Firebase itself). null: sealed, but
     *  no key of this phone opens it for a server (a key from before a new pairing, or one server naming another). */
    fun dataOf(ctx: Context, data: Map<String, String>): Map<String, String>? {
        val e = data["e"] ?: return data
        val keys = dev.taskdesk.mobile.SavedServers.list(ctx).mapNotNull { s -> Key.read(ctx, own(s.id))?.let { s.id to it } }.toMap()
        // The `sid` outside the sealed part is not trusted: the key that opens the blob says whose it is.
        return open(e, keys, Key.read(ctx, SHARED), oldServers(ctx))
    }

    // COMPAT-UNTIL 2027-07-12: older servers whose pushes name no `sid` (or use the shared key)
    /**
     * The payload of a blob, as a notification of the server whose key opened it: a blob that names another server
     * (`sid`) is refused, one without `sid` (an older server) gets that server's. The key every server got before
     * (`shared`) opens only for the servers in `oldServers` (nil: the move to own keys has not started, as before).
     * The same rule as the iPhone's `PushSeal.open(_:keys:shared:oldServers:)`.
     */
    fun open(sealed: String, keys: Map<String, ByteArray>, shared: ByteArray?, oldServers: List<String>?): Map<String, String>? {
        for ((sid, k) in keys) {
            val p = open(sealed, k) ?: continue
            val named = p["sid"].orEmpty()
            if (named.isEmpty()) return p + ("sid" to sid)
            return if (named == sid) p else null
        }
        val p = shared?.let { open(sealed, it) } ?: return null
        val old = oldServers ?: return p
        val named = p["sid"].orEmpty()
        if (named.isEmpty()) return if (old.size == 1) p + ("sid" to old[0]) else null
        return if (named in old) p else null
    }

    /** Before each server had its own key, every server got this one (`push-key.bin`). */
    private const val SHARED = "push-key.bin"
    private fun own(sid: String) = "push-key-" + java.security.MessageDigest.getInstance("SHA-256").digest(sid.toByteArray()).joinToString("") { "%02x".format(it) } + ".bin"
    private fun oldFile(ctx: Context) = File(ctx.noBackupFilesDir, "push-key-old-servers.json")

    /** The servers that may still seal with the shared key; nil: the move has not started (no own key made yet). */
    private fun oldServers(ctx: Context): List<String>? {
        if (!Key.exists(ctx, SHARED)) return emptyList()
        val f = oldFile(ctx)
        if (!f.exists()) return null
        return runCatching { Json.parseToJsonElement(f.readText()).jsonArray.map { it.jsonPrimitive.content } }.getOrDefault(emptyList())
    }

    private fun setOldServers(ctx: Context, ids: List<String>) {
        if (ids.isEmpty()) { Key.delete(ctx, SHARED); oldFile(ctx).delete() }
        else oldFile(ctx).writeText(JsonArray(ids.map { JsonPrimitive(it) }).toString())
    }

    /** This server's own key, base64 (made on first use; Push.send gives it only to that server). */
    @Synchronized fun keyBase64(ctx: Context, sid: String): String? {
        Key.read(ctx, own(sid))?.let { return Base64.getEncoder().encodeToString(it) }
        // The first own key: the servers that have the shared key may seal with it until each is told its own (`told`).
        if (Key.exists(ctx, SHARED) && !oldFile(ctx).exists()) setOldServers(ctx, dev.taskdesk.mobile.SavedServers.list(ctx).map { it.id }.ifEmpty { listOf(sid) })
        return Key.make(ctx, own(sid))?.let { Base64.getEncoder().encodeToString(it) }
    }

    /** The server took its own key (Push.send): the shared key no longer opens its notifications. */
    @Synchronized fun told(ctx: Context, sid: String) {
        val f = oldFile(ctx)
        if (!f.exists()) return
        setOldServers(ctx, (oldServers(ctx) ?: return) - sid)
    }

    /** A server was removed: its key goes (a later pairing with it gets a new one). */
    @Synchronized fun forget(ctx: Context, sid: String) { Key.delete(ctx, own(sid)); told(ctx, sid) }

    /** Unpaired from the last server: every key goes. */
    @Synchronized fun forget(ctx: Context) {
        ctx.noBackupFilesDir.listFiles { f -> f.name.startsWith("push-key") }?.forEach { it.delete() }
        Key.clear()
    }

    private object Key {
        private const val ALIAS = "taskdesk-push-key"
        private fun file(ctx: Context, name: String) = File(ctx.noBackupFilesDir, name)

        fun exists(ctx: Context, name: String) = file(ctx, name).exists()
        fun delete(ctx: Context, name: String) { file(ctx, name).delete() }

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

        fun make(ctx: Context, name: String): ByteArray? = runCatching {
            val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, wrapKey())
            file(ctx, name).writeText(Base64.getEncoder().encodeToString(c.iv + c.doFinal(key)))
            key
        }.getOrNull()

        fun read(ctx: Context, name: String): ByteArray? = runCatching {
            val f = file(ctx, name)
            if (!f.exists()) return null
            val raw = Base64.getDecoder().decode(f.readText())
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, wrapKey(), GCMParameterSpec(128, raw, 0, 12))
            c.doFinal(raw, 12, raw.size - 12)
        }.getOrNull()?.takeIf { it.size == 32 }

        fun clear() { runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS) } }
    }
}
