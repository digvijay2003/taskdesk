package dev.taskdesk.mobile

/**
 * Whether the preview stands beside the chat, and how wide the chat is (dp), like the desktop app's preview next to the
 * chat (the iPhone's split view on the Duo and the iPad, ios/Dreamshift/TaskListView.swift `Beside`). Pure, tested in
 * PanesTest; ui/Beside.kt reads the window (Jetpack WindowManager) and lays it out.
 *
 * - A two-screen phone or a foldable half open like a book (a vertical fold or hinge that separates): the chat on one
 *   side of it, the preview on the other, nothing under the hinge.
 * - Otherwise a window at least [MIN_WIDTH] wide (a foldable open flat, a tablet, landscape): side by side, the chat
 *   half the width, on a wide screen less ([WIDE]).
 * - Narrower: null, the preview opens full screen over the chat.
 */
object Panes {
    data class Split(val chat: Int, val gap: Int)

    const val MIN_WIDTH = 600
    const val WIDE = 840

    /** `hinge`: the separating vertical fold's left and right edge in dp from the window's left, else null. */
    fun of(width: Int, hinge: IntRange? = null): Split? {
        if (hinge != null && hinge.first > 0 && hinge.last < width && hinge.last >= hinge.first) {
            return Split(chat = hinge.first, gap = hinge.last - hinge.first)
        }
        if (width < MIN_WIDTH) return null
        return Split(chat = if (width >= WIDE) (width * 0.4).toInt().coerceAtLeast(360) else width / 2, gap = 0)
    }
}
