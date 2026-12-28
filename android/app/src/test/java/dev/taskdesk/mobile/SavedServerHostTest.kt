package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

/** The address a saved server shows (the switcher, Settings › Environments): on the Dreamshift network every phone
 *  listener has the same name, so the server's own control host tells two servers apart (like the iPhone). */
class SavedServerHostTest {
    private fun onNet(control: String, name: String = "") =
        ServerEntry(id = "net:x", name = name, host = "phone.mesh.example", meshControl = control, meshTarget = "phone.mesh.example:5272")

    @Test fun networkServerShowsItsControlHost() {
        assertEquals("192-0-2-10.sslip.io", onNet("https://192-0-2-10.sslip.io").saved.host)
        assertEquals("server.example.com", onNet("https://server.example.com:443").shownHost)
    }

    @Test fun twoServersWithOneNameStayApart() {
        val labels = Servers.labels(listOf(onNet("https://a.example.com", "Alice's server").saved, onNet("https://b.example.com", "Alice's server").saved))
        assertEquals(listOf("Alice's server (a.example.com)", "Alice's server (b.example.com)"), labels)
    }

    @Test fun withoutTheNetworkTheHostStays() {
        assertEquals("192.0.2.7", ServerEntry(id = "phone://192.0.2.7:5272", host = "192.0.2.7").saved.host)
    }
}
