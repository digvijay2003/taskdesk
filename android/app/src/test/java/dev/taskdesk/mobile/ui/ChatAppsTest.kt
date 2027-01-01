package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.api.ApiException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Settings › Messenger apps (loadChatApps): an older server without the messenger settings leaves the section out. */
class ChatAppsTest {
    @Test fun anOlderServerLeavesTheSectionOut() = runBlocking {
        val old: SettingsCall = { _, _, _ -> throw ApiException(404, "Not found") }
        assertNull(loadChatApps(old))
    }

    @Test fun theAssistantOffListsNoMessengers() = runBlocking {
        val off: SettingsCall = { path, _, _ ->
            if (path == "/api/settings/personal") """{"features":{"assistant":false}}""" else throw ApiException(404, "Not found")
        }
        assertEquals(ChatApps(false, emptyList()), loadChatApps(off))
    }
}
