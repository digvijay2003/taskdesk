package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.AgentText
import dev.taskdesk.mobile.ChatPerf
import dev.taskdesk.mobile.DeltaMerge

/** The agent's text while it writes, where its message will be (the push stream's `delta`, AgentText.kt): the same
 *  look as the message (AssistantEventBlock), the finished paragraphs as Markdown, the one being written as plain
 *  text. Only this composable collects the text, so an update recomposes the bubble, not the chat (ChatFlowsTest).
 *  The chat follows it to the end while the person is at its newest part (ChatScreen). The iPhone's `StreamingBubble`. */
@Composable
fun StreamingBubble(live: AgentText) {
    SideEffect { ChatPerf.composed(ChatPerf.Scope.STREAM) }
    val shown by live.shown.collectAsState()
    if (shown.isEmpty()) return
    val p = LocalPalette.current
    val parts = remember(shown) { DeltaMerge.split(shown) }
    Column(
        Modifier.fillMaxWidth().testTag("streaming-bubble"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (parts.done.isNotEmpty()) Markdown(parts.done, Modifier.fillMaxWidth())
        if (parts.tail.isNotEmpty()) Text(parts.tail, style = MaterialTheme.typography.bodyLarge, color = p.ink)
    }
}
