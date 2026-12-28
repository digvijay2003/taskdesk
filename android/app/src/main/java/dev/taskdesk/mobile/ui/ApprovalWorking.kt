package dev.taskdesk.mobile.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.VaultModel

/**
 * Between the fingerprint, face or screen lock and the outcome (ios ApprovalPrompt `workingView`): the request's mark
 * with a ring that pulses outward and what happens now, so the person sees at once that their approval went through.
 * Tapping outside puts the request off; its outcome still shows once it is done.
 */
@Composable
fun ApprovalWorkingDialog(w: VaultModel.Working, onClose: () -> Unit) {
    val p = LocalPalette.current
    val tint = if (w.denying) p.inkMuted else p.info
    AlertDialog(
        onDismissRequest = onClose,
        icon = { ApprovalPulse(if (w.denying) Icons.Filled.Close else Icons.Filled.Lock, tint, if (w.denying) p.bubble else tint.copy(alpha = 0.14f)) },
        title = { Text(if (w.denying) tr("Denying…") else if (w.sms) tr("Sending…") else tr("Approving…")) },
        text = {
            ShimmerText(if (w.denying) tr("Telling the agent.") else tr("Confirmed. Dreamshift completes it now."), style = MaterialTheme.typography.bodyMedium)
        },
        confirmButton = {},
    )
}

/** The outcome's mark (ios: the checkmark, the raised hand, the octagon). */
@Composable
fun ApprovalOutcomeIcon(ok: Boolean, denied: Boolean) {
    val p = LocalPalette.current
    val (icon, tint) = when {
        !ok -> Icons.Filled.Close to p.danger
        denied -> Icons.Filled.Close to p.inkMuted
        else -> Icons.Filled.Check to p.live
    }
    Box(Modifier.size(56.dp).background(tint.copy(alpha = 0.14f), CircleShape), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = tint, modifier = Modifier.size(30.dp))
    }
}

@Composable
private fun ApprovalPulse(icon: ImageVector, tint: Color, soft: Color) {
    val t = rememberInfiniteTransition(label = "approval-pulse")
    val k by t.animateFloat(0f, 1f, infiniteRepeatable(tween(1200, easing = LinearEasing), RepeatMode.Restart), label = "ring")
    Box(Modifier.size(84.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.size(56.dp).scale(1f + 0.45f * k).alpha(1f - k).border(2.dp, tint.copy(alpha = 0.5f), CircleShape))
        Box(Modifier.size(56.dp).background(soft, CircleShape), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = tint, modifier = Modifier.size(28.dp))
        }
    }
}

