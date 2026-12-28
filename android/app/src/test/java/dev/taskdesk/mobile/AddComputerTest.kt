package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** A desktop app's "Connect from my phone" QR code (server/phonejoin.ts, electron/phonejoin.cjs qrLink): Pairing.parseAddComputer. */
class AddComputerTest {
    // Made-up test values in the claim token's form: tdc1_<22>_<43>.
    private val claim = "tdc1_" + "A".repeat(20) + "-_" + "_" + "b".repeat(40) + "9-_" // gitleaks:allow (made-up test values)
    // The computer's X25519 public key: 43 signs of unpadded base64url.
    private val key = "Kk_" + "x".repeat(38) + "-9" // gitleaks:allow (made-up test values)
    /** A computer code with `query` and the key (`withKey = false`: only `query`). */
    private fun link(query: String, scheme: String = "taskdesk", withKey: Boolean = true) =
        "$scheme://add-computer?$query" + if (withKey) "&k=$key" else ""

    @Test
    fun readsTheClaimAndTheName() {
        val a = Pairing.parseAddComputer(link("c=$claim&name=Alice%E2%80%99s%20MacBook%20Pro"))!!
        assertEquals(claim, a.claim)
        assertEquals(key, a.key)
        assertEquals("Alice’s MacBook Pro", a.name)
        // The order of the parameters does not matter; white space around the scanned text neither.
        assertEquals(AddComputer(claim, key, "work-pc"), Pairing.parseAddComputer("  taskdesk://add-computer?k=$key&name=work-pc&c=$claim\n"))
    }

    @Test
    fun theNameIsOptional() {
        assertEquals(AddComputer(claim, key, null), Pairing.parseAddComputer(link("c=$claim")))
        assertEquals(AddComputer(claim, key, null), Pairing.parseAddComputer(link("c=$claim&name=")))
        assertEquals(AddComputer(claim, key, null), Pairing.parseAddComputer(link("c=$claim&name=%20%0A%20")))
    }

    @Test
    fun theNewNameIsTheSameLink() {
        assertEquals(AddComputer(claim, key, "pc"), Pairing.parseAddComputer(link("c=$claim&name=pc", "dreamshift")))
        assertEquals(AddComputer(claim, key, "pc"), Pairing.parseAddComputer(link("c=$claim&name=pc", "DreamShift")))
    }

    @Test
    fun theNameLosesControlAndFormatCharactersAndStaysShort() {
        // A line break, a tab and a right-to-left override are dropped.
        assertEquals("Evil PC", Pairing.parseAddComputer(link("c=$claim&name=Evil%0A%09%E2%80%AE%20PC"))!!.name)
        val long = "x".repeat(80)
        assertEquals("x".repeat(60), Pairing.parseAddComputer(link("c=$claim&name=$long"))!!.name)
        // Cut at whole characters: 59 letters and an emoji (two UTF-16 units) still fit.
        val emoji = "y".repeat(59) + "%F0%9F%98%80" + "zzz"
        assertEquals("y".repeat(59) + "😀", Pairing.parseAddComputer(link("c=$claim&name=$emoji"))!!.name)
        // Space before the cut is trimmed away.
        assertEquals("a", Pairing.parseAddComputer(link("c=$claim&name=a" + "%20".repeat(70) + "b"))!!.name)
    }

    @Test
    fun refusesEverythingElse() {
        val bad = listOf(
            "",
            "not a link",
            claim,
            link("name=pc"),                                   // no claim
            link("c="),                                         // empty claim
            link("c=${claim}x"),                                // too long
            link("c=${claim.dropLast(1)}"),                     // too short
            link("c=tdc2_" + claim.removePrefix("tdc1_")),      // another version
            link("c=" + claim.replace("A", "%2B")),             // a sign the token never has
            link("c=$claim&c=$claim"),                          // twice
            link("c=$claim&name=%zz"),                          // broken escape
            "https://add-computer?c=$claim",
            "taskdesk://join?c=$claim",
            "taskdesk://add-computer/more?c=$claim",
            "taskdesk://user@add-computer?c=$claim",
            "taskdesk://add-computer:80?c=$claim",
            "taskdesk://add-computer",
            link("c=$claim", withKey = false),                  // no key
            link("c=$claim&k=", withKey = false),               // empty key
            link("c=$claim&k=${key.drop(1)}", withKey = false), // short key
            link("c=$claim&k=${key}A", withKey = false),        // long key
            link("c=$claim&k=$key"),                            // key twice
            link("c=$claim&k=${key.dropLast(1)}%3D", withKey = false), // with "=" padding
            link("c=$claim&k=${key.dropLast(1)}=", withKey = false),   // with a raw "="
            link("c=$claim&k=$key%0A", withKey = false),        // a line break after it
            link("c=$claim&k=${key.dropLast(1)}%2B", withKey = false), // base64 instead of base64url
        )
        for (s in bad) assertNull(s, Pairing.parseAddComputer(s))
        // A join link is still a join link, not a computer code.
        assertNotNull(Pairing.parseJoin("taskdesk://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A80&key=k"))
        assertNull(Pairing.parseAddComputer("taskdesk://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A80&key=k"))
    }
}
