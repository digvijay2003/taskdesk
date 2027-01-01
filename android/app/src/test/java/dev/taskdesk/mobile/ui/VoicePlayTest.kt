package dev.taskdesk.mobile.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.api.Api
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowMediaPlayer
import org.robolectric.shadows.util.DataSource
import java.io.File
import java.io.IOException
import java.security.MessageDigest

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class VoicePlayTest {
    @get:Rule val compose = createComposeRule()
    @get:Rule val cache = TemporaryFolder()

    @Test
    fun unreadableRecordingReleasesThePlayerAndCanBeRetried() {
        val id = "broken-recording"
        val key = MessageDigest.getInstance("SHA-256").digest("voice:$id".toByteArray())
            .take(16).joinToString("") { "%02x".format(it) }
        val file = File(cache.newFolder("media"), "$key.wav").apply { writeText("not a recording") }
        ShadowMediaPlayer.addException(DataSource.toDataSource(file.path), IOException("Unreadable recording"))
        val players = mutableListOf<ShadowMediaPlayer>()
        ShadowMediaPlayer.setCreateListener { _, player -> players += player }
        compose.setContent {
            CompositionLocalProvider(LocalMedia provides MediaLoader(Api(Pairing.demo), cache.root)) {
                VoicePlay(id, null)
            }
        }

        repeat(2) {
            compose.onNodeWithContentDescription("Play").performClick()
            compose.onNodeWithContentDescription("Play").assertExists()
            compose.runOnIdle {
                assertEquals(it + 1, players.size)
                assertEquals(ShadowMediaPlayer.State.END, players.last().state)
            }
        }
    }
}
