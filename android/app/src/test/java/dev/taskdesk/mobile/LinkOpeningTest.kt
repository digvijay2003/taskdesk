package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › App › Open links in: the stored choice, the Bool of older builds, the server browser only where there is one. */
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
}
