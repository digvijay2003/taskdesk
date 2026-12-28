package dev.taskdesk.mobile

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.time.LocalDate

/**
 * One day of opening the app, like the iPhone's (Perf.swift `PerfOpen`): how long each opening took to show a current
 * list (`list`: from coming to the front, Store.start, to the first list load that came through, a 200 or a 304) and how
 * long each start of the Dreamshift network took (`net`, MeshNode). Whole ms, at most [MAX_SAMPLES] each (the newest).
 */
@Serializable
data class PerfOpen(val day: String, val list: List<Int> = emptyList(), val net: List<Int> = emptyList()) {
    /** "open 2026-12-28: current list p50 420 ms, p90 1800 ms, max 4100 ms (23 opens); network start p50 300 ms, …" */
    val line: String get() = "open $day: " + part("current list", list, "opens") + "; " + part("network start", net, "starts") // i18n-ignore: a bug report line, not UI

    companion object {
        const val MAX_SAMPLES = 200
        /** Today and the day before. */
        const val MAX_DAYS = 2

        fun adding(ms: Long, to: List<Int>): List<Int> = (to + ms.coerceAtLeast(0).toInt()).takeLast(MAX_SAMPLES)

        /** The value `p` (0…1) of the samples stay within (the sample at rank ⌈p·n⌉); null: none. */
        fun percentile(s: List<Int>, p: Double): Int? {
            if (s.isEmpty()) return null
            val sorted = s.sorted()
            val rank = kotlin.math.ceil(p * sorted.size - 1e-9).toInt().coerceIn(1, sorted.size)
            return sorted[rank - 1]
        }

        /** One opening's numbers into its day; a new day drops the oldest beyond [MAX_DAYS]. */
        fun take(days: List<PerfOpen>, day: String, listMs: Long? = null, netMs: Long? = null): List<PerfOpen> {
            val old = days.firstOrNull { it.day == day } ?: PerfOpen(day)
            val new = old.copy(
                list = listMs?.let { adding(it, old.list) } ?: old.list,
                net = netMs?.let { adding(it, old.net) } ?: old.net,
            )
            return (days.filter { it.day != day } + new).sortedBy { it.day }.takeLast(MAX_DAYS)
        }

        private fun part(name: String, s: List<Int>, unit: String): String {
            val p50 = percentile(s, 0.5) ?: return "$name: none" // i18n-ignore: a bug report line, not UI
            return "$name p50 $p50 ms, p90 ${percentile(s, 0.9)} ms, max ${s.max()} ms (${s.size} $unit)" // i18n-ignore: a bug report line, not UI
        }
    }
}

/**
 * The phone's performance record (files/perf.json): the opening days. Sent only inside a bug report the person sends,
 * as `clientPerf` with "Errors and logs" (docs/bug-reports.md); the report screen shows the lines under Performance.
 * Kept in memory once read; each change is written off the main thread.
 */
object PerfStore {
    private val json = Json { ignoreUnknownKeys = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var file: File? = null
    @Volatile private var opens: List<PerfOpen> = emptyList()

    fun init(ctx: Context) = initForTest(File(ctx.filesDir, "perf.json"))

    internal fun initForTest(f: File) {
        file = f
        opens = runCatching { json.decodeFromString<Record>(f.readText()).opens }.getOrDefault(emptyList())
    }

    /** One opening: the time to a current list, or one network start. */
    fun record(listMs: Long? = null, netMs: Long? = null, day: String = LocalDate.now().toString()) {
        val f = file ?: return
        val next = synchronized(this) { PerfOpen.take(opens, day, listMs, netMs).also { opens = it } }
        scope.launch { synchronized(this@PerfStore) { runCatching { f.writeText(json.encodeToString(Record.serializer(), Record(next))) } } }
    }

    /** The lines a bug report carries (`clientPerf`) and its screen shows; empty when nothing was measured yet. */
    fun lines(): List<String> = opens.map { it.line }

    internal fun clearForTest() { opens = emptyList() }

    @Serializable
    private data class Record(val opens: List<PerfOpen> = emptyList())
}
