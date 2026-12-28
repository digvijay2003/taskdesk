package dev.taskdesk.mobile.vault

import dev.taskdesk.mobile.tr
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

/**
 * When an OAuth token endpoint's failure is worth another try, and how long to wait first: the port of
 * kit/lib/tokenretry.cjs (the one rule of every place that renews a connector's sign-in), run against the same cases,
 * shared/oauth/tokenretry.cases.json (ConnMintTest). A provider's own outage (Google's `internal_failure`, any 5xx,
 * a 429, no answer) is tried again within a few seconds; a refused sign-in or a refusal that names what is wrong is not.
 */
object TokenRetry {
    enum class Kind(val id: String) { SIGNIN("signin"), TEMPORARY("temporary"), REFUSED("refused") }

    val temporaryErrors = setOf("temporarily_unavailable", "server_error", "internal_failure")
    val finalErrors = setOf("invalid_request", "invalid_client", "invalid_grant", "unauthorized_client", "unsupported_grant_type", "invalid_scope", "access_denied")
    /** The waits before the second and the third try (ms). */
    val waitsMs = listOf(500L, 2000L)
    const val RETRY_AFTER_MAX_MS = 5000L
    const val BUDGET_MS = 10_000L

    /** One failed answer: its HTTP status, its OAuth `error`, `network` when none came. */
    data class Failure(
        val status: Int? = null,
        val error: String? = null,
        val network: Boolean = false,
        val retryAfter: String? = null,
        val why: String? = null,
    )

    fun kind(f: Failure): Kind {
        val e = f.error.orEmpty().trim().lowercase()
        if (e == "invalid_grant") return Kind.SIGNIN
        if (e in finalErrors) return Kind.REFUSED
        if (f.network || e in temporaryErrors) return Kind.TEMPORARY
        val s = f.status
        if (s != null && (s == 408 || s == 429 || s in 500..599)) return Kind.TEMPORARY
        return Kind.REFUSED
    }

    /** Retry-After in ms (seconds only; a date or anything else: null). */
    fun retryAfterMs(v: String?): Long? {
        val t = v?.trim().orEmpty()
        if (t.isEmpty() || !Regex("""^\d+(\.\d+)?$""").matches(t)) return null
        return Math.round(t.toDouble() * 1000)
    }

    /** How long to wait before the next try after `tries` temporary failures; null: no more tries. */
    fun wait(tries: Int, retryAfter: String? = null, elapsedMs: Long = 0): Long? {
        if (tries < 1 || tries > waitsMs.size) return null
        var w = waitsMs[tries - 1]
        val asked = retryAfterMs(retryAfter)
        if (asked != null) {
            if (asked > RETRY_AFTER_MAX_MS) return null
            w = maxOf(w, asked)
        }
        return if (elapsedMs + w > BUDGET_MS) null else w
    }

    /** The words for a failure of `kind` (`why`: the provider's error code or the status, never the request). */
    fun text(kind: Kind, why: String): String = when (kind) {
        Kind.SIGNIN -> tr("The provider no longer accepts this sign-in (invalid_grant): sign the connector in again (Settings › Connectors).")
        Kind.TEMPORARY -> tr("The provider had a temporary problem ({why}). Try again in a moment.", "why" to why)
        Kind.REFUSED -> tr("The provider refused the refresh ({why}).", "why" to why)
    }

    /** A try's outcome: the value, or the failure (with the kind it was found to be once the tries end). */
    sealed class Outcome<out T> {
        data class Ok<T>(val value: T) : Outcome<T>()
        data class Failed(val failure: Failure, val kind: Kind = Kind.REFUSED) : Outcome<Nothing>()
    }

    /** Runs [once] and tries again by the rule; a throw counts as no answer. The success, or the last failure. */
    suspend fun <T> run(
        sleep: suspend (Long) -> Unit = { delay(it) },
        now: () -> Long = { System.currentTimeMillis() },
        once: suspend () -> Outcome<T>,
    ): Outcome<T> {
        val start = now()
        var tries = 1
        while (true) {
            val res = try {
                once()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Outcome.Failed(Failure(network = true, why = (e.message ?: e.javaClass.simpleName).take(60)))
            }
            if (res !is Outcome.Failed) return res
            val k = kind(res.failure)
            val w = if (k == Kind.TEMPORARY) wait(tries, res.failure.retryAfter, now() - start) else null
            if (w == null) return res.copy(kind = k)
            sleep(w)
            tries++
        }
    }
}
