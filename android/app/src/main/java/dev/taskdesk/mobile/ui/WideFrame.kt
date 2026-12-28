package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import dev.taskdesk.mobile.R
import dev.taskdesk.mobile.Wide

/** The task open beside the list on a wide screen: its row in the list is shaded (the iPhone's list selection). */
val LocalOpenTask = compositionLocalOf<String?> { null }

/** The window's width class, read again on every fold, unfold, rotation or window resize. */
@Composable
fun isWideWindow(): Boolean = Wide.isWide(LocalConfiguration.current.screenWidthDp)

/**
 * The frame of a wide window: the navigation rail, the list column (Tasks only, hidden while the chat is full width)
 * and the rest of the window for `content`. On a narrow window (`on` false) only `content`, in the same place in the
 * composition, so folding, unfolding and turning keep the open chat's draft and scroll.
 */
@Composable
fun WideFrame(
    on: Boolean,
    rail: @Composable () -> Unit,
    showList: Boolean,
    list: @Composable () -> Unit,
    bottomBar: (@Composable () -> Unit)? = null,
    content: @Composable BoxScope.() -> Unit,
) {
    val p = LocalPalette.current
    val width = Wide.listWidth(LocalConfiguration.current.screenWidthDp)
    Scaffold(
        containerColor = p.bg,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = { bottomBar?.invoke() },
    ) { pad ->
        Row(Modifier.fillMaxSize().padding(pad).consumeWindowInsets(pad).background(p.bg)) {
            if (on) {
                rail()
                AnimatedVisibility(showList, enter = expandHorizontally(), exit = shrinkHorizontally()) {
                    Row {
                        Box(Modifier.width(width.dp).fillMaxHeight()) { list() }
                        VerticalDivider(color = p.line)
                    }
                }
            }
            Box(Modifier.weight(1f).fillMaxHeight(), content = content)
        }
    }
}

/** Persistent bottom strip while "Try the demo" is active, so the person can leave the demo from any screen in one tap. */
@Composable
fun LeaveDemoBar(onLeave: () -> Unit) {
    val p = LocalPalette.current
    val dark = isAppDark()
    val barBg = if (dark) p.surfaceStrong else p.ink
    val barInk = if (dark) p.ink else p.onInk
    val btnInk = if (dark) p.onInk else p.ink
    Surface(color = barBg, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth()) {
            HorizontalDivider(thickness = 0.5.dp, color = barInk.copy(alpha = 0.14f))
            Row(
                modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Image(
                    painter = painterResource(R.drawable.brand_dreamshift),
                    contentDescription = null,
                    modifier = Modifier.size(18.dp).clip(RoundedCornerShape(4.5.dp)),
                )
                Text(tr("Demo"), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = barInk)
                Spacer(Modifier.weight(1f))
                Button(
                    onClick = onLeave,
                    shape = CircleShape,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = barInk, contentColor = btnInk),
                    modifier = Modifier.height(30.dp),
                ) {
                    Text(tr("Leave the demo"), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

/** The right column with no task open (the iPhone's "No task open · Pick a task on the left."). */
@Composable
fun NoTaskOpen() {
    val p = LocalPalette.current
    Box(Modifier.fillMaxSize().background(p.bg), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(32.dp)) {
            Icon(Icons.AutoMirrored.Filled.List, null, tint = p.inkFaint, modifier = Modifier.size(40.dp))
            Text(tr("No chat open"), style = MaterialTheme.typography.titleMedium, color = p.ink)
            Text(tr("Pick a chat on the left."), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted, textAlign = TextAlign.Center)
        }
    }
}

/**
 * A single page (Settings, To-dos) in a readable width in the middle of a wide window; the whole width on a narrow one.
 * A modifier, not a wrapper, so the page keeps its place (and state) in the composition when the window changes.
 */
fun Modifier.readablePage(on: Boolean): Modifier =
    if (on) fillMaxSize().wrapContentWidth(Alignment.CenterHorizontally).widthIn(max = Wide.PAGE.dp).fillMaxWidth() else this

/** The chat's top-left button on a wide screen (the iPhone's): hide the list for the chat, or show it again. */
class WideToggle(val listHidden: Boolean, val toggle: () -> Unit) {
    val label get() = if (listHidden) tr("Show the list") else tr("Chat full width")
    val icon get() = if (listHidden) CloseFullscreen else OpenInFull
}

private fun glyph(name: String, d: String) = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
    .addPath(addPathNodes(d), fill = SolidColor(Color.Black)).build()

/** Material Symbols open_in_full and close_fullscreen (Apache 2.0). */
private val OpenInFull = glyph("OpenInFull", "M21,11V3h-8l3.29,3.29l-10,10L3,13v8h8l-3.29,-3.29l10,-10L21,11z")
private val CloseFullscreen = glyph("CloseFullscreen", "M22,3.41l-5.29,5.3L20,12h-8V4l3.29,3.29L20.59,2L22,3.41zM3.41,22l5.3,-5.29L12,20v-8H4l3.29,3.29L2,20.59L3.41,22z")
