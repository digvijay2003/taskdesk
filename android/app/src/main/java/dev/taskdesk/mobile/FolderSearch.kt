package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Folder
import java.text.Normalizer

/**
 * The rows of the folder search (Settings › Default folder), like the web's FolderPicker (web/NewSession.tsx): a typed
 * path (starts with ~ or /) first, then the folders whose path has the search text, recent ones before the repositories.
 */
object FolderSearch {
    data class Row(val path: String, val recent: Boolean, val typed: Boolean)

    fun fold(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase()

    fun rows(folders: List<Folder>, q: String): List<Row> {
        val t = q.trim()
        val needle = fold(t)
        val match = folders.filter { needle.isEmpty() || fold(it.path).contains(needle) }.map { Row(it.path, it.recent, false) }
        val typed = if ((t.startsWith("~") || t.startsWith("/")) && folders.none { it.path == t }) listOf(Row(t, false, true)) else emptyList()
        return typed + match.filter { it.recent } + match.filter { !it.recent }
    }
}
