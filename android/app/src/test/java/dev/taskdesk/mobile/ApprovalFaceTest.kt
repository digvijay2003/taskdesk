package dev.taskdesk.mobile

import dev.taskdesk.mobile.vault.Approve
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The approval popup's text rules (Approve.repeatsSite / source; ios ApprovalFaceTests has the same cases). */
class ApprovalFaceTest {
    @Test fun loginTitleThatOnlyRepeatsTheSiteIsLeftOut() {
        assertTrue(Approve.repeatsSite("Salesforce", listOf("salesforce.com")))
        assertTrue(Approve.repeatsSite("salesforce.com", listOf("salesforce.com")))
        assertTrue(Approve.repeatsSite("GitHub", listOf("www.github.com")))
        assertTrue(Approve.repeatsSite("", listOf("example.com")))
    }

    @Test fun loginTitleThatSaysMoreStays() {
        assertFalse(Approve.repeatsSite("Salesforce (Admin)", listOf("salesforce.com")))
        assertFalse(Approve.repeatsSite("Work account", listOf("salesforce.com")))
    }

    @Test fun sourceNamesVaultAndManagerOnce() {
        assertEquals("Work · 1Password", Approve.source(listOf("Work" to "onepassword")))
        assertEquals("Private · Dreamshift, Team · Bitwarden", Approve.source(listOf("Private" to "taskdesk", "Private" to "taskdesk", "Team" to "bitwarden")))
        assertEquals("Old", Approve.source(listOf("Old" to null)))
        assertNull(Approve.source(emptyList()))
    }
}
