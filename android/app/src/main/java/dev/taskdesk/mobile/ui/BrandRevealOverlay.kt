package dev.taskdesk.mobile.ui

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.R
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Full-screen v0.6.0 rebrand reveal overlay: 3-beat choreography from Taskdesk into Dreamshift's Obsidian Corona & serif wordmark. */
@Composable
fun BrandRevealOverlay(onComplete: () -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val density = LocalDensity.current
    val reducedMotion = remember(ctx) {
        runCatching {
            Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        }.getOrDefault(false)
    }
    var phase by remember { mutableIntStateOf(if (reducedMotion) 2 else 0) }
    val pulseProgress = remember { Animatable(0f) }
    val ease = remember { CubicBezierEasing(0.16f, 1f, 0.3f, 1f) }

    LaunchedEffect(reducedMotion) {
        if (reducedMotion) return@LaunchedEffect
        // Beat 1 (0-1250ms): hold steady on Taskdesk so the user recognizes it immediately.
        delay(1250)
        // Beat 2 (1250-2450ms): tactile sweep out/in with luminous corona pulse ring.
        phase = 1
        launch {
            pulseProgress.animateTo(1f, tween(760, easing = ease))
        }
        delay(1200)
        // Beat 3 (2450ms+): settle halo and reveal subtitle + primary CTA.
        phase = 2
    }

    val oldAlpha by animateFloatAsState(if (phase == 0) 1f else 0f, tween(460, easing = ease), label = "oldAlpha") // i18n-ignore: animation label
    val oldScale by animateFloatAsState(if (phase == 0) 1f else 0.74f, tween(520, easing = ease), label = "oldScale") // i18n-ignore: animation label
    val oldOffsetX by animateFloatAsState(if (phase == 0) 0f else -28f, tween(520, easing = ease), label = "oldOffsetX") // i18n-ignore: animation label
    val oldRotation by animateFloatAsState(if (phase == 0) 0f else -8f, tween(520, easing = ease), label = "oldRotation") // i18n-ignore: animation label

    val newAlpha by animateFloatAsState(if (phase >= 1) 1f else 0f, tween(620, delayMillis = 90, easing = ease), label = "newAlpha") // i18n-ignore: animation label
    val newScale by animateFloatAsState(if (phase >= 1) 1f else 0.78f, tween(700, delayMillis = 90, easing = ease), label = "newScale") // i18n-ignore: animation label
    val newOffsetX by animateFloatAsState(if (phase >= 1) 0f else 30f, tween(700, delayMillis = 90, easing = ease), label = "newOffsetX") // i18n-ignore: animation label
    val newRotation by animateFloatAsState(if (phase >= 1) 0f else 8f, tween(700, delayMillis = 90, easing = ease), label = "newRotation") // i18n-ignore: animation label

    val haloAlpha by animateFloatAsState(when (phase) { 0 -> 0f; 1 -> 0.40f; else -> 0.22f }, tween(720, easing = ease), label = "haloAlpha") // i18n-ignore: animation label
    val haloScale by animateFloatAsState(when (phase) { 0 -> 0.68f; 1 -> 1.10f; else -> 0.96f }, tween(820, easing = ease), label = "haloScale") // i18n-ignore: animation label

    val kickerAlpha by animateFloatAsState(if (phase >= 1) 1f else 0f, tween(480, delayMillis = 140, easing = ease), label = "kickerAlpha") // i18n-ignore: animation label
    val kickerOffsetY by animateFloatAsState(if (phase >= 1) 0f else 6f, tween(480, delayMillis = 140, easing = ease), label = "kickerOffsetY") // i18n-ignore: animation label

    val oldTitleAlpha by animateFloatAsState(if (phase == 0) 1f else 0f, tween(400, easing = ease), label = "oldTitleAlpha") // i18n-ignore: animation label
    val oldTitleOffsetX by animateFloatAsState(if (phase == 0) 0f else -22f, tween(460, easing = ease), label = "oldTitleOffsetX") // i18n-ignore: animation label
    val oldTitleOffsetY by animateFloatAsState(if (phase == 0) 0f else -4f, tween(460, easing = ease), label = "oldTitleOffsetY") // i18n-ignore: animation label

    val newTitleAlpha by animateFloatAsState(if (phase >= 1) 1f else 0f, tween(580, delayMillis = 100, easing = ease), label = "newTitleAlpha") // i18n-ignore: animation label
    val newTitleOffsetX by animateFloatAsState(if (phase >= 1) 0f else 24f, tween(640, delayMillis = 100, easing = ease), label = "newTitleOffsetX") // i18n-ignore: animation label

    val copyAlpha by animateFloatAsState(if (phase >= 2) 1f else 0f, tween(460, delayMillis = 60, easing = ease), label = "copyAlpha") // i18n-ignore: animation label
    val copyOffsetY by animateFloatAsState(if (phase >= 2) 0f else 8f, tween(460, delayMillis = 60, easing = ease), label = "copyOffsetY") // i18n-ignore: animation label
    val btnAlpha by animateFloatAsState(if (phase >= 2) 1f else 0f, tween(420, delayMillis = 140, easing = ease), label = "btnAlpha") // i18n-ignore: animation label
    val btnOffsetY by animateFloatAsState(if (phase >= 2) 0f else 8f, tween(420, delayMillis = 140, easing = ease), label = "btnOffsetY") // i18n-ignore: animation label

    val pulseVal = pulseProgress.value
    val pulseAlpha = when {
        pulseVal <= 0f || pulseVal >= 1f -> 0f
        pulseVal < 0.28f -> (pulseVal / 0.28f) * 0.92f
        else -> ((1f - pulseVal) / 0.72f) * 0.92f
    }
    val pulseScale = 0.62f + pulseVal * 0.90f
    val pulseOffsetX = -12f + pulseVal * 22f

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(p.bg)
            .safeDrawingPadding()
            .padding(horizontal = 28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier.widthIn(max = 360.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Box(modifier = Modifier.size(210.dp), contentAlignment = Alignment.Center) {
                Box(
                    modifier = Modifier
                        .size(210.dp)
                        .graphicsLayer {
                            scaleX = haloScale
                            scaleY = haloScale
                        }
                        .clip(CircleShape)
                        .background(
                            Brush.radialGradient(
                                colors = listOf(p.warn.copy(alpha = haloAlpha), Color.Transparent),
                            ),
                        ),
                )
                if (!reducedMotion && pulseAlpha > 0f) {
                    Box(
                        modifier = Modifier
                            .size(128.dp)
                            .graphicsLayer {
                                alpha = pulseAlpha
                                scaleX = pulseScale
                                scaleY = pulseScale
                                translationX = with(density) { pulseOffsetX.dp.toPx() }
                            }
                            .clip(CircleShape)
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(p.warn.copy(alpha = 0.36f), Color.Transparent),
                                ),
                            )
                            .border(2.dp, p.warn.copy(alpha = 0.85f), CircleShape),
                    )
                }
                Image(
                    painter = painterResource(R.drawable.brand_taskdesk),
                    contentDescription = null,
                    modifier = Modifier
                        .size(96.dp)
                        .graphicsLayer {
                            alpha = oldAlpha
                            scaleX = oldScale
                            scaleY = oldScale
                            rotationZ = oldRotation
                            translationX = with(density) { oldOffsetX.dp.toPx() }
                        }
                        .clip(RoundedCornerShape(22.dp)),
                )
                Image(
                    painter = painterResource(R.drawable.brand_dreamshift),
                    contentDescription = null,
                    modifier = Modifier
                        .size(96.dp)
                        .graphicsLayer {
                            alpha = newAlpha
                            scaleX = newScale
                            scaleY = newScale
                            rotationZ = newRotation
                            translationX = with(density) { newOffsetX.dp.toPx() }
                        }
                        .clip(RoundedCornerShape(22.dp)),
                )
            }

            Text(
                text = tr("Taskdesk is now"),
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = p.inkMuted,
                modifier = Modifier.graphicsLayer {
                    alpha = kickerAlpha
                    translationY = with(density) { kickerOffsetY.dp.toPx() }
                },
            )
            Spacer(Modifier.height(4.dp))
            Box(contentAlignment = Alignment.Center) {
                Text(
                    text = "Taskdesk", // i18n-ignore: product name
                    fontSize = 34.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.02).em,
                    color = p.ink,
                    modifier = Modifier.graphicsLayer {
                        alpha = oldTitleAlpha
                        translationX = with(density) { oldTitleOffsetX.dp.toPx() }
                        translationY = with(density) { oldTitleOffsetY.dp.toPx() }
                    },
                )
                Text(
                    text = "Dreamshift", // i18n-ignore: product name
                    fontFamily = FontFamily.Serif,
                    fontSize = 34.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.025).em,
                    color = p.ink,
                    modifier = Modifier.graphicsLayer {
                        alpha = newTitleAlpha
                        translationX = with(density) { newTitleOffsetX.dp.toPx() }
                    },
                )
            }
            Spacer(Modifier.height(12.dp))
            Text(
                text = tr("Same chats, agents, and settings — a new name and mark."),
                fontSize = 15.sp,
                lineHeight = 22.sp,
                color = p.inkMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.graphicsLayer {
                    alpha = copyAlpha
                    translationY = with(density) { copyOffsetY.dp.toPx() }
                },
            )
            Spacer(Modifier.height(28.dp))
            Button(
                onClick = onComplete,
                enabled = phase >= 2,
                colors = ButtonDefaults.buttonColors(containerColor = p.ink, contentColor = p.onInk),
                modifier = Modifier.graphicsLayer {
                    alpha = btnAlpha
                    translationY = with(density) { btnOffsetY.dp.toPx() }
                },
            ) {
                Text(tr("Continue to Dreamshift"))
            }
        }
    }
}
