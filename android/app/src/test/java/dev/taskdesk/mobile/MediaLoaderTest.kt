package dev.taskdesk.mobile

import dev.taskdesk.mobile.ui.MediaLoader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Two loads of the same media at once (#5619): each writes its own temp file, only a whole one lands in the cache. */
class MediaLoaderTest {
    private val dir = Files.createTempDirectory("media").toFile()

    @Test fun concurrentDownloadsNeverMixAndLeaveNoTempFiles() {
        val target = File(dir, "abc.png")
        val a = ByteArray(64 * 1024) { 'a'.code.toByte() }
        val b = ByteArray(64 * 1024) { 'b'.code.toByte() }
        val bothWriting = CountDownLatch(2)
        val pool = Executors.newFixedThreadPool(2)
        val runs = listOf(a, b).map { bytes ->
            pool.submit<File?> {
                MediaLoader.saveDownload(target) { out ->
                    out.write(bytes, 0, bytes.size / 2)
                    bothWriting.countDown()
                    bothWriting.await(5, TimeUnit.SECONDS)
                    out.write(bytes, bytes.size / 2, bytes.size - bytes.size / 2)
                }
            }
        }
        runs.forEach { assertEquals(target, it.get(10, TimeUnit.SECONDS)) }
        pool.shutdown()
        val kept = target.readBytes()
        assertTrue("one whole download, not a mix", kept.contentEquals(a) || kept.contentEquals(b))
        assertEquals(listOf("abc.png"), dir.list()!!.toList())
    }

    @Test fun failedOrEmptyDownloadLeavesNothing() {
        val target = File(dir, "voice.wav")
        val failed = runCatching { MediaLoader.saveDownload(target) { it.write(ByteArray(10)); throw IOException("cut off") } }
        assertTrue(failed.isFailure)
        assertNull(MediaLoader.saveDownload(target) { })
        assertEquals(emptyList<String>(), dir.list()!!.toList())
    }
}
