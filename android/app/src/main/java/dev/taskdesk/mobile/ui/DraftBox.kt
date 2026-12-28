package dev.taskdesk.mobile.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * The reply box's text, held by the chat but read only by the reply box (like the iPhone's DraftBox): ChatScreen keeps
 * this one object per chat and reads `text` only in callbacks and effects, so a keystroke recomposes the text field
 * (`ChatReplyBox`), not the chat with every row and card. Saved per task by ChatScreen (Drafts.kt) as before.
 */
@Stable
class DraftBox(initial: String) {
    var text by mutableStateOf(initial)
}
