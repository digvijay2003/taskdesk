package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files

/** WholeFile: the new text lands whole, a failed or refused write leaves the old file, no temp file stays. */
class WholeFileTest {
    private val dir = Files.createTempDirectory("whole").toFile()

    @Test fun writesWholeAndLeavesNoTempFile() {
        val target = File(dir, "sub/chat-1.json")
        assertTrue(WholeFile.writeText(target, "one"))
        assertTrue(WholeFile.writeText(target, "two"))
        assertEquals("two", target.readText())
        assertEquals(listOf("chat-1.json"), target.parentFile!!.list()!!.toList())
    }

    @Test fun aFailedOrRefusedWriteKeepsTheOldFile() {
        val target = File(dir, "setup.rec")
        WholeFile.writeText(target, "old")
        assertTrue(runCatching { WholeFile.write(target) { it.write(1); throw IOException("cut off") } }.isFailure)
        assertFalse(WholeFile.write(target) { it.write(1); false })
        assertEquals("old", target.readText())
        assertEquals(listOf("setup.rec"), dir.list()!!.toList())
    }

    @Test fun aLongNameFits() {
        val target = File(dir, "x".repeat(240) + ".json")
        assertTrue(WholeFile.writeText(target, "long"))
        assertEquals("long", target.readText())
    }
}
