package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.api.ApiException
import dev.taskdesk.mobile.api.SpeechPrefs
import dev.taskdesk.mobile.api.SpeechState
import dev.taskdesk.mobile.api.SpeechStatus
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Settings › Voice (SpeechSettings): an older server has no GET /api/speech, so the page reads only the choices. */
class SpeechSettingsTest {
    private val saved = SpeechState(SpeechPrefs(languages = listOf("de")), "de")

    @Test fun anOlderServerReadsOnlyTheChoices() = runBlocking {
        val s = SpeechSettings(load = { saved }, save = null, loadStatus = { throw ApiException(404, "Not found") })
        s.read()
        assertNull(s.status)
        assertEquals(saved, s.state)
        assertEquals(listOf("de"), s.prefs.languages)
    }

    @Test fun aServerWithTheStatusTakesItsPrefs() = runBlocking {
        val status = SpeechStatus(supported = true, prefs = SpeechPrefs(languages = listOf("en")), appLanguage = "en")
        val s = SpeechSettings(load = { saved }, save = null, loadStatus = { status })
        s.read()
        assertEquals(status, s.status)
        assertEquals(SpeechState(SpeechPrefs(languages = listOf("en")), "en"), s.state)
    }
}
