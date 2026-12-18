package dev.taskdesk.mobile

import java.net.URI

/** One saved server as the shared rules see it: the device's own key, its name (may be empty) and its host. */
data class SavedServer(val id: String, val name: String, val host: String)

/**
 * The saved servers of this phone: one list in the order they were added, one current entry. The rules of
 * web/servers.ts (the cases in web/servers.cases.json run by ServersTest here, the web and the iPhone's
 * ServersTests): change them together.
 */
object Servers {
    private val DEFAULT_PORT = mapOf("https:" to "443", "http:" to "80")
    private val SCHEME = Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE)
    private val PARTS = Regex("^([a-z][a-z0-9+.-]*:)//([^/?#]*)", RegexOption.IGNORE_CASE)

    /** A server's key from its address: lowercase, no path, no default port; an address without a scheme is https. */
    fun key(address: String): String {
        var s = address.trim()
        if (!SCHEME.containsMatchIn(s)) s = "https://$s"
        val m = PARTS.find(s) ?: return s.lowercase()
        val scheme = m.groupValues[1].lowercase()
        var host = m.groupValues[2].lowercase()
        val port = Regex(":(\\d+)$").find(host)?.groupValues?.get(1)
        if (port != null && DEFAULT_PORT[scheme] == port) host = host.dropLast(port.length + 1)
        return "$scheme//$host"
    }

    /** The key of a pairing: "net:<control host>" on the Dreamshift network, else the phone listener's address. */
    fun idOf(p: Pairing): String {
        val m = p.mesh
        if (m != null) return "net:" + (runCatching { URI(m.control).host }.getOrNull() ?: m.control).lowercase()
        return key("phone://${p.host}:${p.port}")
    }

    /** Adds a server at the end, or updates a known one in its place (an empty name keeps the old name). */
    fun upsert(list: List<SavedServer>, add: SavedServer): List<SavedServer> {
        val i = list.indexOfFirst { it.id == add.id }
        if (i < 0) return list + add
        return list.toMutableList().also { it[i] = add.copy(name = add.name.ifEmpty { list[i].name }) }
    }

    data class Removed<T>(val list: List<T>, val current: String?)

    /** Removes a server; when it was the current one, the next becomes current (or the one before, or none). */
    fun <T> remove(list: List<T>, current: String?, id: String, idOf: (T) -> String): Removed<T> {
        val i = list.indexOfFirst { idOf(it) == id }
        if (i < 0) return Removed(list, current)
        val next = list.filterIndexed { j, _ -> j != i }
        if (current != id) return Removed(next, current)
        val pick = next.getOrNull(i) ?: next.getOrNull(i - 1)
        return Removed(next, pick?.let(idOf))
    }

    /** What the switcher shows: the name, the host when there is none, and the host after a name two servers share. */
    fun labels(list: List<SavedServer>): List<String> {
        val count = list.filter { it.name.isNotEmpty() }.groupingBy { it.name }.eachCount()
        return list.map { s -> if (s.name.isEmpty()) s.host else if ((count[s.name] ?: 0) > 1) "${s.name} (${s.host})" else s.name }
    }
}
