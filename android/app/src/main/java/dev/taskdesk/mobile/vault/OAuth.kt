package dev.taskdesk.mobile.vault

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import dev.taskdesk.mobile.BuildConfig
import dev.taskdesk.mobile.MainActivity
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.secure.Crypto
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.FormBody
import okhttp3.Request
import java.security.SecureRandom
import java.util.Base64

/**
 * COMPAT-UNTIL 2027-07-01: accounts older app versions signed in on this phone (PHONE_ACCOUNTS_UNTIL, server/vault.ts)
 * The access of a Google or Microsoft account an older version signed in on this phone (ios VaultOAuth): its refresh
 * token (SecretStore) makes an access token at the provider's token endpoint on each approval. New accounts are signed
 * in on the server (Dreamshift › Connectors); this goes with PHONE_ACCOUNTS_UNTIL in server/vault.ts.
 */
object OAuth {
    @Serializable
    data class Token(
        val access_token: String? = null,
        val refresh_token: String? = null,
        val expires_in: Int? = null,
        val scope: String? = null,
        val id_token: String? = null,
        val error: String? = null,
        val error_description: String? = null,
    ) {
        /** The address from the ID token (email, else Microsoft's preferred_username). */
        val email: String? get() = runCatching {
            val part = id_token!!.split('.')[1]
            val o = json.parseToJsonElement(String(Base64.getUrlDecoder().decode(part.padEnd((part.length + 3) / 4 * 4, '=')))).jsonObject
            (o["email"] ?: o["preferred_username"])?.jsonPrimitive?.content
        }.getOrNull()
    }

    private val random = SecureRandom()
    private fun b64url(b: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    fun verifier(): String = b64url(ByteArray(32).also(random::nextBytes))
    fun challenge(verifier: String): String = b64url(Crypto.sha256(verifier.toByteArray()))

    /** The providers' own endpoints, fixed in the app: the server names the provider, never where tokens go. */
    private val ENDPOINTS = mapOf(
        "microsoft" to ("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize" to "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"),
        "google" to ("https://accounts.google.com/o/oauth2/v2/auth" to "https://oauth2.googleapis.com/token"),
    )
    private fun endpoints(p: VaultProvider) = ENDPOINTS[p.id] ?: throw IllegalStateException(tr("Unknown provider {id}.", "id" to p.id))

    /** What a read approval may hold (server/vault.ts SCOPES.read, plus the sign-in's identity scopes). */
    private val READ = mapOf(
        "google" to listOf("gmail", "drive", "calendar", "documents", "spreadsheets", "presentations", "contacts", "tasks").map { "https://www.googleapis.com/auth/$it.readonly" },
        "microsoft" to listOf("Mail.Read", "Files.Read", "Calendars.Read", "Contacts.Read", "Tasks.Read", "Notes.Read", "User.Read").map { "https://graph.microsoft.com/$it" },
    )
    private val IDENTITY = setOf("openid", "email", "profile", "offline_access", "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/userinfo.profile")
    fun readScopes(id: String): List<String> = READ[id] ?: throw IllegalStateException(tr("Unknown provider {id}.", "id" to id))
    private fun norm(s: String) = s.lowercase().removePrefix("https://graph.microsoft.com/")
    /** The token's scopes (the provider's answer) are all read scopes; an answer without scopes counts as more. */
    fun onlyReads(id: String, granted: String?): Boolean {
        val ok = (readScopes(id) + IDENTITY).map(::norm).toSet()
        val got = granted?.split(' ')?.filter { it.isNotBlank() } ?: return false
        return got.isNotEmpty() && got.all { norm(it) in ok }
    }

    /** Why a read-only sign-in or approval got more: the account once gave this app writing (another phone, an earlier
     *  connector with writing), and the provider puts every scope the account granted into each token. */
    fun moreThanRead(p: VaultProvider): String = p.name.substringBefore(" (").let { name ->
        when (p.id) {
            "microsoft" -> tr("{name} gave more than read access: this account once allowed Dreamshift to write (an earlier connection with writing, maybe on another phone), and {name} now puts that into every sign-in. Nothing was sent. Add it with writing, or first remove Dreamshift's access in your {name} account (account.live.com/consent/Manage, or myapps.microsoft.com for a work account) and add it again.", "name" to name)
            "google" -> tr("{name} gave more than read access: this account once allowed Dreamshift to write (an earlier connection with writing, maybe on another phone), and {name} now puts that into every sign-in. Nothing was sent. Add it with writing, or first remove Dreamshift's access in your {name} account (myaccount.google.com/connections) and add it again.", "name" to name)
            else -> tr("{name} gave more than read access: this account once allowed Dreamshift to write (an earlier connection with writing, maybe on another phone), and {name} now puts that into every sign-in. Nothing was sent. Add it with writing, or first remove Dreamshift's access in your {name} account and add it again.", "name" to name)
        }
    }


    /** One call to the token endpoint (form encoded, no secret: a public client). */
    suspend fun token(p: VaultProvider, fields: Map<String, String>): Token = withContext(Dispatchers.IO) {
        val form = FormBody.Builder().apply { (fields + ("client_id" to p.clientId)).filter { it.value.isNotEmpty() }.forEach { (k, v) -> add(k, v) } }.build()
        Api.http.newCall(Request.Builder().url(endpoints(p).second).post(form).build()).execute().use { r ->
            val t = runCatching { json.decodeFromString(Token.serializer(), r.body?.string().orEmpty()) }.getOrElse { throw IllegalStateException(tr("The provider answered {code}.", "code" to r.code)) }
            if (t.error != null) throw IllegalStateException(t.error_description ?: t.error)
            t
        }
    }
}

