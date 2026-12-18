package dev.taskdesk.mobile.vault

import dev.taskdesk.mobile.secure.Crypto
import dev.taskdesk.mobile.tr
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.util.Base64

// Passkeys in Dreamshift's own vaults (docs/passwords.md "Passkeys"): the sealed `passkey` field's JSON (pwstore.ts
// `Passkey`), WebAuthn as a passkey provider does it (authenticator data, the "none" attestation, the ES256 signature),
// the JSON Credential Manager passes in and out, and who may ask (a privileged browser's origin, or an app the site's
// Digital Asset Links allow). Plain JVM code, tested in PasskeysTest against server/passkey.cases.json (made by
// server/webauthn.test.ts, the reference); the iPhone has the same in Passkeys.swift.

/** A passkey as the vault keeps it (sealed): ids and the 32-byte P-256 key base64url, ES256 only. */
@Serializable
data class PwPasskey(
    val v: Int = 1,
    val rpId: String,
    val credentialId: String,
    val userHandle: String,
    val userName: String = "",
    val userDisplayName: String? = null,
    val key: String,
    val alg: Int = -7,
    val createdAt: Double = 0.0,
) {
    val credentialIdBytes: ByteArray get() = WebAuthn.unb64u(credentialId)
    val userHandleBytes: ByteArray get() = WebAuthn.unb64u(userHandle)
}

/** A sign-in or registration request Credential Manager hands over (WebAuthn's options as JSON). */
data class PasskeyRequest(
    val rpId: String,
    val challenge: String,
    val allowed: List<String> = emptyList(),
    val userId: String = "",
    val userName: String = "",
    val userDisplayName: String = "",
    val algs: List<Int> = emptyList(),
    val excluded: List<String> = emptyList(),
)

object WebAuthn {
    private val random = SecureRandom()
    /** Encodes defaults (`v`, `alg`): the iPhone and the server read them. */
    val passkeyJson = Json { encodeDefaults = true; explicitNulls = false; ignoreUnknownKeys = true }

    /** Dreamshift's AAGUID (server/webauthn.ts AAGUID). */
    const val AAGUID = "e7dd4194-41b1-43a8-bf5d-a22712a8583e"
    /** User present + verified, backup eligible + backed up (synced through the vault). */
    const val SIGN_FLAGS = 0x1D
    /** The same plus attested credential data. */
    const val MAKE_FLAGS = 0x5D

    fun b64u(b: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    fun unb64u(s: String): ByteArray = Base64.getUrlDecoder().decode(s.trim().trimEnd('='))
    private fun uuid(u: String): ByteArray = u.replace("-", "").chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun be32(b: BigInteger): ByteArray = b.toByteArray().let { a -> if (a.size > 32) a.copyOfRange(a.size - 32, a.size) else ByteArray(32 - a.size) + a }

    // ---------- CBOR (ints, bytes, text, maps in the order given) ----------

    private fun head(out: ByteArrayOutputStream, major: Int, n: Long) {
        val m = major shl 5
        when {
            n < 24 -> out.write(m or n.toInt())
            n < 0x100 -> { out.write(m or 24); out.write(n.toInt()) }
            n < 0x10000 -> { out.write(m or 25); out.write((n shr 8).toInt() and 0xff); out.write(n.toInt() and 0xff) }
            else -> { out.write(m or 26); for (s in intArrayOf(24, 16, 8, 0)) out.write((n shr s).toInt() and 0xff) }
        }
    }

    /** Values: Int, ByteArray, String, or a list of key-value pairs (a map, in that order). */
    fun cbor(v: Any): ByteArray = ByteArrayOutputStream().also { enc(it, v) }.toByteArray()
    private fun enc(out: ByteArrayOutputStream, v: Any) {
        when (v) {
            is Int -> if (v >= 0) head(out, 0, v.toLong()) else head(out, 1, -1L - v)
            is ByteArray -> { head(out, 2, v.size.toLong()); out.write(v) }
            is String -> { val b = v.toByteArray(); head(out, 3, b.size.toLong()); out.write(b) }
            is List<*> -> { head(out, 5, v.size.toLong()); v.forEach { p -> val (k, x) = p as Pair<*, *>; enc(out, k!!); enc(out, x!!) } }
            else -> error("Not CBOR: $v")
        }
    }

    // ---------- keys ----------

    fun privateKey(p: PwPasskey): ECPrivateKey {
        val raw = unb64u(p.key)
        require(raw.size == 32) { tr("This passkey's key is damaged.") }
        return KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, raw), Crypto.p256)) as ECPrivateKey
    }

    fun publicKey(x: ByteArray, y: ByteArray): ECPublicKey =
        KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(BigInteger(1, x), BigInteger(1, y)), Crypto.p256)) as ECPublicKey

    /** The COSE_Key of an ES256 public key, in CTAP2's canonical order (1, 3, -1, -2, -3). */
    fun coseKey(pub: ECPublicKey): ByteArray =
        cbor(listOf(1 to 2, 3 to -7, -1 to 1, -2 to be32(pub.w.affineX), -3 to be32(pub.w.affineY)))

    /** A new passkey for a site, made on this phone: a fresh key pair and a random 16-byte credential id. */
    fun make(rpId: String, userName: String, userHandle: ByteArray, displayName: String? = null, now: Long = System.currentTimeMillis()): Pair<PwPasskey, ECPublicKey> {
        val kp = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), random) }.generateKeyPair()
        val id = ByteArray(16).also(random::nextBytes)
        val p = PwPasskey(rpId = rpId.lowercase(), credentialId = b64u(id), userHandle = b64u(userHandle), userName = userName, userDisplayName = displayName?.takeIf { it.isNotEmpty() },
            key = b64u(be32((kp.private as ECPrivateKey).s)), createdAt = now.toDouble())
        return p to (kp.public as ECPublicKey)
    }

    // ---------- the authenticator ----------

    /** rpIdHash ‖ flags ‖ signCount (‖ AAGUID ‖ credential id length ‖ credential id ‖ COSE key, for a new passkey). */
    fun authenticatorData(rpId: String, flags: Int, signCount: Int = 0, credentialId: ByteArray? = null, pub: ECPublicKey? = null): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(Crypto.sha256(rpId.toByteArray()))
        out.write(flags)
        for (s in intArrayOf(24, 16, 8, 0)) out.write((signCount ushr s) and 0xff)
        if (credentialId != null && pub != null) {
            out.write(uuid(AAGUID))
            out.write(credentialId.size shr 8); out.write(credentialId.size and 0xff)
            out.write(credentialId)
            out.write(coseKey(pub))
        }
        return out.toByteArray()
    }

    /** A new passkey's attestation object: format "none", keys in canonical order (fmt, attStmt, authData). */
    fun attestationObject(authData: ByteArray): ByteArray = cbor(listOf("fmt" to "none", "attStmt" to emptyList<Pair<Any, Any>>(), "authData" to authData))

    fun register(p: PwPasskey, pub: ECPublicKey): Pair<ByteArray, ByteArray> {
        val ad = authenticatorData(p.rpId, MAKE_FLAGS, 0, p.credentialIdBytes, pub)
        return ad to attestationObject(ad)
    }

    /** A sign-in for `rpId` (checked against the caller before): authenticator data and the DER signature. */
    fun assert(p: PwPasskey, rpId: String, clientDataHash: ByteArray, allowed: List<String> = emptyList()): Pair<ByteArray, ByteArray> {
        require(p.rpId == rpId.lowercase()) { tr("This passkey belongs to {site}, not to this site.", "site" to p.rpId) }
        require(allowed.isEmpty() || allowed.any { runCatching { unb64u(it).contentEquals(p.credentialIdBytes) }.getOrDefault(false) }) { tr("The site asked for another passkey.") }
        val ad = authenticatorData(p.rpId, SIGN_FLAGS)
        val sig = Signature.getInstance("SHA256withECDSA").apply { initSign(privateKey(p)); update(ad); update(clientDataHash) }.sign()
        return ad to sig
    }

    fun verify(pub: ECPublicKey, data: ByteArray, sig: ByteArray): Boolean =
        Signature.getInstance("SHA256withECDSA").apply { initVerify(pub); update(data) }.verify(sig)

    // ---------- Credential Manager's JSON ----------

    private fun JsonObject.str(k: String) = this[k]?.jsonPrimitive?.contentOrNull

    /** The options of `navigator.credentials.get` / `.create` as Credential Manager passes them. */
    fun parseRequest(requestJson: String, fallbackRp: String? = null): PasskeyRequest {
        val o = Json.parseToJsonElement(requestJson).jsonObject
        val rp = o["rp"]?.jsonObject
        val user = o["user"]?.jsonObject
        val rpId = (o.str("rpId") ?: rp?.str("id") ?: fallbackRp ?: error(tr("The site named no relying party."))).lowercase()
        fun ids(k: String) = (o[k] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.str("id") }.orEmpty()
        return PasskeyRequest(
            rpId = rpId,
            challenge = o.str("challenge") ?: error(tr("No challenge.")),
            allowed = ids("allowCredentials"),
            userId = user?.str("id").orEmpty(),
            userName = user?.str("name").orEmpty(),
            userDisplayName = user?.str("displayName").orEmpty(),
            algs = (o["pubKeyCredParams"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.get("alg")?.jsonPrimitive?.intOrNull }.orEmpty(),
            excluded = ids("excludeCredentials"),
        )
    }

    /** The client data the caller hashes (WebAuthn §5.8.1). */
    fun clientDataJSON(type: String, challenge: String, origin: String, packageName: String? = null): ByteArray =
        buildJsonObject {
            put("type", type); put("challenge", challenge); put("origin", origin); put("crossOrigin", false)
            if (packageName != null) put("androidPackageName", packageName)
        }.toString().toByteArray()

    /** The answer to a sign-in (PublicKeyCredential's JSON). */
    fun assertionJson(p: PwPasskey, clientDataJSON: ByteArray, authData: ByteArray, signature: ByteArray): String = buildJsonObject {
        put("id", p.credentialId); put("rawId", p.credentialId); put("type", "public-key"); put("authenticatorAttachment", "platform")
        put("response", buildJsonObject {
            put("clientDataJSON", b64u(clientDataJSON)); put("authenticatorData", b64u(authData)); put("signature", b64u(signature)); put("userHandle", p.userHandle)
        })
        put("clientExtensionResults", JsonObject(emptyMap()))
    }.toString()

    /** The answer to a registration. */
    fun registrationJson(p: PwPasskey, pub: ECPublicKey, clientDataJSON: ByteArray, authData: ByteArray, attestation: ByteArray): String = buildJsonObject {
        put("id", p.credentialId); put("rawId", p.credentialId); put("type", "public-key"); put("authenticatorAttachment", "platform")
        put("response", buildJsonObject {
            put("clientDataJSON", b64u(clientDataJSON)); put("attestationObject", b64u(attestation)); put("authenticatorData", b64u(authData))
            put("transports", buildJsonArray { add(JsonPrimitive("internal")); add(JsonPrimitive("hybrid")) })
            put("publicKeyAlgorithm", -7); put("publicKey", b64u(pub.encoded))
        })
        put("clientExtensionResults", buildJsonObject { put("credProps", buildJsonObject { put("rk", true) }) })
    }.toString()

    // ---------- who may ask ----------

    /** An app's own origin: `android:apk-key-hash:<base64url of the SHA-256 of its signing certificate>`. */
    fun appOrigin(cert: ByteArray): String = "android:apk-key-hash:" + b64u(Crypto.sha256(cert))

    /** "AB:CD:…" as Digital Asset Links write a certificate's SHA-256. */
    fun fingerprint(cert: ByteArray): String = Crypto.sha256(cert).joinToString(":") { "%02X".format(it.toInt() and 0xff) }

    /** Whether a site's assetlinks.json lets this app use its passkeys (relation get_login_creds, package, certificate). */
    fun assetLinksAllow(assetLinks: String, pkg: String, certFingerprint: String): Boolean = runCatching {
        Json.parseToJsonElement(assetLinks).jsonArray.any { s ->
            val o = s.jsonObject
            val rel = (o["relation"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
            val t = o["target"]?.jsonObject ?: return@any false
            "delegate_permission/common.get_login_creds" in rel && t.str("namespace") == "android_app" && t.str("package_name") == pkg &&
                (t["sha256_cert_fingerprints"] as? JsonArray)?.any { it.jsonPrimitive.contentOrNull.equals(certFingerprint, ignoreCase = true) } == true
        }
    }.getOrDefault(false)

    /** A page's origin may use `rpId`: its host is the rpId or a subdomain of it, over https, and the rpId is not a
     *  bare public suffix (the same registrable domain, PwMatch.registrable). */
    fun originFits(origin: String, rpId: String): Boolean {
        val m = Regex("^https://([^/:]+)(:\\d+)?/?$").find(origin.trim().lowercase()) ?: return false
        val host = m.groupValues[1]
        val rp = rpId.lowercase()
        if (host != rp && !host.endsWith(".$rp")) return false
        return PwMatch.registrable(rp) == PwMatch.registrable(host) && rp.contains('.')
    }
}

/** A new passkey saved into a vault: the body of POST /api/vault/passwords/item, sealed here (pwstore.ts putSealedItem). */
object PwPasskeySave {
    fun body(person: String, vault: PwVault, p: PwPasskey, title: String? = null, id: String = PwSave.newId()): Map<String, Any?> {
        fun seal(field: String, v: String) = PwKeys.sealField(vault.publicKey, person, vault.slug, id, field, v).toMap()
        val fields = buildMap<String, Any?> {
            put("passkey", seal("passkey", WebAuthn.passkeyJson.encodeToString(PwPasskey.serializer(), p)))
            if (p.userName.isNotBlank()) put("username", seal("username", p.userName))
        }
        return mapOf("vault" to vault.slug, "id" to id, "kind" to "passkey", "title" to (title?.trim()?.ifEmpty { null } ?: p.rpId), "urls" to listOf("https://${p.rpId}"), "fields" to fields)
    }

    fun open(key: PwKeys.VaultKey, publicKey: String, item: PwItem): PwPasskey {
        val s = item.fields["passkey"] ?: error("${item.title} has no passkey.")
        val p = WebAuthn.passkeyJson.decodeFromString(PwPasskey.serializer(), PwKeys.openField(key, publicKey, item.id, "passkey", s))
        require(p.v == 1 && p.alg == -7) { tr("This passkey is of a kind Dreamshift cannot use.") }
        return p
    }
}
