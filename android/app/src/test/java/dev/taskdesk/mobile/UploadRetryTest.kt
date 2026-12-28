package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ApiException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class UploadRetryTest {
    @Test fun onlyPassingServerErrorsAreTriedAgain() {
        for (c in listOf(500, 502, 503, 408, 429)) assertTrue("$c", UploadRetry.retryable(ApiException(c, "x")))
        for (c in listOf(400, 403, 404, 413)) assertFalse("$c", UploadRetry.retryable(ApiException(c, "x")))
        assertFalse(UploadRetry.retryable(IllegalStateException("x")))
    }

    @Test fun aPassingErrorGoesThroughOnTheNextTry() = runBlocking {
        var tries = 0
        val waits = mutableListOf<Long>()
        val got = UploadRetry.run("a.png", wait = { waits += it }) { if (++tries == 1) throw ApiException(502, "Bad gateway") else "ok" }
        assertEquals("ok", got)
        assertEquals(2, tries)
        assertEquals(listOf(UploadRetry.WAITS[0]), waits)
    }

    @Test fun aRefusalIsNotTriedAgainAndNamesTheFile() = runBlocking {
        var tries = 0
        try {
            UploadRetry.run("big.mov", wait = {}) { tries++; throw ApiException(413, "Too large") }
            fail("no error")
        } catch (e: IllegalStateException) {
            assertEquals("big.mov did not upload: Too large", e.message)
        }
        assertEquals(1, tries)
    }

    @Test fun threePassingErrorsGiveUp() = runBlocking {
        var tries = 0
        try {
            UploadRetry.run("a.png", wait = {}) { tries++; throw ApiException(503, "Busy") }
            fail("no error")
        } catch (e: IllegalStateException) {
            assertTrue(e.message!!.startsWith("a.png did not upload"))
        }
        assertEquals(UploadRetry.WAITS.size + 1, tries)
    }
}
