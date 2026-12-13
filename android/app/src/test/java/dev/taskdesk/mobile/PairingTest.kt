package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingTest {
    private val token = "a".repeat(40)

    @Test
    fun tailnetOnly() {
        assertTrue(Pairing.isTailnet("100.64.0.1"))
        assertTrue(Pairing.isTailnet("100.127.255.254")) // private-scan: allow range edge in a test, no real host
        assertTrue(Pairing.isTailnet("box.tailXXXX.ts.net"))
        assertFalse(Pairing.isTailnet("100.63.0.1")) // private-scan: allow just below the tailnet range, test only
        assertFalse(Pairing.isTailnet("100.128.0.1")) // private-scan: allow just above the tailnet range, test only
        assertFalse(Pairing.isTailnet("192.0.2.1"))
        assertFalse(Pairing.isTailnet("example.com"))
        assertFalse(Pairing.isTailnet("ts.net"))
        assertFalse(Pairing.isTailnet("100.64.0.256"))
    }

    @Test
    fun parsesTheLink() {
        assertEquals(Pairing("100.64.0.7", 5272, token), Pairing.parse("taskdesk://pair?host=100.64.0.7&port=5272&token=$token"))
        assertEquals(Pairing("100.64.0.7", Pairing.DEFAULT_PORT, token), Pairing.parse("  taskdesk://pair?host=100.64.0.7&token=$token\n"))
        assertNull(Pairing.parse("taskdesk://pair?host=192.0.2.1&token=$token"))
        assertNull(Pairing.parse("taskdesk://pair?host=100.64.0.7&token=short"))
        assertNull(Pairing.parse("https://example.com/pair?host=100.64.0.7&token=$token"))
        assertNull(Pairing.parse("not a link"))
    }

    @Test
    fun parsesAJoinCode() {
        val link = "taskdesk://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A5272&key=abc123def456&token=$token"
        val j = Pairing.parseJoin(link)!!
        assertEquals(Pairing("taskdesk", 5272, token, MeshLink("https://mesh.example.com", "taskdesk:5272")), j.pairing)
        assertEquals("abc123def456", j.key)
        assertEquals("Taskdesk network · taskdesk", j.pairing.baseUrl)
        // The key never shows in a log line.
        assertFalse(j.toString().contains("abc123def456"))
        // Not a pairing link, and a pairing link is no invite link.
        assertNull(Pairing.parse(link))
        assertNull(Pairing.parseJoin("taskdesk://pair?host=100.64.0.7&token=$token"))
    }

    @Test
    fun refusesBadJoinCodes() {
        fun j(control: String = "https://mesh.example.com", target: String = "taskdesk:5272", key: String = "k1", t: String = token) =
            Pairing.parseJoin("taskdesk://join?control=${java.net.URLEncoder.encode(control, "UTF-8")}&target=${java.net.URLEncoder.encode(target, "UTF-8")}&key=$key&token=$t")
        assertTrue(j() != null)
        assertNull(j(control = "http://mesh.example.com"))           // control must be TLS
        assertNull(j(control = "https://user@mesh.example.com"))
        assertNull(j(control = "https://mesh.example.com/x?y=1"))
        assertNull(j(target = "taskdesk"))                           // no port
        assertNull(j(target = "taskdesk:0"))
        assertNull(j(target = "evil.example.com/x:5272"))
        assertNull(j(target = "-bad:5272"))
        assertNull(j(key = ""))
        assertNull(j(key = "a%20b"))
        assertNull(j(t = "short"))
        assertNull(Pairing.parseJoin("taskdesk://join?target=taskdesk%3A5272&key=k&token=$token"))
    }

    @Test
    fun aComputerCodeNeedsAToken() {
        // As scripts/server/mesh.sh --join prints it (a new server's setup, sudo taskdesk-join, Add a computer): no token.
        // The phone joins the web UI on :80 and asks for its own token (Store.join, docs/phone-setup.md).
        val computer = "taskdesk://join?control=https%3A%2F%2F192-0-2-10.sslip.io&target=taskdesk%3A80&key=abc123def456" // gitleaks:allow test value, no real key
        val j = Pairing.parseJoin(computer)!!
        assertTrue(j.needsToken)
        assertEquals(Pairing("taskdesk", 80, "", MeshLink("https://192-0-2-10.sslip.io", "taskdesk:80")), j.pairing)
        assertEquals("abc123def456", j.key)
        assertTrue(Pairing.parseJoin("  $computer\n")!!.needsToken)
        assertTrue(Pairing.parseJoin("$computer&token=")!!.needsToken)
        // A phone code still pairs at once, and a broken token is still refused.
        val phone = Pairing.parseJoin("$computer&token=$token")!!
        assertFalse(phone.needsToken)
        assertEquals(token, phone.pairing.token)
        assertNull(Pairing.parseJoin("$computer&token=short"))
        assertNull(Pairing.parseJoin("taskdesk://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A80"))
        assertNull(Pairing.parseJoin("https://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A80&key=k"))
        assertEquals("Not a Taskdesk network invite link.", Pairing.joinLinkError("taskdesk://join?control=https%3A%2F%2Fmesh.example.com"))
    }

    @Test
    fun theTokenReplyMakesThePairing() {
        val control = "https://mesh.example.com"
        val p = Pairing.fromTokenReply(control, 200, """{"token":"$token","target":"taskdesk:5272"}""")
        assertEquals(Pairing("taskdesk", 5272, token, MeshLink(control, "taskdesk:5272")), p)
        // The server's words on a refusal; a reply without a usable token or target is refused too.
        val refused = runCatching { Pairing.fromTokenReply(control, 409, """{"error":"This server is not on the Taskdesk network."}""") }.exceptionOrNull()
        assertEquals("This server is not on the Taskdesk network.", refused?.message)
        assertEquals("Error 403", runCatching { Pairing.fromTokenReply(control, 403, "") }.exceptionOrNull()?.message)
        assertTrue(runCatching { Pairing.fromTokenReply(control, 200, """{"token":"short","target":"taskdesk:5272"}""") }.isFailure)
        assertTrue(runCatching { Pairing.fromTokenReply(control, 200, """{"token":"$token","target":"evil/x:5272"}""") }.isFailure)
        assertTrue(runCatching { Pairing.fromTokenReply(control, 200, """{"token":"$token"}""") }.isFailure)
    }
}
