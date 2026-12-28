package dev.taskdesk.mobile.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.R
import dev.taskdesk.mobile.tr

// Eclipse Rising on the phone: the real Dreamshift icon (the brand image) wakes up where the app connects to a server,
// then four squircle waves, the icon's own shape, leave it one after the other and fade (the same parts as
// web/EclipseMark.tsx and iOS's EclipseMark). The shimmering line of text under it stays (docs/ui.md "Loading and
// motion"). With animations switched off (Settings > Accessibility > Remove animations): the icon alone.

private val Ease = CubicBezierEasing(0.2f, 0.6f, 0.3f, 1f)
private val Rise = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)

/** [active] false: the finished icon, no waves (cannot connect). */
@Composable
fun EclipseMark(modifier: Modifier = Modifier, size: Dp = 72.dp, active: Boolean = true) {
    val ctx = LocalContext.current
    val off = remember {
        android.provider.Settings.Global.getFloat(ctx.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    val still = off || !active
    var started by remember { mutableStateOf(still) }
    LaunchedEffect(Unit) { started = true }
    val wake by animateFloatAsState(if (started) 1f else 0f, tween(if (still) 0 else 1600, easing = Rise), label = "wake")
    val desc = tr("Loading…")
    val shape = RoundedCornerShape(size * 0.225f)
    // design-lint: allow official Dreamshift Corona Orange (#F56E1E)
    val orange = Color(0xFFF56E1E)
    Box(modifier.size(size).semantics { contentDescription = desc }) {
        if (!still) {
            Box(Modifier.size(size * 1.5f).alpha(wake).blur(size * 0.2f).background(orange.copy(alpha = 0.34f), RoundedCornerShape(size * 0.4f)))
            val t = rememberInfiniteTransition(label = "waves")
            for (i in 0 until 4) {
                val p by t.animateFloat(
                    0f, 1f,
                    infiniteRepeatable(tween(3200, easing = Ease), RepeatMode.Restart, StartOffset(2600 + 800 * i)),
                    label = "wave$i",
                )
                Box(
                    Modifier.size(size).scale(1f + 1.7f * p).alpha(if (p == 0f) 0f else 0.85f * (1f - p))
                        .background(orange.copy(alpha = 0.07f), shape).border(2.dp, orange.copy(alpha = 0.8f), shape),
                )
            }
        }
        Image(
            painterResource(R.drawable.brand_dreamshift), contentDescription = null,
            Modifier.size(size).clip(shape).alpha(if (still) 1f else wake).scale(if (still) 1f else 0.8f + 0.2f * wake),
        )
    }
}
