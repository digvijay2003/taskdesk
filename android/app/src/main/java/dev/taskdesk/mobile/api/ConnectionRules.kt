package dev.taskdesk.mobile.api

import dev.taskdesk.mobile.MeshNode
import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.UnknownHostException
import java.util.UUID

/**
 * The phone apps' request rule (docs/mesh.md, "Requests and the connection"; the same rule as the iPhone's
 * ConnectionRules in ios/Dreamshift/Connection.swift, both run every case of web/connection.cases.json): after a request
 * got no answer, whether it goes out again, after how long, and whether the Dreamshift network's node starts again
 * first. A request waits for its answer up to its budget (a read 20 s, a send 30 s) before the app says the server
 * cannot be reached.
 */
object ConnectionRules {
    enum class Failure(val id: String) {
        /** Nothing took the connection: the node's own proxy is gone, or the server's port is closed. Nothing went out. */
        REFUSED("refused"),
        /** The node's proxy found no path to the server (502 + `X-Taskdesk-Net-Error: unreachable`). Nothing went out. */
        UNREACHABLE("unreachable"),
        /** The phone has no network. Nothing went out. */
        NO_NETWORK("noNetwork"),
        /** The node did not start (or is still starting). Nothing went out. */
        START("start"),
        /** It went out, but no answer came: a timeout, a lost connection or 502 broken. */
        NO_ANSWER("noAnswer");
        companion object { fun of(id: String) = entries.first { it.id == id } }
    }

    enum class Restart(val id: String) { NOW("now"), IF_DUE("ifDue"), NO("no"); companion object { fun of(id: String) = entries.first { it.id == id } } }

    data class Plan(val retry: Boolean, val wait: Long, val restart: Restart)

    const val READ_BUDGET = 20_000L
    const val SEND_BUDGET = 30_000L

    fun isRead(method: String) = method == "GET" || method == "HEAD"
    fun budget(method: String) = if (isRead(method)) READ_BUDGET else SEND_BUDGET

    /** The wait before try `attempt + 1`: 0, 0.5, 1, 2, then 3 s. */
    fun backoff(attempt: Int): Long = longArrayOf(0, 500, 1_000, 2_000, 3_000)[(attempt - 1).coerceIn(0, 4)]

    /**
     * `keyed`: the send carries an Idempotency-Key the server honours (server/idempotency.ts): a repeat does nothing
     * twice. `attempt`: tries made so far; `elapsed`: ms since the first; `settling`: the phone's network changed a
     * moment ago and the node is finding its new path (MeshNode.settling).
     */
    fun plan(method: String, keyed: Boolean, failure: Failure, attempt: Int, elapsed: Long, settling: Boolean, budget: Long = budget(method)): Plan {
        // A read, a keyed send, and anything that never left the phone may go out again; a send without a key that may
        // have reached the server never does (it could happen twice).
        val allowed = failure != Failure.NO_ANSWER || isRead(method) || keyed
        val b = backoff(attempt)
        val (wait, restart) = when (failure) {
            Failure.REFUSED -> b to Restart.NOW
            Failure.UNREACHABLE, Failure.NO_ANSWER -> if (settling) maxOf(1_500L, b) to Restart.NO else b to Restart.IF_DUE
            Failure.START, Failure.NO_NETWORK -> maxOf(1_000L, b) to Restart.NO
        }
        return Plan(allowed && elapsed + wait < budget, wait, restart)
    }

    /** What kind of failure an exception of OkHttp (or of the node's start) is. */
    fun failureOf(e: IOException): Failure = when (e) {
        is MeshNode.StartException -> Failure.START
        is ConnectException -> Failure.REFUSED
        is NoRouteToHostException -> Failure.NO_NETWORK
        is UnknownHostException -> Failure.UNREACHABLE
        else -> Failure.NO_ANSWER // timeouts, a lost connection, a reset
    }

    /** A 502 of the Dreamshift network's own proxy (meshclient ErrorHeader): "unreachable" when nothing went out. */
    fun failureOfProxyAnswer(header: String?): Failure = if (header == "unreachable") Failure.UNREACHABLE else Failure.NO_ANSWER
}

/**
 * The Idempotency-Key of each send (server/idempotency.ts; the iPhone's SendKeys): one key per send, kept across its
 * tries. A reply that ended without any answer keeps its key for 10 minutes, so the person's own "send again" (the
 * same text to the same task) carries it too and the server answers it with the first answer if that one did arrive.
 * A reply that got an answer drops its key: the same text sent later is a new reply. Other sends get a new key each
 * time: an action sent again later (archive after an unarchive) must run again.
 */
object SendKeys {
    const val KEEP_MS = 600_000L
    private val open = HashMap<String, Pair<String, Long>>()

    // COMPAT-UNTIL 2027-07-12: older servers that do not dedup keyed sends
    /** The server dedups keyed sends (its answers say `X-Taskdesk-Idempotent: 1`; older servers do not). */
    @Volatile var serverDedups = false

    fun fresh(): String = "android-" + UUID.randomUUID().toString()

    private fun id(method: String, path: String, body: String?) = "$method $path ${body.orEmpty()}"

    /** The key for this send: for a reply, the one of the same reply that got no answer within [KEEP_MS]; else a new one. */
    @Synchronized fun key(method: String, path: String, body: String?, now: Long = System.currentTimeMillis()): String {
        if (!path.endsWith("/reply")) return fresh()
        open.entries.removeAll { now - it.value.second >= KEEP_MS }
        val id = id(method, path, body)
        open[id]?.let { return it.first }
        return fresh().also { open[id] = it to now }
    }

    /** The send got an answer from the server (any status): its key is done. */
    @Synchronized fun answered(method: String, path: String, body: String?) { open.remove(id(method, path, body)) }

    @Synchronized internal fun resetForTest() { open.clear(); serverDedups = false }
}
