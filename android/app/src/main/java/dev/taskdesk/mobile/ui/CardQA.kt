package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.api.CardQuestion
import dev.taskdesk.mobile.tr

/**
 * Questions on a card (server/cardqa.ts; docs/cards.md "Questions on a card"), like the web's CardQA.tsx: under an
 * option (or a whole stack card) the person's questions and the agent's answers, and the small field to ask one. "?"
 * next to an option opens the field; Send (or the keyboard's send) posts it, empty text asks for the default
 * explanation where that is allowed. Nothing is picked; the card keeps its buttons.
 */
object CardQA {
    /** The questions of one option (`option` a number), or of the whole card (`option` null: questions without one). */
    fun questionsFor(qa: List<CardQuestion>?, option: Int?): List<CardQuestion> = qa.orEmpty().filter { it.option == option }
}

/** The questions and answers under an option or a card: a quiet indented thread. */
@Composable
fun QuestionThread(qa: List<CardQuestion>?, option: Int?, modifier: Modifier = Modifier) {
    val list = CardQA.questionsFor(qa, option)
    if (list.isEmpty()) return
    val p = LocalPalette.current
    Column(modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp, top = 4.dp, bottom = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        list.forEach { q ->
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(tr("You"), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, color = p.inkFaint)
                    Text(q.q, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                }
                val a = q.a
                if (a != null) {
                    Markdown(a, card = true)
                    q.media?.takeIf { it.isNotEmpty() }?.let { MediaList(it) }
                } else {
                    ShimmerText(tr("The agent answers…"), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}
