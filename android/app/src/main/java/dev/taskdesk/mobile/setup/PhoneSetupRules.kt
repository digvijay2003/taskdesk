package dev.taskdesk.mobile.setup

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** The pure rules of the phone's server setup (PhoneSetupEngine, CreateServerScreen), tested in PhoneSetupTest. */
object PhoneSetupRules {
    /** The web view's network calls go out only to https addresses with a host (electron/phonesetup.cjs asks the same). */
    fun httpsOnly(url: String): Boolean {
        val u = runCatching { java.net.URI(url.trim()) }.getOrNull() ?: return false
        return u.scheme.equals("https", ignoreCase = true) && !u.host.isNullOrEmpty() && u.userInfo == null
    }

    /** Methods the bridge passes on; anything else is refused. */
    val METHODS = setOf("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD")

    /** A request's body goes only with a method that has one. */
    fun hasBody(method: String): Boolean = method != "GET" && method != "HEAD"

    /** The done share of the watch's steps, 0..1. */
    fun progress(view: JsonObject): Float {
        val steps = view.arr("steps")
        if (steps.isEmpty()) return 0f
        return steps.count { (it as? JsonObject)?.str("status") == "done" }.toFloat() / steps.size
    }

    /**
     * An engine text (createflow.cjs `busy`, `error`, a VPS's `spec`) as `tr` reads it: its key (English with {marks})
     * and values from `<field>Key` / `<field>Vars`, else (an older engine) the English as sent, without values.
     */
    fun engineKey(m: JsonObject, field: String): Pair<String, Array<Pair<String, Any?>>> {
        val key = m.str(field + "Key")
        if (key.isEmpty()) return m.str(field) to emptyArray()
        val vars = m.obj(field + "Vars").orEmpty().map { (k, v) -> k to ((v as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content ?: "") }
        return key to vars.toTypedArray()
    }

    /** "Copy for my agent" shows when the setup failed or a firewall fix is there. */
    fun offersCopy(view: JsonObject): Boolean = view.str("phase") == "failed" || view.obj("fix") != null

    /**
     * What "Copy for my agent" puts on the clipboard: the phase, the step that failed, the end of the log and the
     * firewall fix, so an agent elsewhere can help. No setup token: the view has none.
     */
    fun agentCopy(view: JsonObject, tail: Int = 20): String = buildString {
        append("Taskdesk server setup (phone app): ").append(view.str("phase")).append('\n') // i18n-ignore: for an agent
        view.str("title").takeIf { it.isNotEmpty() }?.let { append(it).append('\n') }
        view.str("body").takeIf { it.isNotEmpty() }?.let { append(it).append('\n') }
        val failed = view.arr("steps").mapNotNull { it as? JsonObject }.firstOrNull { it.str("status") == "failed" }
        if (failed != null) {
            append("Failed step: ").append(failed.str("label")) // i18n-ignore: for an agent
            failed.str("text").takeIf { it.isNotEmpty() }?.let { append(" (").append(it).append(')') }
            append('\n')
        }
        view.obj("server")?.let { s ->
            val ip = s.str("ip")
            if (ip.isNotEmpty()) append("Server: ").append(ip).append(' ').append(s.str("providerName")).append('\n') // i18n-ignore: for an agent
        }
        view.obj("fix")?.let { f -> append("Firewall (").append(f.str("name")).append("): ").append(f.str("text")).append(" Ports: ").append(f.str("ports")).append('\n') } // i18n-ignore: for an agent
        val log = view.arr("log").mapNotNull { (it as? JsonPrimitive)?.content }.takeLast(tail)
        if (log.isNotEmpty()) {
            append("Log:\n") // i18n-ignore: for an agent
            log.forEach { append(it).append('\n') }
        }
        view.str("error").takeIf { it.isNotEmpty() }?.let { append("Error: ").append(it).append('\n') } // i18n-ignore: for an agent
    }.trimEnd()
}

// Small readers for the models the web view sends (plain JSON objects).
fun JsonObject.str(k: String): String = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content.orEmpty()
fun JsonObject.bool(k: String): Boolean = (this[k] as? JsonPrimitive)?.booleanOrNull ?: false
fun JsonObject.obj(k: String): JsonObject? = this[k] as? JsonObject
fun JsonObject.arr(k: String): List<JsonElement> = (this[k] as? JsonArray).orEmpty()
fun JsonObject.objs(k: String): List<JsonObject> = arr(k).mapNotNull { it as? JsonObject }
