package dev.taskdesk.mobile.api

import kotlinx.serialization.Serializable

/** A text an agent put into the person's clipboard (server/clipboard.ts, clipboard_set). */
@Serializable data class Clip(val id: String = "", val text: String = "", val note: String = "")
@Serializable data class ClipOne(val clip: Clip? = null)
