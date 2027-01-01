package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * The app's own last errors (docs/bug-reports.md): at most 10, each one line with its time plus a short stack, sent
 * with a bug report as `clientErrors` when "Errors and logs" is on. Only in memory; the same error again counts up
 * instead of filling the list (a poll that fails every 4 s).
 */
object ErrorLog {
    const val MAX = 10
    private data class Entry(val at: Long, val message: String, val stack: String?, val count: Int)
    private val entries = ArrayDeque<Entry>()

    fun add(message: String, error: Throwable? = null, now: Long = System.currentTimeMillis()) = synchronized(this) {
        val msg = message.lineSequence().firstOrNull().orEmpty().trim().take(300).ifEmpty { error?.javaClass?.simpleName ?: "Error" } // i18n-ignore: a log line for the bug report, not UI
        val last = entries.lastOrNull()
        if (last != null && last.message == msg) {
            entries[entries.size - 1] = last.copy(at = now, count = last.count + 1)
            return@synchronized
        }
        entries.addLast(Entry(now, msg, error?.let(::shortStack), 1))
        while (entries.size > MAX) entries.removeFirst()
    }

    /** The lines as they go into a report, oldest first. */
    fun lines(): List<String> = synchronized(this) {
        entries.map { e ->
            val head = "${iso(e.at)} ${e.message}" + if (e.count > 1) " (${e.count} times)" else ""
            if (e.stack == null) head else head + "\n" + e.stack
        }
    }

    fun clear() = synchronized(this) { entries.clear() }

    /** The exception's type and its first three frames. */
    internal fun shortStack(e: Throwable): String =
        (listOf("${e.javaClass.name}: ${e.message?.lineSequence()?.firstOrNull().orEmpty().take(200)}") +
            e.stackTrace.take(3).map { "  at $it" }).joinToString("\n")

    private fun iso(ms: Long): String =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
}

/** The bug report sheet's pure parts (docs/bug-reports.md; the same calls as the web and the iPhone). */
object BugReports {
    /** The longest side of a screenshot and its size limit (server/bugreport.ts SCREENSHOT_MAX_BYTES). */
    const val SHOT_SIDE = 2000
    const val SHOT_BYTES = 1_500_000

    /** What the person filled in and switched on. */
    data class Form(
        val kind: String = "bug",
        val text: String = "",
        val contact: String = "",
        val screenshot: Boolean = true,
        val system: Boolean = true,
        val errors: Boolean = true,
        val steps: Boolean = true,
    )

    /**
     * The body of `POST /api/bug-reports` and its preview. `task`: the report is about it (its steps only then).
     * `screenshot`: the path `/api/upload` answered. `offer`: the offered report it sends (an offer card's "See it first").
     */
    fun body(form: Form, client: Map<String, String>, errors: List<String>, task: String?, screenshot: String?, offer: String?, perf: List<String> = emptyList()): Map<String, Any?> = buildMap {
        put("kind", if (form.kind == "idea") "idea" else "bug")
        put("text", form.text.trim())
        form.contact.trim().takeIf { it.isNotEmpty() }?.let { put("contact", it) }
        if (task != null) put("task", task)
        val shot = form.screenshot && screenshot != null
        put("include", mapOf("system" to form.system, "errors" to form.errors, "steps" to (form.steps && task != null), "screenshot" to shot))
        put("client", client)
        if (form.errors && errors.isNotEmpty()) put("clientErrors", errors)
        // The phone's Performance lines (PerfStore) go with "Errors and logs", as on the iPhone.
        if (form.errors && perf.isNotEmpty()) put("clientPerf", perf)
        if (shot) put("screenshot", screenshot)
        if (offer != null) put("offer", offer)
    }

    /**
     * The body of `POST /api/bug-reports/github` ("Take it to GitHub"): the same as Send's, but the screenshot never
     * goes along (the issue is public; the agent writes it from the masked report and the person's words).
     */
    fun githubBody(form: BugReports.Form, client: Map<String, String>, errors: List<String>, task: String?, offer: String?, perf: List<String> = emptyList()): Map<String, Any?> =
        body(form.copy(screenshot = false), client, errors, task, null, offer, perf)

    // COMPAT-UNTIL 2027-07-12: older servers without `repo` in GET /api/bug-reports
    /** The default repository when an older server does not name one (`repo` of GET /api/bug-reports). */
    const val REPO = "dreamshiftdev/dreamshift"

    /** The sheet's line above its buttons: why GitHub is the preferred way. `github`: the person's GitHub login. */
    fun githubNote(repo: String?, github: String?): String {
        val r = repo?.takeIf { it.isNotBlank() } ?: REPO
        return if (github.isNullOrBlank()) tr("Preferred: an agent prepares a public issue in {repo} with steps to reproduce the problem. You see the text before it posts. It asks you to sign in to GitHub first.", "repo" to r)
        else tr("Preferred: an agent prepares a public issue in {repo} with steps to reproduce the problem. You see the text before it posts.", "repo" to r)
    }

    /** Settings › Bug reports, the GitHub row. */
    fun githubLine(github: String?): String =
        github?.takeIf { it.isNotBlank() }?.let { tr("Signed in as {name}", "name" to it) } ?: tr("Not signed in (the agent asks when needed)")

    val GITHUB_TOAST get() = tr("Taken to GitHub")

    /** The new task of "Fix it on GitHub" (an offer card's `bug-github`: `{ok, newTaskId}`) or of the sheet (`{ok, task}`). */
    fun newTaskOf(answer: String?): String? {
        val o = runCatching { Json.parseToJsonElement(answer.orEmpty()) as? JsonObject }.getOrNull() ?: return null
        return (str(o["newTaskId"]) ?: str(o["task"]))?.takeIf { it.isNotBlank() }
    }

    /** Send needs a few words, unless the report is about a task or an offered error (the server's rule). */
    fun canSend(form: Form, task: String?, offer: String?): Boolean = form.text.isNotBlank() || task != null || offer != null

    /** `client.version`: "0.1.0 (12)". */
    fun version(name: String, code: Long): String = "$name ($code)"

    /** `client.device`: "Google Pixel 9, Android 16". */
    fun device(manufacturer: String, model: String, release: String): String {
        val m = if (model.startsWith(manufacturer, ignoreCase = true)) model else "$manufacturer $model"
        return "${m.trim()}, Android $release"
    }

    /** The size to scale a screenshot to: the longest side at most `max`, the aspect kept, never larger. */
    fun fit(w: Int, h: Int, max: Int = SHOT_SIDE): Pair<Int, Int> {
        val long = maxOf(w, h)
        if (long <= max || long <= 0) return w to h
        val f = max.toDouble() / long
        return maxOf(1, Math.round(w * f).toInt()) to maxOf(1, Math.round(h * f).toInt())
    }

    /** An offer card's "See it first" answers `{open: "report", report, task}`: the report sheet opens for it. */
    data class Open(val report: String, val task: String?)

    fun openOf(answer: String?): Open? {
        val o = runCatching { Json.parseToJsonElement(answer.orEmpty()) as? JsonObject }.getOrNull() ?: return null
        if (str(o["open"]) != "report") return null
        val report = str(o["report"])?.takeIf { it.isNotBlank() } ?: return null
        return Open(report, str(o["task"])?.takeIf { it.isNotBlank() })
    }

    /** The toast after sending: `status` from the answer (sent, kept, refused). */
    fun toast(status: String?, error: String? = null): String = when (status) {
        "sent" -> tr("Sent to the Dreamshift team")
        "refused" -> error?.takeIf { it.isNotBlank() }?.let { tr("Not sent: the Dreamshift team's server refused it ({error})", "error" to it) } ?: tr("Not sent: the Dreamshift team's server refused it")
        else -> tr("Kept: Dreamshift sends it when the team's server answers")
    }

    /** A sent report's state in the list. */
    fun statusLabel(status: String): String = when (status) {
        "sent" -> tr("Sent")
        "pending" -> tr("Sending")
        "kept" -> tr("Waiting to send")
        "refused" -> tr("Refused")
        "github" -> tr("Taken to GitHub")
        else -> status.replaceFirstChar { it.uppercase() }
    }

    private fun str(e: JsonElement?): String? = runCatching { e?.jsonPrimitive?.contentOrNull }.getOrNull()
}
