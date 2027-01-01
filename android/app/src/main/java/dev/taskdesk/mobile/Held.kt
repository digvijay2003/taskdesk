package dev.taskdesk.mobile

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * A shared chat runs as its owner: a teammate's action waits on a card for the owner's OK (server/teammatemsg.ts
 * holdRequest), and the server answers it with `held: true` and the text to show. The one rule every app reads every
 * answer of a change with (web/held.ts, Held.swift; cases web/held.cases.json, HeldTest): the text, or null. Api reads
 * it (`Api.held`) and puts it here; the Store's toast shows it instead of the caller's "Sent" (the server writes it in the app's language).
 */
object Held {
    fun text(answer: String?): String? {
        val o = runCatching { dev.taskdesk.mobile.api.json.parseToJsonElement(answer.orEmpty()) }.getOrNull() as? JsonObject ?: return null
        if ((o["held"] as? JsonPrimitive)?.booleanOrNull != true) return null
        val t = (o["text"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        return t?.takeIf { it.isNotBlank() }
    }

    private val shown = MutableSharedFlow<String>(extraBufferCapacity = 8)
    /** The texts of held actions, as their answers come (Store shows each as its toast). */
    val notices: SharedFlow<String> = shown
    fun note(text: String) { shown.tryEmit(text) }
}
