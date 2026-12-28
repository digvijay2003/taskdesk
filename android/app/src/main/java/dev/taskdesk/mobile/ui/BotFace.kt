package dev.taskdesk.mobile.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import android.graphics.BlurMaskFilter
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.PaintingStyle
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BotRules
import dev.taskdesk.mobile.RowStatus
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.tr
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

enum class BotAvatarState {
    IDLE, WORKING, QUESTION, PASSKEY, ERROR, LIMIT, DONE, SLEEP;

    companion object {
        fun from(mark: RowStatus.Mark): BotAvatarState = when (mark) {
            RowStatus.Mark.WORKING -> WORKING
            RowStatus.Mark.QUESTION -> QUESTION
            RowStatus.Mark.PASSKEY -> PASSKEY
            RowStatus.Mark.ERROR -> ERROR
            RowStatus.Mark.LIMIT -> LIMIT
            RowStatus.Mark.DONE -> DONE
            RowStatus.Mark.WORKFLOW, RowStatus.Mark.LATER -> SLEEP
            RowStatus.Mark.ARCHIVED, RowStatus.Mark.IDLE -> IDLE
        }

        fun from(bot: BotStats): BotAvatarState = when {
            bot.working -> WORKING
            bot.stuck != null -> ERROR
            bot.needsYou -> QUESTION
            bot.nextWake != null -> SLEEP
            else -> IDLE
        }
    }
}

/** A Bot colour: its pastel face in the light and the dark theme and its own sunrise [glow] (web/css/bots-parts.css `.rim-v-c`). */
private data class PastelSwatch(val id: String, val light: Color, val dark: Color, val glow: Color)

private val PASTEL_SWATCHES = listOf(
    PastelSwatch("", Color(0xFFFDC9A4), Color(0xFFF2A172), Color(0xFFF56E1E)), // design-lint: allow Bot face, pastel Dreamshift Corona
    PastelSwatch("teal", Color(0xFFA9E8DC), Color(0xFF74D4C4), Color(0xFF14B8A6)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("blue", Color(0xFFBFD8F8), Color(0xFF8AB8EC), Color(0xFF3B82F6)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("purple", Color(0xFFD4CAF6), Color(0xFFB2A2EB), Color(0xFF8B5CF6)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("pink", Color(0xFFF4C4DA), Color(0xFFE695B8), Color(0xFFEC4899)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("red", Color(0xFFF5C6C2), Color(0xFFEA948D), Color(0xFFEF4444)), // design-lint: allow Bot avatar pastel palette
    // Shown as amber; the id "orange" stays for saved faces.
    PastelSwatch("orange", Color(0xFFF9D49B), Color(0xFFE3B060), Color(0xFFD97706)), // design-lint: allow Bot avatar pastel palette
    PastelSwatch("yellow", Color(0xFFF7E3A8), Color(0xFFE9C86F), Color(0xFFEAB308)), // design-lint: allow Bot avatar pastel palette
)

private val BOT_INK = Color(0xFF18181B) // design-lint: allow dark eyes/mouth on the pastel Bot face

private fun swatchFor(face: String): PastelSwatch {
    val id = BotRules.pastelColorId(face)
    return PASTEL_SWATCHES.firstOrNull { it.id == id } ?: PASTEL_SWATCHES.first()
}

/** CSS `color-mix(in srgb, a [t], b)`: a straight mix of the sRGB channels. */
private fun mix(a: Color, b: Color, t: Float): Color = Color(
    red = a.red * t + b.red * (1f - t),
    green = a.green * t + b.green * (1f - t),
    blue = a.blue * t + b.blue * (1f - t),
    alpha = a.alpha * t + b.alpha * (1f - t),
)

/** The status kind whose icon the badge on the upper right shows (the chat status icons), null for none. */
private fun badgeKind(state: BotAvatarState): StatusKind? = when (state) {
    BotAvatarState.QUESTION -> StatusKind.ASKS
    BotAvatarState.PASSKEY -> StatusKind.APPROVE
    BotAvatarState.ERROR -> StatusKind.FAILED
    BotAvatarState.LIMIT -> StatusKind.LIMIT
    BotAvatarState.DONE -> StatusKind.DONE
    else -> null
}

/**
 * Round Dreamshift Bot avatar, the "sunrise" face of web/BotFace.tsx (`Rim`, `rim-v-c`) and ios/Dreamshift/BotFace.swift:
 * a pastel head left of centre with a full rim in the Bot's colour, a sunrise light along the rim (it travels around
 * the head while the Bot works), expressive eyes/mouth and the status badge on the upper right. All in a 64 box.
 */
@Composable
fun BotFace(
    face: String,
    modifier: Modifier = Modifier,
    state: BotAvatarState = BotAvatarState.IDLE,
    size: Dp = 24.dp,
) {
    val p = LocalPalette.current
    val dark = isAppDark()
    val swatch = swatchFor(face)
    val faceColor = if (dark) swatch.dark else swatch.light
    val light = swatch.glow
    val base = mix(light, faceColor, 0.45f)
    val tip = mix(light, Color.White, 0.25f)
    val knockout = p.bg
    val kind = badgeKind(state)
    val badgePainter = kind?.let { rememberVectorPainter(it.icon()) }
    val badgeTint = kind?.let { p.part(it.token) ?: p.inkMuted } ?: p.inkMuted
    val still = reducedMotion()

    var motionMod = modifier
    var lightTurn = 0f
    if (state == BotAvatarState.WORKING && !still) {
        val inf = rememberInfiniteTransition(label = "bot-work")
        val phase by inf.animateFloat(
            initialValue = 0f,
            targetValue = (2.0 * PI).toFloat(),
            animationSpec = infiniteRepeatable(tween(1650, easing = LinearEasing), RepeatMode.Restart),
            label = "bot-bob",
        )
        // The sunrise light: one turn around the head every two beats (web `bot-c-sunrise`, calc(var(--beat) * 2)).
        val turn by inf.animateFloat(
            initialValue = 0f,
            targetValue = 360f,
            animationSpec = infiniteRepeatable(tween(3300, easing = LinearEasing), RepeatMode.Restart),
            label = "bot-sunrise",
        )
        lightTurn = turn
        val dx = sin(phase.toDouble()).toFloat()
        val dy = (-abs(cos(phase.toDouble() * 0.5)) * 1.4 + 0.4).toFloat()
        val tilt = (sin(phase.toDouble()) * 4.0).toFloat()
        motionMod = modifier
            .offset { IntOffset((dx * 1.8.dp.toPx()).roundToInt(), (dy * 1.6.dp.toPx()).roundToInt()) }
            .rotate(tilt)
    }

    Canvas(motionMod.size(size)) {
        val s = minOf(this.size.width, this.size.height) / 64f
        val ox = (this.size.width - 64f * s) / 2f
        val oy = (this.size.height - 64f * s) / 2f
        fun v(x: Float, y: Float) = Offset(ox + x * s, oy + y * s)
        val head = v(29f, 33f)
        val asleep = state == BotAvatarState.SLEEP

        // The head (face, rim, light, eyes, mouth); a sleeping Bot's head is a little faded (web `.rim-Asleep .rim-head`).
        if (asleep) drawContext.canvas.saveLayer(Rect(Offset.Zero, this.size), Paint().apply { alpha = 0.82f })

        drawCircle(faceColor, radius = 22.5f * s, center = head)
        drawCircle(base, radius = 22.5f * s, center = head, style = Stroke(width = 3f * s))

        // The sunrise light: a gradient stroke over the rim with a soft glow under it; it turns around the head while working.
        val lightAlpha = if (asleep) 0.6f else 1f
        val brush = Brush.linearGradient(
            0.25f to light.copy(alpha = 0f),
            0.6f to light,
            1f to tip,
            start = v(9f, 53f),
            end = v(49f, 13f),
        )
        rotate(lightTurn, pivot = head) {
            drawIntoCanvas { canvas ->
                val glow = Paint().apply {
                    style = PaintingStyle.Stroke
                    strokeWidth = 5f * s
                    isAntiAlias = true
                }
                brush.applyTo(this.size, glow, 0.55f * lightAlpha)
                glow.asFrameworkPaint().maskFilter = BlurMaskFilter(maxOf(1f * s, 0.5f), BlurMaskFilter.Blur.NORMAL)
                canvas.drawCircle(head, 23f * s, glow)
            }
            drawCircle(brush, radius = 22.5f * s, center = head, alpha = lightAlpha, style = Stroke(width = 4.6f * s))
        }

        // Eyes
        val eyeStroke = Stroke(width = 3.8f * s, cap = StrokeCap.Round)
        when (state) {
            BotAvatarState.SLEEP, BotAvatarState.DONE -> {
                // Closed (asleep) or smiling (done) eye arcs.
                val cy = if (asleep) 36.3f else 26.7f
                listOf(18.6f, 32.6f).forEach { x ->
                    val eye = Path().apply {
                        val a = v(x, 32.5f); val c = v(x + 3.4f, cy); val e = v(x + 6.8f, 32.5f)
                        moveTo(a.x, a.y); quadraticTo(c.x, c.y, e.x, e.y)
                    }
                    drawPath(eye, BOT_INK, style = eyeStroke)
                }
            }
            else -> {
                val cr = CornerRadius(2.75f * s, 2.75f * s)
                listOf(20.5f, 32f).forEach { x ->
                    drawRoundRect(BOT_INK, topLeft = v(x, 24.6f), size = Size(5.5f * s, 10f * s), cornerRadius = cr)
                }
            }
        }

        // Mouth
        fun curve(x0: Float, y0: Float, cx: Float, cy: Float, x1: Float, y1: Float, w: Float) {
            val path = Path().apply {
                val a = v(x0, y0); val c = v(cx, cy); val e = v(x1, y1)
                moveTo(a.x, a.y); quadraticTo(c.x, c.y, e.x, e.y)
            }
            drawPath(path, BOT_INK, style = Stroke(width = w * s, cap = StrokeCap.Round))
        }
        when (state) {
            BotAvatarState.SLEEP -> drawLine(BOT_INK, v(25.4f, 42f), v(32.6f, 42f), strokeWidth = 3.3f * s, cap = StrokeCap.Round)
            BotAvatarState.ERROR, BotAvatarState.LIMIT -> curve(24.2f, 43.4f, 29f, 39.2f, 33.8f, 43.4f, 3.6f)
            BotAvatarState.QUESTION, BotAvatarState.PASSKEY -> drawCircle(BOT_INK, radius = 2.9f * s, center = v(29f, 42f))
            else -> curve(24f, 40.4f, 29f, 45.6f, 34f, 40.4f, 3.6f)
        }

        if (asleep) drawContext.canvas.restore()

        // The status badge on the upper right (web `StateBadge`): the chat status icon on a knockout disc, or zZ.
        val bc = v(51.6f, 22.6f)
        val badgeScale = 0.94f
        if (badgePainter != null) {
            val k = badgeScale * 1.48f
            drawCircle(knockout, radius = 11.8f * k * s, center = bc)
            val d = 24f * k * s
            translate(bc.x - d / 2f, bc.y - d / 2f) {
                with(badgePainter) { draw(Size(d, d), colorFilter = ColorFilter.tint(badgeTint)) }
            }
        } else if (asleep) {
            fun z(points: List<Pair<Float, Float>>) = Path().apply {
                points.forEachIndexed { i, (x, y) ->
                    val o = Offset(bc.x + x * badgeScale * s, bc.y + y * badgeScale * s)
                    if (i == 0) moveTo(o.x, o.y) else lineTo(o.x, o.y)
                }
            }
            val zs = listOf(
                z(listOf(-10f to 2f, -1.5f to 2f, -10f to 11f, -1.5f to 11f)),
                z(listOf(0.5f to -10f, 10.5f to -10f, 0.5f to 0.5f, 10.5f to 0.5f)),
            )
            zs.forEach { zp ->
                drawPath(zp, knockout, style = Stroke(width = 6.8f * badgeScale * s, cap = StrokeCap.Round, join = StrokeJoin.Round))
                drawPath(zp, p.inkMuted, style = Stroke(width = 3.1f * badgeScale * s, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
    }
}

/** Settings-only Bot color picker (8 pastel swatches, circle-only; matches web/BotDetails.tsx). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BotColorPicker(face: String, onPick: (String) -> Unit, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    val dark = isAppDark()
    val current = BotRules.pastelColorId(face)
    FlowRow(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PASTEL_SWATCHES.forEach { sw ->
            val active = current == sw.id
            // The id "orange" is shown as amber (web/BotDetails.tsx); saved faces keep the id.
            val label = when (sw.id) { "" -> tr("Default"); "orange" -> tr("Amber"); else -> sw.id }
            Box(
                Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(if (dark) sw.dark else sw.light)
                    .border(if (active) 2.5.dp else 1.dp, if (active) p.ink else p.line, CircleShape)
                    .clickable { onPick(BotRules.makeFace(sw.id)) }
                    .semantics {
                        contentDescription = label
                        role = Role.RadioButton
                        selected = active
                    }
            )
        }
    }
}
