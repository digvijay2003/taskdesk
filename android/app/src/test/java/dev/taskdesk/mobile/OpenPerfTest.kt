package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

/** How fast the app opened (OpenPerf.kt), the same lines as the iPhone's (PerfTests, `PerfOpen`). */
class OpenPerfTest {
    @Test fun keepsTwoDaysAndTheirLine() {
        var days = emptyList<PerfOpen>()
        for (ms in longArrayOf(120, 300, 450, 900, 4100)) days = PerfOpen.take(days, "2026-12-27", listMs = ms)
        days = PerfOpen.take(days, "2026-12-27", netMs = 10)
        assertEquals(listOf(120, 300, 450, 900, 4100), days.single().list)
        assertEquals("open 2026-12-27: current list p50 450 ms, p90 4100 ms, max 4100 ms (5 opens); network start p50 10 ms, p90 10 ms, max 10 ms (1 starts)", days.single().line)
        days = PerfOpen.take(days, "2026-12-28", listMs = 200)
        days = PerfOpen.take(days, "2026-12-29", listMs = 210)
        assertEquals(listOf("2026-12-28", "2026-12-29"), days.map { it.day })
        assertEquals("open 2026-12-29: current list p50 210 ms, p90 210 ms, max 210 ms (1 opens); network start: none", days.last().line)
    }

    @Test fun keepsTheNewestSamples() {
        var days = emptyList<PerfOpen>()
        repeat(PerfOpen.MAX_SAMPLES + 5) { days = PerfOpen.take(days, "2026-12-28", listMs = it.toLong()) }
        assertEquals(PerfOpen.MAX_SAMPLES, days.single().list.size)
        assertEquals(5, days.single().list.first())
        assertNull(PerfOpen.percentile(emptyList(), 0.5))
        assertEquals(90, PerfOpen.percentile((1..100).toList(), 0.9))
    }

    @Test fun theStoreKeepsItsDaysAcrossAStart() {
        val f = File.createTempFile("perf", ".json").apply { delete(); deleteOnExit() }
        PerfStore.initForTest(f)
        PerfStore.record(listMs = 800, day = "2026-12-28")
        assertEquals(listOf("open 2026-12-28: current list p50 800 ms, p90 800 ms, max 800 ms (1 opens); network start: none"), PerfStore.lines())
        // The write is off the calling thread.
        val until = System.currentTimeMillis() + 5_000
        while (!f.exists() && System.currentTimeMillis() < until) Thread.sleep(20)
        PerfStore.clearForTest()
        PerfStore.initForTest(f)
        assertEquals(1, PerfStore.lines().size)
        PerfStore.initForTest(File(f.parentFile, "missing-perf.json"))
        assertEquals(emptyList<String>(), PerfStore.lines())
    }

    @Test fun theReportCarriesTheLinesOnlyWithErrorsAndLogs() {
        val client = mapOf("platform" to "android")
        val on = BugReports.body(BugReports.Form(text = "Slow"), client, emptyList(), null, null, null, listOf("open x"))
        assertEquals(listOf("open x"), on["clientPerf"])
        assertFalse("clientPerf" in BugReports.body(BugReports.Form(text = "Slow", errors = false), client, emptyList(), null, null, null, listOf("open x")))
        assertFalse("clientPerf" in BugReports.body(BugReports.Form(text = "Slow"), client, emptyList(), null, null, null))
        assertEquals(listOf("open x"), BugReports.githubBody(BugReports.Form(text = "Slow"), client, emptyList(), null, null, listOf("open x"))["clientPerf"])
    }
}
