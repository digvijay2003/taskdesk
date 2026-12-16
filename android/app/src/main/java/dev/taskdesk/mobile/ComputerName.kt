package dev.taskdesk.mobile

/**
 * A computer's display name, the only name people see (CLAUDE.md "Rules"; web/device.ts `computerLabel`, iOS
 * ComputerName.swift): the name its own system gives it (`label` from the server: macOS's Computer Name), else its
 * hostname made readable. The raw hostname stays for matching only.
 */
object ComputerName {
    /** "Alices-MacBook-Pro-2.fritz.box" → "Alices MacBook Pro" (a name macOS made: capital and small letters); plain
     *  hostnames ("ip-10-0-1-5", "DESKTOP-7QK2F1M", "alices-mac") and IP addresses keep their form. */
    fun pretty(host: String): String {
        val h = host.trim()
        if (h.isEmpty() || h.contains(':') || h.all { it.isDigit() || it == '.' }) return h
        val first = h.substringBefore('.').ifEmpty { h }
        if (first.none { it.isLowerCase() } || first.none { it.isUpperCase() }) return first
        val s = first.replace(Regex("-\\d+$"), "").replace(Regex("[-_]+"), " ").trim()
        return s.ifEmpty { first }
    }

    /** The display name from what the server sent: its `label` first, else the first hostname or name made readable. */
    fun label(label: String?, vararg names: String?): String {
        label?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
        return names.firstOrNull { !it.isNullOrBlank() }?.let { pretty(it) } ?: tr("A computer")
    }
}
