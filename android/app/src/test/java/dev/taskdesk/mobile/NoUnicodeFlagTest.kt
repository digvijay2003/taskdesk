package dev.taskdesk.mobile

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Android's regex is ICU, which takes only the inline flags i, m, s, x and w: `(?U)` (or `Pattern.UNICODE_CHARACTER_CLASS`)
 * throws a PatternSyntaxException on a real phone, and in an object's property it breaks every use of that object. The
 * JVM these unit tests run on accepts both, so no other test can see it: this one reads the app's sources. For
 * JavaScript's `\s` use JsSpace.CLASS.
 */
class NoUnicodeFlagTest {
    // An inline flag group with U, as (?U), (?iU) or (?U:, and the Pattern flag by name.
    private val FLAG = Regex("""\(\?[a-zA-Z]*U[a-zA-Z]*[:)]|UNICODE_CHARACTER_CLASS""")

    /** A line without its comment, so a note about the trap may name it. */
    private fun code(line: String): String {
        val t = line.trimStart()
        if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return ""
        val i = line.indexOf(" // ")
        return if (i >= 0) line.substring(0, i) else line
    }

    @Test
    fun noUnicodeFlagInTheApp() {
        val root = listOf(File("src/main"), File("app/src/main")).first { it.isDirectory }
        val files = root.walkTopDown().filter { it.isFile && (it.extension == "kt" || it.extension == "java") }.toList()
        assertTrue("found the sources", files.size > 50)
        val hits = files.flatMap { f ->
            f.readLines().mapIndexedNotNull { n, line -> if (FLAG.containsMatchIn(code(line))) "${f.path}:${n + 1}: ${line.trim()}" else null }
        }
        assertEquals("(?U) / UNICODE_CHARACTER_CLASS crash on Android (ICU); use JsSpace.CLASS", emptyList<String>(), hits)
    }

    @Test
    fun theScanSeesTheFlag() {
        assertTrue(FLAG.containsMatchIn(code("""    private val X = Regex("(?U)[\\s]")""")))
        assertTrue(FLAG.containsMatchIn(code("""    val y = Regex("(?iU)a")""")))
        assertTrue(FLAG.containsMatchIn(code("""    Pattern.compile(s, Pattern.UNICODE_CHARACTER_CLASS)""")))
        assertTrue(!FLAG.containsMatchIn(code("""    // Android's ICU refuses `(?U)`""")))
        assertTrue(!FLAG.containsMatchIn(code("""    val z = Regex("(?i)a")""")))
    }
}
