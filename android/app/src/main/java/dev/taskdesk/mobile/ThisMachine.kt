package dev.taskdesk.mobile

/**
 * Whether a host is this device itself: the port of kit/lib/localaddr.mjs isThisMachine (localhost, any name under
 * .localhost, 127.0.0.0/8, 0.0.0.0, ::1, :: and their IPv4-mapped forms; brackets, any case, a trailing dot). The
 * cases are in web/localaddr.cases.json (`thisMachine`), the same ones kit/test/localaddr.test.mjs and the iPhone's
 * ThisMachineTests run.
 */
object ThisMachine {
    private val OCTET = Regex("^(0|[1-9][0-9]{0,2})$")
    private val HEX = Regex("^[0-9a-f]{1,4}$")

    fun host(host: String): Boolean {
        val h = host.lowercase().removePrefix("[").removeSuffix("]").removeSuffix(".")
        if (h == "localhost" || h.endsWith(".localhost") || h == "0.0.0.0" || h == "::1" || h == "::") return true
        if (h.startsWith("::ffff:")) {
            val n = mapped(h.removePrefix("::ffff:"))
            if (n != null) return n shr 24 == 127L || n == 0L
        }
        val n = v4Number(h) ?: return false
        return n shr 24 == 127L
    }

    /** a.b.c.d as a number, or null when it is no IPv4 address as a URL writes it (0 to 255, no leading zero). */
    private fun v4Number(h: String): Long? {
        val p = h.split(".")
        if (p.size != 4) return null
        var n = 0L
        for (x in p) {
            if (!OCTET.matches(x) || x.toInt() > 255) return null
            n = n * 256 + x.toInt()
        }
        return n
    }

    /** The IPv4 number after "::ffff:": dotted (127.0.0.1) or as two hex groups (7f00:1, as a URL writes it). */
    private fun mapped(rest: String): Long? {
        v4Number(rest)?.let { return it }
        val g = rest.split(":")
        if (g.size != 2 || !HEX.matches(g[0]) || !HEX.matches(g[1])) return null
        return g[0].toLong(16) * 65536 + g[1].toLong(16)
    }
}
