package dev.taskdesk.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.File
import java.net.URI
import java.net.URLDecoder
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Host, port and token of the phone listener (server/mobile.ts), like `Pairing` in ios/Taskdesk/API.swift. Host and
 * port live in the app's preferences; the token only in a file encrypted with an Android Keystore key that never
 * leaves the phone (no backup: data_extraction_rules.xml).
 */
data class Pairing(val host: String, val port: Int, val token: String, val mesh: MeshLink? = null) {
    /** The demo ("Try the demo"): `Api` answers from `Demo`, nothing leaves the phone. */
    val isDemo: Boolean get() = host == Demo.HOST
    /** Paired over Tailscale (not the Taskdesk network, not the demo): the transition banner shows
     *  (ServerInfo.tailscaleNotice, ui `TailscaleNote`). Remove with the Tailscale code (TAS-298). */
    val overTailscale: Boolean get() = mesh == null && !isDemo
    /** The phone listener's address on the tailnet. On the Taskdesk network the requests go to the local proxy instead
     *  (`MeshNode.base`); this is then only the server's name, for Settings. */
    val baseUrl: String get() = if (mesh != null) tr("Taskdesk network · {host}", "host" to host) else "http://${if (host.contains(':')) "[$host]" else host}:$port"

    companion object {
        const val DEFAULT_PORT = 5272
        val demo = Pairing(Demo.HOST, DEFAULT_PORT, "demo")

        /** taskdesk://pair?host=100.x.y.z&port=5272&token=… (⇧I in the web UI). Only tailnet hosts. */
        fun parse(link: String): Pairing? {
            val u = runCatching { URI(link.trim()) }.getOrNull() ?: return null
            if (u.scheme != "taskdesk" || u.host != "pair") return null
            val q = (u.rawQuery ?: return null).split('&').mapNotNull {
                val i = it.indexOf('=')
                if (i <= 0) null else it.substring(0, i) to URLDecoder.decode(it.substring(i + 1), "UTF-8")
            }.toMap()
            val host = q["host"] ?: return null
            val token = q["token"] ?: return null
            if (!isTailnet(host) || token.length < 32) return null
            return Pairing(host, q["port"]?.toIntOrNull() ?: DEFAULT_PORT, token)
        }

        /**
         * taskdesk://join?control=https://…&target=<name>:<port>&key=…[&token=…] (docs/mesh.md, docs/phone-setup.md): the
         * server's own network instead of Tailscale. With `token` (Settings › Taskdesk network › Add a phone) the target
         * is the phone listener and the pairing is complete. Without it (a computer's join code: a new server's setup
         * code, Add a computer) the target is the web UI (port 80): the phone joins there and asks for its own token
         * (`POST /api/mobile/token`, `Join.needsToken`, Store.join). The key joins this phone's node once; it is never
         * stored. Only an https control URL and a plain host name as the target.
         */
        fun parseJoin(link: String): Join? {
            val u = runCatching { URI(link.trim()) }.getOrNull() ?: return null
            if (u.scheme != "taskdesk" || u.host != "join") return null
            val q = query(u.rawQuery ?: return null)
            val control = q["control"] ?: return null
            val target = q["target"] ?: return null
            val key = q["key"]?.takeIf { it.isNotEmpty() && it.length <= 200 && it.all { c -> c.isLetterOrDigit() || c == '-' || c == '_' } } ?: return null
            // No token (or an empty one): a computer's code. A token that is there must be a real one.
            val token = q["token"].orEmpty()
            if (token.isNotEmpty() && token.length < 32) return null
            val cu = runCatching { URI(control) }.getOrNull() ?: return null
            if (cu.scheme != "https" || cu.host.isNullOrEmpty() || !(cu.path.isNullOrEmpty() || cu.path == "/") || cu.rawQuery != null || cu.userInfo != null) return null
            val (name, port) = splitTarget(target) ?: return null
            return Join(Pairing(name, port, token, MeshLink(control.trimEnd('/'), target)), key)
        }

        /** "<name>:<port>" with a plain host name and a port, or null. */
        fun splitTarget(target: String): Pair<String, Int>? {
            val i = target.lastIndexOf(':')
            if (i <= 0) return null
            val name = target.substring(0, i)
            val port = target.substring(i + 1).toIntOrNull()?.takeIf { it in 1..65535 } ?: return null
            if (!Regex("^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$", RegexOption.IGNORE_CASE).matches(name)) return null
            return name to port
        }

        /**
         * The answer of `POST /api/mobile/token` (server/mobile.ts phoneTokenReply) for a join with a computer's code:
         * the final pairing on the same network (`control`), the phone listener's `target` and the phone's own token.
         * Throws with the server's words on a refusal.
         */
        fun fromTokenReply(control: String, status: Int, body: String): Pairing {
            val o = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(body) as? kotlinx.serialization.json.JsonObject }.getOrNull()
            fun field(k: String) = (o?.get(k) as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
            if (status !in 200..299) throw java.io.IOException(field("error") ?: tr("Error {code}", "code" to status))
            val token = field("token")?.takeIf { it.length >= 32 } ?: throw java.io.IOException(tr("The server sent no phone token."))
            val target = field("target").orEmpty()
            val (name, port) = splitTarget(target) ?: throw java.io.IOException(tr("The server sent no phone token."))
            return Pairing(name, port, token, MeshLink(control, target))
        }

        /** Full error text for a `taskdesk://join` link that could not be used (#1358). */
        @Suppress("UNUSED_PARAMETER")
        fun joinLinkError(link: String): String = tr("Not a Taskdesk network invite link.")

        private fun query(raw: String): Map<String, String> = raw.split('&').mapNotNull {
            val i = it.indexOf('=')
            if (i <= 0) null else it.substring(0, i) to URLDecoder.decode(it.substring(i + 1), "UTF-8")
        }.toMap()

        /** Only Tailscale addresses (100.64.0.0/10) or MagicDNS names: a link cannot point the app at another server. */
        fun isTailnet(host: String): Boolean {
            if (host.endsWith(".ts.net") && host.length > ".ts.net".length) return true
            val p = host.split('.')
            if (p.size != 4) return false
            val n = p.map { it.toIntOrNull() ?: return false }
            return n.all { it in 0..255 } && n[0] == 100 && n[1] in 64..127
        }

        /** The current server (SavedServers), or the demo; null: not connected. */
        fun load(ctx: Context): Pairing? = SavedServers.currentPairing(ctx)
    }
}

/** The Taskdesk network of a pairing: the server's control URL and its name and phone port on the network. */
data class MeshLink(val control: String, val target: String)

/** A scanned invite link: the pairing and the one-time key for this phone's first start. */
data class Join(val pairing: Pairing, val key: String) {
    /** A computer's code: the node joins the web UI (port 80) and asks the server for this phone's token first. */
    val needsToken: Boolean get() = pairing.token.isEmpty()
    override fun toString() = "Join(${pairing.mesh})"
}

/** The servers' tokens (one file each, SavedServers.tokenFile), AES-GCM with one Keystore key (StrongBox when the
 *  phone has one). */
object TokenStore {
    private const val ALIAS = "taskdesk-token"
    /** The single pairing's token of before (SavedServers' migration). */
    const val LEGACY = "token.bin"
    private fun file(ctx: Context, name: String) = File(ctx.noBackupFilesDir, name)

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        fun make(strongBox: Boolean): SecretKey {
            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setIsStrongBoxBacked(strongBox)
                .build()
            gen.init(spec)
            return gen.generateKey()
        }
        return runCatching { make(true) }.getOrElse { make(false) }
    }

    fun write(ctx: Context, name: String, token: String) {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val out = c.iv + c.doFinal(token.toByteArray())
        file(ctx, name).writeText(Base64.encodeToString(out, Base64.NO_WRAP))
    }

    fun read(ctx: Context, name: String): String? = runCatching {
        val f = file(ctx, name)
        if (!f.exists()) return null
        val raw = Base64.decode(f.readText(), Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw.copyOfRange(0, 12)))
        String(c.doFinal(raw.copyOfRange(12, raw.size)))
    }.getOrNull()

    fun delete(ctx: Context, name: String) { file(ctx, name).delete() }

    /** The last server is gone: the key goes too. */
    fun clearKey() { runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS) } }
}
