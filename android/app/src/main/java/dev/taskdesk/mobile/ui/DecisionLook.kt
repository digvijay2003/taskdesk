package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.layout.Layout
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.AssistChip
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Warning
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.tr

/*
 * The one look of every card that asks the person something (docs/cards.md "One look for every card", web
 * DecisionLook.tsx): an optional tag ("Approval", "Dreamshift suggests"), the question, its context, one list of rows
 * (options, commands, the passkey page) and the centred foot with "Question or instructions" and Skip. The decision
 * stack (StackCards.kt) is the same look with tiles under the foot. Text is never typed into the card: the foot and "?"
 * point the chat's reply box at the card (ComposerLink, CardTarget).
 */

enum class TagTone { plain, info, warn, lock }

/** The card itself: the stack's surface, line and padding. */
@Composable
fun DecisionCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    Column(
        modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

/** The small line above the question that says what kind of card this is: an icon chip and uppercase text. */
@Composable
fun CardTag(text: String, icon: ImageVector? = null, tone: TagTone = TagTone.plain) {
    val p = LocalPalette.current
    val (chip, ink) = when (tone) {
        TagTone.info -> p.info.copy(alpha = 0.14f) to p.info
        TagTone.warn -> p.warn.copy(alpha = 0.16f) to p.warn
        TagTone.lock -> p.surfaceStrong to p.ink
        TagTone.plain -> p.bubble to p.inkMuted
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (icon != null) Box(Modifier.size(18.dp).background(chip, RoundedCornerShape(4.dp)), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = ink, modifier = Modifier.size(12.dp)) // design-lint: allow the 12 dp icon in the 18 dp tag chip, as the web
        }
        Text(
            text.uppercase(), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp,
            color = if (tone == TagTone.warn) p.warn else p.inkFaint,
        )
    }
}

/** One list of rows with hairlines between them (the stack's option list). */
@Composable
fun DecisionRows(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).border(0.5.dp, p.line, RoundedCornerShape(10.dp)), content = content)
}

/** The hairline between two rows. */
@Composable
fun RowLine() {
    Box(Modifier.fillMaxWidth().background(LocalPalette.current.line).heightIn(min = 0.5.dp, max = 0.5.dp))
}

/** One row: the first (primary) one dark like the stack's first option. `trailing` sits beside the tappable part (a
 *  "?", a copy button), so its own tap never picks the row. */
@Composable
fun DecisionRow(
    first: Boolean,
    onClick: () -> Unit,
    enabled: Boolean = true,
    picked: Boolean = false,
    onClickLabel: String? = null,
    leading: (@Composable RowScope.() -> Unit)? = null,
    /** At the end of the tappable part (a command's play icon). */
    end: (@Composable RowScope.() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    body: @Composable ColumnScope.() -> Unit,
) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().background(if (first) p.ink else if (picked) p.bubble else p.surface),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).clickable(enabled = enabled, onClickLabel = onClickLabel, onClick = onClick)
                .padding(start = if (leading != null) 4.dp else 12.dp, end = if (trailing != null) 0.dp else 12.dp, top = 6.dp, bottom = 6.dp)
                .heightIn(min = 36.dp), // design-lint: allow the stack's row height, the same on every app
            verticalAlignment = Alignment.CenterVertically,
        ) {
            leading?.invoke(this)
            Column(Modifier.weight(1f).padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp), content = body)
            end?.invoke(this)
        }
        trailing?.invoke(this)
    }
}

/** A row's label and its line under it, in the row's colours (`first`: on the dark row). */
@Composable
fun RowText(label: String, desc: String? = null, first: Boolean = false, enabled: Boolean = true) {
    val p = LocalPalette.current
    Text(label, fontWeight = FontWeight.Medium, color = (if (first) p.onInk else p.ink).let { if (enabled) it else it.copy(alpha = 0.5f) })
    desc?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (first) p.onInk.copy(alpha = 0.72f) else p.inkMuted) }
}

/** The text colour on a row: light on the dark first row. */
@Composable
fun rowInk(first: Boolean, faint: Boolean = false): Color {
    val p = LocalPalette.current
    return if (first) p.onInk.copy(alpha = if (faint) 0.72f else 1f) else if (faint) p.inkMuted else p.ink
}

/** The foot of every card (docs/cards.md "Card buttons"): a line, then the buttons two by two across the card's width
 *  (CardFootRow). `lead` puts the card's own actions first (the done card's Start and Archive); Question or
 *  instructions and Skip follow. */
@Composable
fun CardFoot(onInstructions: (() -> Unit)?, onSkip: (() -> Unit)?, answer: Boolean = false, here: Boolean = false, line: Boolean = true, lead: (@Composable () -> Unit)? = null) {
    if (onInstructions == null && onSkip == null && lead == null) return
    Column(Modifier.fillMaxWidth().padding(top = 2.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (line) RowLine()
        CardFootRow {
            lead?.invoke()
            if (onInstructions != null) CardButton(if (answer) tr("Write your answer") else tr("Question or instructions"), onInstructions, picked = here)
            if (onSkip != null) CardButton(tr("Skip"), onSkip)
        }
    }
}

/** A card foot button, Material 3: `primary` is the card's one filled `Button`, every other one an `OutlinedButton`;
 *  an icon sits at the start in the standard 18 dp with the standard spacing. `picked`: the reply box writes to it
 *  (a 2 dp ink outline). */
@Composable
fun CardButton(text: String, onClick: () -> Unit, primary: Boolean = false, icon: ImageVector? = null, enabled: Boolean = true, picked: Boolean = false) {
    val p = LocalPalette.current
    val padding = if (icon != null) ButtonDefaults.ButtonWithIconContentPadding else ButtonDefaults.ContentPadding
    val label: @Composable RowScope.() -> Unit = {
        if (icon != null) {
            Icon(icon, null, Modifier.size(ButtonDefaults.IconSize))
            Spacer(Modifier.size(ButtonDefaults.IconSpacing))
        }
        Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    if (primary) Button(onClick = onClick, enabled = enabled, contentPadding = padding, content = label)
    else OutlinedButton(
        onClick = onClick, enabled = enabled, contentPadding = padding,
        border = if (picked) BorderStroke(2.dp, p.ink) else ButtonDefaults.outlinedButtonBorder(enabled),
        content = label,
    )
}

/** A reminder on a card (a bell and when): Material 3's `AssistChip`, in the card's content above the foot. */
@Composable
fun CardRemindChip(label: String, onClick: () -> Unit, enabled: Boolean = true) {
    AssistChip( // design-lint: allow the card reminder is Material 3's own chip on purpose (docs/cards.md "Card buttons")
        onClick = onClick, enabled = enabled,
        label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingIcon = { Icon(androidx.compose.material.icons.Icons.Outlined.Notifications, null, Modifier.size(AssistChipDefaults.IconSize)) },
    )
}

/** The buttons of a card foot, two by two like the iPhone's (docs/cards.md "Card buttons"): a pair shares a row when
 *  both fit side by side (the same width when each fits in half, else each its own width and the rest shared), else
 *  each takes the row; a lone last button spans the row (Start · Archive, then Question or instructions). */
@Composable
fun CardFootRow(content: @Composable () -> Unit) {
    Layout(content, Modifier.fillMaxWidth()) { items, c ->
        val gap = 8.dp.roundToPx()
        val width = c.maxWidth
        val ideal = items.map { it.maxIntrinsicWidth(Constraints.Infinity) }
        val rows = mutableListOf<List<Pair<Int, Int>>>() // (index, width)
        var i = 0
        while (i < items.size) {
            if (i + 1 < items.size && ideal[i] + ideal[i + 1] + gap <= width) {
                val half = (width - gap) / 2
                val w0 = if (maxOf(ideal[i], ideal[i + 1]) <= half) half else ideal[i] + (width - gap - ideal[i] - ideal[i + 1]) / 2
                rows += listOf(i to w0, i + 1 to width - gap - w0)
                i += 2
            } else {
                rows += listOf(i to width)
                i += 1
            }
        }
        val placed = rows.map { row -> row.map { (idx, w) -> items[idx].measure(Constraints.fixedWidth(w)) } }
        val heights = placed.map { r -> r.maxOf { it.height } }
        val total = heights.sum() + gap * (heights.size - 1).coerceAtLeast(0)
        layout(width, total) {
            var y = 0
            placed.forEachIndexed { r, row ->
                var x = 0
                row.forEach { pl -> pl.placeRelative(x, y + (heights[r] - pl.height) / 2); x += pl.width + gap }
                y += heights[r] + gap
            }
        }
    }
}

/** A fold line's icon (Cards.FoldLine.icon), one fixed icon per kind like the web's FoldRow: question mark, the done
 *  check (ok tone), the "Dreamshift suggests" sparkle, the warning triangle, the approval lock. */
fun foldIcon(icon: String): ImageVector = when (icon) {
    "done" -> androidx.compose.material.icons.Icons.Filled.Check
    "suggest" -> LineIcons.Sparkle
    "warn" -> androidx.compose.material.icons.Icons.Filled.Warning
    "approval" -> androidx.compose.material.icons.Icons.Filled.Lock
    else -> Glyphs.Help
}

/** The answer side of a fold line: the person's own text as is, a status translated (web `foldAnswerText`). */
fun foldAnswerText(l: dev.taskdesk.mobile.Cards.FoldLine): String =
    l.answer ?: l.answerKey?.let { k -> if (l.n != null) tr(k, "n" to l.n) else tr(k) }.orEmpty()

/** Every folded card in the chat is this one line (docs/cards.md "Folded cards", web DecisionLook.tsx FoldRow): its icon
 *  in a soft square, the question or title (the room first, one line) and on the right what came of it (at most half
 *  the width, muted; `accent` for the open card's "Show card"). `extra`: small badges before the answer. A tap anywhere
 *  opens the whole card. */
@Composable
fun FoldRow(
    icon: ImageVector,
    title: String,
    answer: String?,
    onOpen: () -> Unit,
    ok: Boolean = false,
    accent: Boolean = false,
    open: Boolean = false,
    label: String = tr("Show the whole card"),
    extra: (@Composable RowScope.() -> Unit)? = null,
) {
    val p = LocalPalette.current
    androidx.compose.foundation.layout.BoxWithConstraints(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.surface, RoundedCornerShape(12.dp))
            .border(1.dp, p.line, RoundedCornerShape(12.dp)).clickable(onClickLabel = label, onClick = onOpen),
    ) {
        val half = maxWidth / 2
        Row(
            Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.size(18.dp).background(p.surfaceStrong, RoundedCornerShape(4.dp)), contentAlignment = Alignment.Center) {
                Icon(icon, null, tint = if (ok) p.live else p.inkMuted, modifier = Modifier.size(12.dp)) // design-lint: allow the 12 dp icon in the 18 dp fold chip, as the web
            }
            Text(
                title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = p.ink,
                maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            extra?.invoke(this)
            if (!answer.isNullOrEmpty()) Text(
                answer, style = MaterialTheme.typography.bodySmall, color = if (accent) (p.part("action") ?: p.ink) else p.inkFaint,
                fontWeight = if (accent) FontWeight.Medium else null,
                maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = half),
            )
            Icon(
                if (open) androidx.compose.material.icons.Icons.Filled.KeyboardArrowUp else androidx.compose.material.icons.Icons.Filled.KeyboardArrowDown,
                null, tint = p.inkFaint, modifier = Modifier.size(IconSize.inline),
            )
        }
    }
}
