package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ApiException

/**
 * One attachment's upload with two more tries after a passing server error (5xx, 408, 429), like the web
 * (web/uploadfile.ts) and the iPhone (AttachmentDraft.swift). A lost connection is already tried again inside
 * `Api.sendRaw`; a refusal (413 too large, 403) is not tried again. A failure names the file, so "Not sent" says which.
 */
object UploadRetry {
    /** Waits before the 2nd and 3rd try (web/uploadfile.ts RETRY_WAITS). */
    val WAITS = listOf(800L, 2500L)

    fun retryable(e: Throwable): Boolean = e is ApiException && (e.code >= 500 || e.code == 408 || e.code == 429)

    suspend fun <T> run(name: String, wait: suspend (Long) -> Unit = { kotlinx.coroutines.delay(it) }, upload: suspend () -> T): T {
        var tries = 0
        while (true) {
            try {
                return upload()
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                if (retryable(e) && tries < WAITS.size) {
                    wait(WAITS[tries++])
                    continue
                }
                ErrorLog.add("Upload failed: ${e.message}", e) // i18n-ignore: a log line for the bug report, not UI
                throw IllegalStateException(tr("{name} did not upload: {why}", "name" to name, "why" to (e.message ?: tr("no answer."))), e)
            }
        }
    }
}
