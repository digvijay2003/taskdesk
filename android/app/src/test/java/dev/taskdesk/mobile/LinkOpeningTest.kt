package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Settings › App › Open links in: the stored choice, the Bool of older builds, the server browser only where there is one. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LinkOpeningTest {
    @Test fun oldBoolStillReads() {
        assertEquals(LinkOpening.BROWSER, LinkOpening.stored(null, false))
        assertEquals(LinkOpening.APP, LinkOpening.stored(null, true))
        assertEquals(LinkOpening.APP, LinkOpening.stored("nonsense", true))
    }

    @Test fun newChoiceWins() {
        assertEquals(LinkOpening.ASK, LinkOpening.stored("ask", true))
        assertEquals(LinkOpening.SERVER, LinkOpening.stored("server", false))
    }

    @Test fun serverBrowserOnlyWhereThereIsOne() {
        assertEquals(LinkOpening.SERVER, LinkOpening.current("server", true))
        assertEquals(LinkOpening.BROWSER, LinkOpening.current("server", false))
        assertEquals(LinkOpening.ASK, LinkOpening.current("ask", false))
    }

    /** An older build reads only the `linksInApp` Bool of the "behavior" prefs: saving a choice keeps it (true only for In the app). */
    @Test fun savingKeepsTheBoolOfOlderBuilds() {
        val ctx = RuntimeEnvironment.getApplication()
        val old = ctx.getSharedPreferences("behavior", 0)
        try {
            LinkOpening.setWhere(ctx, LinkOpening.APP)
            assertTrue(old.getBoolean("linksInApp", false))
            assertEquals(LinkOpening.APP, LinkOpening.stored(null, old.getBoolean("linksInApp", false)))
            LinkOpening.setWhere(ctx, LinkOpening.ASK)
            assertFalse(old.getBoolean("linksInApp", true))
            assertEquals(LinkOpening.ASK, old.getString("linksOpenIn", null))
            LinkOpening.load(ctx)
            assertEquals(LinkOpening.ASK, LinkOpening.where.value)
        } finally {
            LinkOpening.setWhere(ctx, LinkOpening.BROWSER)
        }
    }
}
