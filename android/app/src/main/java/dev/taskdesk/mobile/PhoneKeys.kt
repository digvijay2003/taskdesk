package dev.taskdesk.mobile

import android.content.Context
import android.content.res.Configuration
import android.view.KeyEvent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Keyboard shortcuts with a hardware keyboard (a tablet's, a phone's over Bluetooth): the web's main keys
 * (web/keymap.data.ts), the same list as the iPhone's PhoneKeys.swift. web/phonekeys.cases.json is the source;
 * PhoneKeysTest checks this table and the rules below against it. ⌘ is Ctrl here. A key without ⌘ never works while a
 * text field has the focus (that is typing: MainActivity gives a plain key to the screen first and takes only what no
 * field took); a key with ⌘ works there too. Android's keyboard shortcuts helper (Meta+/) lists them
 * (`MainActivity.onProvideKeyboardShortcuts`), and Settings › Keybindings too. Wide.kt's `Shortcuts` (Ctrl+1…4,
 * Ctrl+R, …) stay next to them.
 */
object PhoneKeys {
    data class Key(val id: String, val label: String, val keys: List<String>)

    val all: List<Key> = listOf(
        Key("tasks.new", "New chat", listOf("⌘N", "C")), // i18n-ignore
        Key("tasks.next", "Next chat", listOf("J")), // i18n-ignore
        Key("tasks.previous", "Previous chat", listOf("K")), // i18n-ignore
        Key("reply.open", "Write a reply", listOf("↵", "R")), // i18n-ignore
        Key("reply.send", "Send", listOf("⌘↵")), // i18n-ignore
        Key("cards.pick", "Pick an option, next step or command", (1..9).map { "$it" }), // i18n-ignore
        Key("task.archive", "Archive / unarchive", listOf("E")), // i18n-ignore
        Key("task.remind", "Remind me later…", listOf("H")), // i18n-ignore
        Key("task.undo", "Undo archive or reminder", listOf("Z")), // i18n-ignore
        Key("taskdesk.settings", "Settings", listOf("⌘,")), // i18n-ignore
    )

    /** The action of a key press ("J", "⌘N", "↵"), or null. While typing only keys with ⌘ count. */
    fun match(press: String, typing: Boolean): String? {
        if (typing && !press.startsWith("⌘")) return null
        return all.firstOrNull { press in it.keys }?.id
    }

    /** J/K: the next (`by` 1) or previous (-1) task of the list. Nothing open, or the open task is not in the list: the
     *  first; at an end: null (nothing moves). */
    fun step(list: List<String>, open: String?, by: Int): String? {
        if (list.isEmpty()) return null
        val i = open?.let { list.indexOf(it) } ?: -1
        if (i < 0) return list[0]
        return list.getOrNull(i + by)
    }

    /** A key press in the cases' notation (Ctrl = ⌘), or null: Alt, Meta or Shift held is never one of ours. */
    fun pressOf(keyCode: Int, ctrl: Boolean, shift: Boolean, alt: Boolean = false, meta: Boolean = false): String? {
        if (alt || meta || shift) return null
        val base = when (keyCode) {
            in KeyEvent.KEYCODE_A..KeyEvent.KEYCODE_Z -> ('A' + (keyCode - KeyEvent.KEYCODE_A)).toString()
            in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> ('0' + (keyCode - KeyEvent.KEYCODE_0)).toString()
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "↵"
            KeyEvent.KEYCODE_COMMA -> ","
            else -> return null
        }
        return if (ctrl) "⌘$base" else base
    }

    /** The helper's key code and Ctrl flag of a press ("⌘N" → N with Ctrl), or null. */
    fun helperKey(press: String): Pair<Int, Int>? {
        val ctrl = press.startsWith("⌘")
        val base = press.removePrefix("⌘")
        val code = when {
            base == "↵" -> KeyEvent.KEYCODE_ENTER
            base == "," -> KeyEvent.KEYCODE_COMMA
            base.length == 1 && base[0] in 'A'..'Z' -> KeyEvent.KEYCODE_A + (base[0] - 'A')
            base.length == 1 && base[0] in '0'..'9' -> KeyEvent.KEYCODE_0 + (base[0] - '0')
            else -> return null
        }
        return code to (if (ctrl) KeyEvent.META_CTRL_ON else 0)
    }

    /** The shortcut hint of an action (web/keyhints.ts): its id there. */
    val hintOf = mapOf("task.archive" to "archive", "task.remind" to "later", "tasks.new" to "new", "cards.pick" to "option", "task.undo" to "undo") // i18n-ignore

    /** A hardware keyboard is connected (not only the on-screen one). */
    fun connected(context: Context): Boolean = context.resources.configuration.let {
        it.keyboard == Configuration.KEYBOARD_QWERTY && it.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO
    }
}

/**
 * Shortcut hints (web/keyhints.ts, the same rules and the cases of web/phonekeys.cases.json): a tap on a main action
 * while a keyboard is connected may show its key for a moment ("Next time: E to archive"). Rarely: one hint at most
 * every 5 min, the same one at most once a day and five times in all, never again once its key was used 3 times.
 * Settings › Keybindings › Shortcut hints turns them off (this device).
 */
object KeyHints {
    const val GAP = 5 * 60_000.0
    const val SAME = 24 * 3_600_000.0
    const val SHOWS = 5
    const val LEARNED = 3

    /** The key and what it does, per hint (HINTS in web/keyhints.ts). */
    val hints: Map<String, Pair<String, String>> = mapOf(
        "archive" to ("E" to "to archive"), "later" to ("H" to "for Later"), "new" to ("C" to "for a new chat"), // i18n-ignore
        "option" to ("1" to "to pick it"), "undo" to ("Z" to "to undo"), // i18n-ignore
    )

    data class Per(val shown: Int = 0, val last: Double? = null, val used: Int = 0)
    data class State(val last: Double? = null, val per: Map<String, Per> = emptyMap())

    /** A tap on `id`: the new state, or null when its hint does not show now. */
    fun tap(st: State, id: String, now: Double): State? {
        val p = st.per[id] ?: Per()
        if (p.used >= LEARNED || p.shown >= SHOWS) return null
        if (st.last != null && now - st.last < GAP) return null
        if (p.last != null && now - p.last < SAME) return null
        return State(now, st.per + (id to p.copy(shown = p.shown + 1, last = now)))
    }

    /** The key of `id` was used: after LEARNED uses its hint never shows again. */
    fun key(st: State, id: String): State {
        val p = st.per[id] ?: Per()
        return if (p.used >= LEARNED) st else st.copy(per = st.per + (id to p.copy(used = p.used + 1)))
    }

    // This device's switch and state (SharedPreferences "keyhints").
    private const val ON = "on"
    private var onFlow: MutableStateFlow<Boolean>? = null
    /** The hint on screen: (key, what it does), for 2.6 s. */
    val shown = MutableStateFlow<Pair<String, String>?>(null)

    fun on(context: Context): StateFlow<Boolean> = onFlow ?: MutableStateFlow(prefs(context).getBoolean(ON, true)).also { onFlow = it }

    fun setOn(context: Context, on: Boolean) {
        (on(context) as MutableStateFlow).value = on
        prefs(context).edit().putBoolean(ON, on).apply()
    }

    /** A tap on a main action (a hint id): with a keyboard connected its key may show. */
    fun tapped(context: Context, id: String) {
        val h = hints[id] ?: return
        if (!PhoneKeys.connected(context) || !on(context).value) return
        val next = tap(read(context), id, System.currentTimeMillis().toDouble()) ?: return
        write(context, next)
        shown.value = h
    }

    /** An action done with its key (a keymap id): counts toward its hint being learned. */
    fun used(context: Context, action: String) {
        val id = PhoneKeys.hintOf[action] ?: return
        write(context, key(read(context), id))
    }

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences("keyhints", 0)

    private fun read(context: Context): State {
        val p = prefs(context)
        fun d(k: String) = if (p.contains(k)) p.getLong(k, 0).toDouble() else null
        return State(d("last"), hints.keys.associateWith { id -> Per(p.getInt("$id.shown", 0), d("$id.last"), p.getInt("$id.used", 0)) })
    }

    private fun write(context: Context, st: State) {
        val e = prefs(context).edit()
        st.last?.let { e.putLong("last", it.toLong()) }
        for ((id, p) in st.per) {
            e.putInt("$id.shown", p.shown).putInt("$id.used", p.used)
            p.last?.let { e.putLong("$id.last", it.toLong()) }
        }
        e.apply()
    }
}
