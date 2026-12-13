package dev.taskdesk.mobile.ui

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo
import dev.taskdesk.mobile.Panes

/**
 * The separating vertical fold or hinge of the window, in dp from its left edge (Jetpack WindowManager): a two-screen
 * phone, or a foldable half open like a book. Null on a plain phone or tablet and while the fold is flat.
 */
@Composable
fun rememberHinge(): IntRange? {
    val activity = LocalContext.current as? Activity ?: return null
    val flow = remember(activity) { WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity) }
    val info by flow.collectAsState(initial = WindowLayoutInfo(emptyList()))
    val density = LocalDensity.current
    val fold = info.displayFeatures.filterIsInstance<FoldingFeature>()
        .firstOrNull { it.orientation == FoldingFeature.Orientation.VERTICAL && it.isSeparating } ?: return null
    return with(density) { fold.bounds.left.toDp().value.toInt()..fold.bounds.right.toDp().value.toInt() }
}

/**
 * The chat with the preview beside it ([Panes]): on one side of the hinge each, or side by side on a wide window.
 */
@Composable
fun BesideLayout(split: Panes.Split, chat: @Composable () -> Unit, preview: @Composable () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxSize()) {
        Box(Modifier.width(split.chat.dp).fillMaxHeight()) { chat() }
        // Under the hinge nothing is seen; without one a thin line parts the two.
        Box(Modifier.width(if (split.gap > 0) split.gap.dp else 1.dp).fillMaxHeight().background(if (split.gap > 0) p.bg else p.line))
        Box(Modifier.weight(1f).fillMaxHeight()) { preview() }
    }
}

/** A page of the preview across the activity's restart (folding, unfolding, rotating). */
val PreviewRefSaver: androidx.compose.runtime.saveable.Saver<dev.taskdesk.mobile.api.TaskItem.PreviewRef?, Any> =
    androidx.compose.runtime.saveable.listSaver(
        save = { if (it == null) emptyList() else listOf(it.url, it.label, it.at, it.path.orEmpty()) },
        restore = { l -> if (l.size >= 3) dev.taskdesk.mobile.api.TaskItem.PreviewRef(l[0] as String, l[1] as String, l[2] as Double, (l.getOrNull(3) as? String)?.ifEmpty { null }) else null },
    )

/** The window's [Panes.Split] for the preview beside the chat, or null (full screen). */
@Composable
fun rememberSplit(): Panes.Split? {
    val hinge = rememberHinge()
    val cfg = androidx.compose.ui.platform.LocalConfiguration.current
    return Panes.of(cfg.screenWidthDp, hinge)
}
