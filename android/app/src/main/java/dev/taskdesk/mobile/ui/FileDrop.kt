package dev.taskdesk.mobile.ui

import android.app.Activity
import android.net.Uri
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.platform.LocalContext

/** A file dragged from another app gets the same chip and upload as a file picked with Attach.
 * The activity owns the read grant until it finishes. The actual upload can outlive the composer. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Modifier.fileDrop(enabled: Boolean, attach: (List<Uri>) -> Unit): Modifier {
    val activity = LocalContext.current as? Activity ?: return this
    val current by rememberUpdatedState(attach)
    val target = remember(activity) {
        object : DragAndDropTarget {
            override fun onDrop(event: DragAndDropEvent): Boolean {
                val androidEvent = event.toAndroidDragEvent()
                val clip = androidEvent.clipData ?: return false
                val files = (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
                    .filter { it.scheme == "content" && it.authority != null }.distinct()
                if (files.isEmpty() || activity.requestDragAndDropPermissions(androidEvent) == null) return false
                current(files)
                return true
            }
        }
    }
    return dragAndDropTarget(shouldStartDragAndDrop = { enabled }, target = target)
}
