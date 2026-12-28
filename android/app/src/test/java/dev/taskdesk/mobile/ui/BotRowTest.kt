package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import dev.taskdesk.mobile.api.BotStats
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Bot rows on mobile show only the Bot face and name, like the desktop sidebar (no status, metric, or budget subtitles). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BotRowTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `renders only bot names without subtitles or spend`() {
        val assistant = BotStats(
            id = "pa",
            title = "Personal Assistant",
            bot = BotStats.Info(name = "Personal Assistant", metric = BotStats.Metric("80 messages this week · 7 routines", 1.0)),
            channel = "whatsapp",
        )
        val manager = BotStats(
            id = "im",
            title = "Inbox manager",
            bot = BotStats.Info(name = "Inbox manager", metric = BotStats.Metric("798 looked at this week", 1.0)),
            channel = "inbox",
            ib = BotStats.InboxStats(on = true, waiting = 3, looked = 798, drafts = 4),
        )
        val regular = BotStats(
            id = "oss",
            title = "Dreamshift OSS Manager",
            bot = BotStats.Info(name = "Dreamshift OSS Manager", level = 3, metric = BotStats.Metric("215 PRs open", 1.0)),
            working = true,
            spent = 12.0,
            budget = 150.0,
        )

        compose.setContent {
            DreamshiftTheme {
                Column {
                    BotRow(assistant) {}
                    BotRow(manager) {}
                    BotRow(regular) {}
                }
            }
        }

        compose.onNodeWithText("Personal Assistant").assertIsDisplayed()
        compose.onNodeWithText("Inbox manager").assertIsDisplayed()
        compose.onNodeWithText("Dreamshift OSS Manager").assertIsDisplayed()

        compose.onNodeWithText("80 messages this week", substring = true).assertDoesNotExist()
        compose.onNodeWithText("In WhatsApp", substring = true).assertDoesNotExist()
        compose.onNodeWithText("In your Inbox", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Working", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Idle", substring = true).assertDoesNotExist()
        compose.onNodeWithText("$12 / $150", substring = true).assertDoesNotExist()
    }
}
