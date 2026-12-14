package dev.taskdesk.mobile.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** WhatsApp's number rule (web/WhatsApp.tsx waNumber): the own-number check of the guided steps compares these. */
class WaNumberTest {
    @Test fun numbers() {
        assertEquals("15550100", waNumber("+1 555 0100"))
        assertEquals("15550100", waNumber("001 555 0100"))
        assertEquals("15550100", waNumber("(+1) 555-0100"))
        assertNull(waNumber("0555 0100"))
        assertNull(waNumber("12345"))
        assertNull(waNumber(""))
    }
}
