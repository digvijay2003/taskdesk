package dev.taskdesk.mobile

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import kotlinx.coroutines.flow.MutableStateFlow
import java.io.FileOutputStream
import java.util.Locale
import java.util.concurrent.LinkedBlockingQueue
import kotlin.concurrent.thread

/**
 * Dictation's live text, like ios/Dreamshift/LiveText.swift: while you speak, the phone's own speech recognizer shows a
 * quick preview (on the device when it can); the final text always comes from Dreamshift (POST /api/dictate, then the
 * clean-up). Android 13 and newer: the recognizer reads the same recording through a pipe (`EXTRA_AUDIO_SOURCE`), so the
 * mic is used once. Older Android: no preview.
 */
object LiveText {
    /** "auto" (the phone's language when the app speaks it, else English: SettingsRules.liveLocale) or one of the app's languages. */
    val languages get() = listOf("auto" to tr("The phone's language"), "de-DE" to tr("German"), "en-US" to tr("English"), "es-ES" to tr("Spanish"), "fr-FR" to tr("French"))
    val language = MutableStateFlow("auto")

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("behavior", 0)
    fun load(ctx: Context) { language.value = prefs(ctx).getString("liveLocale", "auto") ?: "auto" }
    fun set(ctx: Context, id: String) { language.value = id; prefs(ctx).edit().putString("liveLocale", id).apply() }

    fun name(id: String) = languages.firstOrNull { it.first == id }?.second ?: id
}

/** One live preview: `feed` the recording's PCM chunks (16 kHz mono 16-bit), `onText` gets the text so far. */
class LiveTranscriber(private val ctx: Context, private val onText: (String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var write: ParcelFileDescriptor? = null
    private val queue = LinkedBlockingQueue<ByteArray>()
    @Volatile private var running = false
    private val done = mutableListOf<String>()

    /** Starts on the main thread; false when this phone cannot show a preview (then nothing else happens). */
    fun start(): Boolean {
        if (Build.VERSION.SDK_INT < 33) return false
        val r = runCatching {
            if (SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)) SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
            else if (SpeechRecognizer.isRecognitionAvailable(ctx)) SpeechRecognizer.createSpeechRecognizer(ctx)
            else null
        }.getOrNull() ?: return false
        val (read, w) = ParcelFileDescriptor.createPipe().let { it[0] to it[1] }
        write = w
        recognizer = r
        running = true
        r.setRecognitionListener(object : RecognitionListener {
            override fun onPartialResults(b: Bundle?) { show(b, final = false) }
            override fun onSegmentResults(b: Bundle) { show(b, final = true) }
            override fun onResults(b: Bundle?) { show(b, final = true) }
            override fun onEndOfSegmentedSession() {}
            override fun onError(error: Int) { stop() } // no preview, the recording goes on
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val lang = SettingsRules.liveLocale(LiveText.language.value, Locale.getDefault().language)
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, read)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, Wav.RATE)
            putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
        }
        runCatching { r.startListening(i) }.onFailure { stop(); return false }
        // The pipe is written on a thread of its own: a recognizer that does not read must never hold up the recording.
        thread(name = "live-text") {
            runCatching {
                FileOutputStream(w.fileDescriptor).use { out ->
                    while (running) {
                        val chunk = queue.poll(200, java.util.concurrent.TimeUnit.MILLISECONDS) ?: continue
                        out.write(chunk)
                    }
                }
            }
            runCatching { w.close() }
            runCatching { read.close() }
        }
        return true
    }

    /** From the recorder's thread. Drops audio when the recognizer falls far behind. */
    fun feed(buf: ByteArray, n: Int) {
        if (!running || queue.size > 200) return
        queue.offer(buf.copyOf(n))
    }

    private fun show(b: Bundle?, final: Boolean) {
        val text = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
        if (final) { if (text.isNotBlank()) done += text; onText(SettingsRules.liveJoin(done, "")) }
        else onText(SettingsRules.liveJoin(done, text))
    }

    /** Ends the preview (any thread). */
    fun stop() {
        running = false
        queue.clear()
        main.post {
            recognizer?.runCatching { cancel(); destroy() }
            recognizer = null
        }
    }
}
