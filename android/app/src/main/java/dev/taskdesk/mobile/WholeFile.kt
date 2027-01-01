package dev.taskdesk.mobile

import java.io.File
import java.io.FileOutputStream

/**
 * Writing a file whole on the phone, the app's counterpart of the service's kit/lib/writeatomic.cjs: the data goes
 * into a temp file of its own beside the target (two writers at once never share one), is flushed to disk and then
 * moved over the target. A reader sees the old or the new file, never a cut-off one; a failure leaves the old file and
 * no temp file. Tested (WholeFileTest).
 */
object WholeFile {
    /** Writes through `write`, which says whether what it wrote is whole (false: nothing is moved). True when it landed. */
    fun write(target: File, write: (FileOutputStream) -> Boolean): Boolean {
        val folder = target.absoluteFile.parentFile ?: return false
        folder.mkdirs()
        // Only the start of a long name: the temp name must still fit the system's 255 bytes.
        val tmp = File.createTempFile(".${target.name.take(60)}.", ".tmp", folder)
        try {
            val whole = FileOutputStream(tmp).use { out ->
                write(out).also { if (it) { out.flush(); out.fd.sync() } }
            }
            return whole && tmp.renameTo(target)
        } finally {
            tmp.delete()
        }
    }

    fun writeText(target: File, text: String): Boolean = write(target) { it.write(text.toByteArray()); true }
}
