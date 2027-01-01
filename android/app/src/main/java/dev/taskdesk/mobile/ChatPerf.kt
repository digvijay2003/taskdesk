package dev.taskdesk.mobile

import android.os.Trace
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicIntegerArray

/**
 * How often the open chat is decoded and worked out, like the iPhone's signposts (Perf.swift `chat decode`,
 * `chat derive`): each run is a trace section that Android Studio's profiler and Perfetto show (`chat decode`,
 * `chat derive`), and a count the unit tests read: an unchanged chat costs no decode (PhoneConnectionTest), and a live
 * event in the open chat recomposes the chat only, not the root or the task list, and a piece of the agent's text only
 * its bubble (ChatFlowsTest). Nothing is logged
 * or sent.
 */
object ChatPerf {
    val decodes = AtomicInteger()
    val derives = AtomicInteger()
    /** Calls off the main thread on their way (Api's reads and decodes): a test waits for none, so what it counts is
     *  not a load the screen started earlier landing late. Never reset: it is what runs now. */
    val calls = AtomicInteger()

    suspend fun <T> call(block: suspend () -> T): T {
        calls.incrementAndGet()
        try { return block() } finally { calls.decrementAndGet() }
    }

    inline fun <T> decode(block: () -> T): T = section("chat decode", decodes, block)
    inline fun <T> derive(block: () -> T): T = section("chat derive", derives, block)

    inline fun <T> section(name: String, count: AtomicInteger, block: () -> T): T {
        count.incrementAndGet()
        Trace.beginSection(name)
        try { return block() } finally { Trace.endSection() }
    }

    /** The screens whose recompositions are counted: the app's root (MainActivity), the task list, the open chat and
     *  the agent's text while it writes (StreamingBubble: a piece recomposes it, not the chat). */
    enum class Scope { ROOT, LIST, CHAT, STREAM }
    private val counts = AtomicIntegerArray(Scope.entries.size)

    /** Called from a SideEffect of that screen: once per finished (re)composition of it. */
    fun composed(scope: Scope) { counts.incrementAndGet(scope.ordinal) }
    fun composes(scope: Scope): Int = counts.get(scope.ordinal)

    /** Tests: start counting from zero. */
    fun reset() {
        decodes.set(0); derives.set(0)
        Scope.entries.forEach { counts.set(it.ordinal, 0) }
    }
}
