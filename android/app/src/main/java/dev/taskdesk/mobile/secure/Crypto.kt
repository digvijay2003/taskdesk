package dev.taskdesk.mobile.secure

import dev.taskdesk.mobile.tr
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** A token sealed to a P-256 key (server/sealed.ts `Sealed`): the ephemeral key, nonce ‖ ciphertext ‖ tag, the key code. */
@Serializable
data class Sealed(val v: Int = Crypto.SEALED_V, val epk: String, val box: String, val kid: String) {
    fun toMap(): Map<String, Any?> = mapOf("v" to v, "epk" to epk, "box" to box, "kid" to kid)
}

/**
 * What a sealed vault token is for (server/sealed.ts `SealPurpose`, docs/logins.md "Sealed tokens"). The purpose is part
 * of the box's AAD, so a box opens only for the use it was sealed for.
 * - [RELEASE]: an on-request vault's token, opened after the approval and handed to Dreamshift for that one request (the
 *   server's `sealed` of a request vault; resealed to the paired computer's key for the same purpose).
 * - [KEEP]: this phone's own read+write token of an item or free vault, opened only to read, list or change 1Password
 *   here; it never leaves the phone.
 * Without it a broken-into server could call an item vault "on request" and hand the phone its own keep box as the
 * token to release.
 */
enum class SealPurpose(val wire: String) { RELEASE("release"), KEEP("keep") }

/**
 * The cryptography both ends share, in plain JVM code (tested on the computer in `CryptoTest` against values made by
 * node:crypto): the key codes, the Mac guard pairing code and commitment (server/macguardsig.ts), and the ECIES of
 * server/sealed.ts. The phone's own private keys stay in the Android Keystore (`Keys.kt`); here they appear only as
 * the `agree` function that does the ECDH inside it.
 */
object Crypto {
    private val b64e = Base64.getEncoder()
    private val b64d = Base64.getDecoder()
    private val random = SecureRandom()
    private val SALT = "taskdesk-logins/v1".toByteArray()
    /** The box version with the purpose-bound AAD; boxes of before (v 1) are refused. */
    const val SEALED_V = 2

    fun b64(b: ByteArray): String = b64e.encodeToString(b)
    fun unb64(s: String): ByteArray = b64d.decode(s.trim())
    fun sha256(b: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(b)
    private fun hexUpper(b: ByteArray) = b.joinToString("") { "%02X".format(it.toInt() and 0xff) }
    fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it.toInt() and 0xff) }
    private fun code16(digest: ByteArray): String = hexUpper(digest).take(16).chunked(4).joinToString("-")

    /** The code of a public key to compare between devices (server/sealed.ts keyCode): XXXX-XXXX-XXXX-XXXX. */
    fun keyCode(x963b64: String): String = runCatching { code16(sha256(unb64(x963b64))) }.getOrDefault("")

    /** The one code of a Mac guard pairing (macguardsig.ts pairCode). */
    fun pairCode(phoneKey: String, loginsKey: String?, nonce: String, macNonce: String): String =
        code16(sha256("taskdesk-pair/v2\n$phoneKey\n${loginsKey ?: ""}\n$nonce\n$macNonce".toByteArray()))

    /** The commitment sent before the Mac answers (macguardsig.ts pairCommit). */
    fun pairCommit(phoneKey: String, nonce: String): String = b64(sha256("taskdesk-pair/v2/commit\n$phoneKey\n$nonce".toByteArray()))

    /** 16 random bytes, base64 (a pairing nonce). */
    fun nonce(): String = ByteArray(16).also(random::nextBytes).let(::b64)

    /** The domain-separated hash of a secret a change names (server/itemlogins.ts secretHash). */
    fun secretHash(kind: String, value: String): String = hex(sha256("taskdesk-logins/$kind/v1\n$value".toByteArray()))

    val p256: ECParameterSpec by lazy {
        AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }.getParameterSpec(ECParameterSpec::class.java)
    }

    /** x9.63: 0x04 ‖ X ‖ Y, 32 bytes each. */
    fun x963(pub: ECPublicKey): ByteArray {
        fun fixed(n: BigInteger): ByteArray {
            val raw = n.toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
            require(raw.size <= 32) { "Not a P-256 key." }
            return ByteArray(32 - raw.size) + raw
        }
        return byteArrayOf(4) + fixed(pub.w.affineX) + fixed(pub.w.affineY)
    }

    /** A P-256 public key from x9.63 bytes (refused when it is not a point on the curve). */
    fun publicKey(x963: ByteArray): ECPublicKey {
        require(x963.size == 65 && x963[0] == 4.toByte()) { "Not a P-256 public key." }
        val x = BigInteger(1, x963.copyOfRange(1, 33))
        val y = BigInteger(1, x963.copyOfRange(33, 65))
        val p = (p256.curve.field as java.security.spec.ECFieldFp).p
        val a = p256.curve.a
        val b = p256.curve.b
        require(y.pow(2).mod(p) == x.pow(3).add(a.multiply(x)).add(b).mod(p)) { "Not a point on P-256." }
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), p256)) as ECPublicKey
    }

    /** Derives the uncompressed x9.63 public key (base64) of a 32-byte P-256 private scalar (d * G). */
    fun publicKeyFromPrivate(privBytes: ByteArray): String {
        val k = BigInteger(1, privBytes)
        val n = p256.order
        require(k > BigInteger.ZERO && k < n) { "Not a P-256 private key." }
        val p = (p256.curve.field as java.security.spec.ECFieldFp).p
        val a = p256.curve.a
        fun add(p1: ECPoint?, p2: ECPoint?): ECPoint? {
            if (p1 == null) return p2
            if (p2 == null) return p1
            val x1 = p1.affineX; val y1 = p1.affineY
            val x2 = p2.affineX; val y2 = p2.affineY
            val lam = if (x1 == x2) {
                if (y1 != y2 || y1 == BigInteger.ZERO) return null
                x1.multiply(x1).multiply(BigInteger.valueOf(3)).add(a).mod(p)
                    .multiply(y1.shiftLeft(1).modInverse(p)).mod(p)
            } else {
                y2.subtract(y1).mod(p).multiply(x2.subtract(x1).mod(p).modInverse(p)).mod(p)
            }
            val x3 = lam.multiply(lam).subtract(x1).subtract(x2).mod(p)
            val y3 = lam.multiply(x1.subtract(x3)).subtract(y1).mod(p)
            return ECPoint(x3, y3)
        }
        var res: ECPoint? = null
        var cur: ECPoint? = p256.generator
        for (bit in 0 until k.bitLength()) {
            if (k.testBit(bit)) res = add(res, cur)
            cur = add(cur, cur)
        }
        val pt = res ?: error("Point at infinity.")
        val pub = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(pt, p256)) as ECPublicKey
        return b64(x963(pub))
    }

    /** HKDF-SHA256 (RFC 5869), as node's hkdfSync and CryptoKit's hkdfDerivedSymmetricKey. */
    fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int = 32): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(salt, "HmacSHA256"))
        val prk = mac.doFinal(ikm)
        mac.init(SecretKeySpec(prk, "HmacSHA256"))
        var t = ByteArray(0)
        val out = java.io.ByteArrayOutputStream()
        var i = 1
        while (out.size() < length) {
            mac.update(t); mac.update(info); mac.update(i.toByte())
            t = mac.doFinal()
            out.write(t)
            i++
        }
        return out.toByteArray().copyOf(length)
    }

    /** The AAD of a sealed token (sealed.ts aadFor): it binds the box to its purpose, the person and the vault.
     *  "taskdesk-seal/v2\n<purpose>\n<person>\n<vault>"; a field with a line break is refused (two different
     *  triples could give the same text). */
    fun aad(purpose: SealPurpose, person: String, vault: String): ByteArray {
        require(person.none { it == '\n' || it == '\r' } && vault.none { it == '\n' || it == '\r' }) { "A sealed token's person or vault has a line break." }
        return "taskdesk-seal/v2\n${purpose.wire}\n$person\n$vault".toByteArray()
    }

    /** Seals `plain` to a recipient's public key (x9.63, base64) for one purpose: the same ECIES as server/sealed.ts. */
    fun seal(plain: String, recipientB64: String, purpose: SealPurpose, person: String, vault: String): Sealed =
        sealAad(plain, recipientB64, aad(purpose, person, vault))

    /** The same ECIES with the AAD given (a password vault's field, vault/Passwords.kt `PwKeys.sealField`). */
    fun sealAad(plain: String, recipientB64: String, aad: ByteArray): Sealed {
        val rpkBytes = unb64(recipientB64)
        val rpk = publicKey(rpkBytes)
        val gen = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), random) }
        val eph = gen.generateKeyPair()
        val epk = x963(eph.public as ECPublicKey)
        val ka = KeyAgreement.getInstance("ECDH").apply { init(eph.private); doPhase(rpk, true) }
        val key = hkdf(ka.generateSecret(), SALT, epk + rpkBytes)
        val nonce = ByteArray(12).also(random::nextBytes)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        c.updateAAD(aad)
        val ct = c.doFinal(plain.toByteArray())
        key.fill(0)
        return Sealed(SEALED_V, b64(epk), b64(nonce + ct), keyCode(recipientB64))
    }

    /**
     * Opens a sealed box made for `recipientB64`, for exactly this purpose, person and vault (a box sealed for anything
     * else fails its tag). `agree` does the ECDH with the recipient's private key (in the Keystore on the phone, a
     * software key in tests) and returns the shared secret.
     */
    fun open(s: Sealed, recipientB64: String, purpose: SealPurpose, person: String, vault: String, agree: (ECPublicKey) -> ByteArray): ByteArray =
        openAad(s, recipientB64, aad(purpose, person, vault), agree)

    /** The same ECIES with the AAD given (a password vault's field, vault/Passwords.kt `PwKeys`). */
    fun openAad(s: Sealed, recipientB64: String, aad: ByteArray, agree: (ECPublicKey) -> ByteArray): ByteArray {
        require(s.v == SEALED_V) { tr("A sealed token was made by an older Dreamshift. Set the vault up again.") }
        val rpk = unb64(recipientB64)
        val epkBytes = unb64(s.epk)
        val epk = publicKey(epkBytes)
        val raw = unb64(s.box)
        require(raw.size >= 12 + 16 + 1) { tr("A sealed token is damaged.") }
        val shared = agree(epk)
        val key = hkdf(shared, SALT, epkBytes + rpk)
        shared.fill(0)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, raw.copyOfRange(0, 12)))
        c.updateAAD(aad)
        return try { c.doFinal(raw.copyOfRange(12, raw.size)) } finally { key.fill(0) }
    }
}

/**
 * The texts the phone signs, exactly as the iPhone writes them (JSON with sorted keys; ios/Dreamshift/MacGuard.swift,
 * WebLogins.swift). The Mac and the server parse them, so only their content counts, never their spacing.
 */
object Signed {
    private fun obj(vararg pairs: Pair<String, Any?>): String = JsonObject(pairs.filter { it.second != null }.sortedBy { it.first }.associate { (k, v) -> k to el(v) }).toString()
    private fun el(v: Any?): JsonElement = when (v) {
        is String -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        is Boolean -> JsonPrimitive(v)
        is List<*> -> JsonArray(v.map(::el))
        else -> JsonPrimitive(v.toString())
    }

    /** How long one approval of the Mac lasts (this phone's own setting, minutes; 0 = every time). */
    val windows get() = listOf(0 to tr("Every time"), 15 to tr("15 minutes"), 60 to tr("1 hour"), 120 to tr("2 hours"), 240 to tr("4 hours"), 480 to tr("8 hours"), 1440 to tr("24 hours"))
    fun windowText(minutes: Int) = when {
        minutes == 0 -> tr("this one step")
        minutes < 60 -> tr("{n} min", "n" to minutes)
        minutes == 60 -> tr("1 hour")
        else -> tr("{n} hours", "n" to minutes / 60)
    }

    /** A grant for one Mac request (macguardsig.ts readGrant). With a window: every task and every kind of job until
     *  its end. Every time: this job only, 10 minutes at most. */
    fun grant(id: String, mac: String, reason: String, taskId: String, scopes: List<String>, window: Int, now: Long = System.currentTimeMillis()): String =
        if (window > 0) obj("v" to 1, "kind" to "grant", "id" to id, "mac" to mac, "reason" to reason, "task" to "*", "scopes" to listOf("shell", "session", "tools"), "notAfter" to now + window * 60_000L)
        else obj("v" to 1, "kind" to "grant", "id" to id, "mac" to mac, "reason" to reason, "task" to taskId, "scopes" to scopes, "notAfter" to now + 10 * 60_000L, "once" to true)

    fun revoke(id: String, mac: String): String = obj("v" to 1, "kind" to "revoke", "id" to id, "mac" to mac)

    /** keep: the guard stays as set on the Mac; else it goes off too. */
    fun unpair(mac: String, keep: Boolean, now: Long = System.currentTimeMillis()): String =
        obj("v" to 1, "kind" to "unpair", "mac" to mac, "at" to now, "keep" to (if (keep) true else null))

    fun loginsKey(publicKey: String): String = obj("v" to 1, "kind" to "logins-key", "key" to publicKey)
    fun macKey(publicKey: String): String = obj("v" to 1, "kind" to "logins-mac-key", "key" to publicKey)

    /** What the phone signs for a website-login approval (server/itemlogins.ts shownText): 0xFF, the prefix, the text. */
    const val SHOWN_PREFIX = "taskdesk-logins/shown/v2\n"
    fun shownBytes(text: String): ByteArray = byteArrayOf(0xFF.toByte()) + (SHOWN_PREFIX + text).toByteArray()
}
