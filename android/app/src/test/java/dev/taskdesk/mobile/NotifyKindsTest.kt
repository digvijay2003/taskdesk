package dev.taskdesk.mobile

import dev.taskdesk.mobile.push.NotifyKinds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Settings › Notifications: the kinds (server/push.ts NOTIFY_KINDS), what goes to the server, the row's hint. */
class NotifyKindsTest {
    @Test fun `the kinds are the server's, in its order`() {
        assertEquals(listOf("question", "approval", "done", "problem", "reminder", "todo", "account"), NotifyKinds.all.map { it.id })
    }

    @Test fun `off keeps known kinds in the server's order`() {
        assertEquals(listOf("done", "todo"), NotifyKinds.offList(setOf("todo", "nope", "done")))
        assertEquals(emptyList<String>(), NotifyKinds.offList(emptySet()))
    }

    @Test fun `muted when the switch or Android says no`() {
        assertFalse(NotifyKinds.muted(enabled = true, osAllowed = true))
        assertTrue(NotifyKinds.muted(enabled = false, osAllowed = true))
        assertTrue(NotifyKinds.muted(enabled = true, osAllowed = false))
    }

    @Test fun `the row's hint`() {
        assertEquals("Not in this build", NotifyKinds.summary(false, true, true, emptySet()))
        assertEquals("Off in Android settings", NotifyKinds.summary(true, false, true, emptySet()))
        assertEquals("Off", NotifyKinds.summary(true, true, false, emptySet()))
        assertEquals("All", NotifyKinds.summary(true, true, true, setOf("unknown")))
        assertEquals("5 of 7", NotifyKinds.summary(true, true, true, setOf("done", "todo")))
    }

    @Test fun `the test result`() {
        assertEquals("Dreamshift is not reachable.", NotifyKinds.testResult(null, null))
        assertTrue(NotifyKinds.testResult(0, false).startsWith("Dreamshift cannot reach"))
        assertTrue(NotifyKinds.testResult(1, true).startsWith("Sent."))
        assertTrue(NotifyKinds.testResult(0, true).startsWith("Not sent"))
    }
}
