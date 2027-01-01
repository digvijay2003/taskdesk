package dev.taskdesk.mobile

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.IDN
import java.net.URI
import java.net.URLEncoder
import kotlin.math.*

/** Only ordinary web addresses go directly into the WebView. A Dreamshift link goes through Previews.resolve. */
fun previewAddress(input: String): String? {
    val s = DeepLink.canonical(input.trim()) // `dreamshift://netshare/…` too
    if (s.isEmpty()) return null
    if (s.startsWith("taskdesk://netshare/") || s.startsWith("/local-browser/") || s.startsWith("/preview/")) return s
    if (s.startsWith('/') || s.startsWith("~/")) return null
    val address = Omnibox.addressOrSearch(s) ?: return null
    if (!Omnibox.looksLikeUrl(s)) return address // a search page
    // URI reads no host with letters outside ASCII (müller.de): it gets the host's xn-- form; and none of the characters
    // it refuses in a pasted address ("?q=a b", "a|b", a bare %): encoded, as a browser and iOS's URL do.
    return runCatching { URI(uriSafe(address.replace(HOST) { it.groupValues[1] + IDN.toASCII(it.groupValues[2]) })) }.getOrNull()?.takeIf { it.host != null && it.userInfo == null }?.toString()
}

private val HOST = Regex("""^(https?://)([^/:?#@\[]+)""", RegexOption.IGNORE_CASE)
/** What java.net.URI refuses but a browser encodes: spaces (also Unicode ones), control characters, " < > \\ ^ ` { | },
 *  a % that starts no %XX, and after the host [ ] and every # after the first. Percent-encoded as UTF-8; tabs and line
 *  breaks are dropped, as a browser does with a pasted address; everything else stays as it is. */
private fun uriSafe(raw: String): String {
    val s = raw.replace(Regex("[\t\r\n]"), "")
    val pathAt = s.indexOf("://").let { at -> if (at < 0) 0 else s.indexOfAny(charArrayOf('/', '?', '#'), at + 3).let { if (it < 0) s.length else it } }
    val out = StringBuilder()
    var hashes = 0
    var i = 0
    while (i < s.length) {
        val cp = s.codePointAt(i)
        val hex = { k: Int -> k < s.length && s[k] in "0123456789abcdefABCDEF" }
        if (cp == '#'.code) hashes++
        val refused = if (cp == '%'.code) !(hex(i + 1) && hex(i + 2))
        else Character.isWhitespace(cp) || Character.isSpaceChar(cp) || Character.isISOControl(cp) || (cp < 128 && "\"<>\\^`{|}".indexOf(cp.toChar()) >= 0) ||
            (i >= pathAt && (cp == '['.code || cp == ']'.code || (cp == '#'.code && hashes > 1)))
        if (refused) String(Character.toChars(cp)).toByteArray(Charsets.UTF_8).forEach { out.append('%').append("%02X".format(it.toInt() and 0xFF)) }
        else out.appendCodePoint(cp)
        i += Character.charCount(cp)
    }
    return out.toString()
}

/** What ↵ in an address bar opens: the rule of web/omnibox.ts (`addressOrSearch`, `looksLikeUrl`, `numberLike`,
 *  `foreignScheme`); web, iOS and Android all run the cases of web/omnibox.cases.json. null: nothing, or a foreign scheme. */
object Omnibox {
    private val SCHEME = Regex("""^[a-z][a-z0-9+.-]*://""", RegexOption.IGNORE_CASE)
    private val WEB = Regex("""^https?://""", RegexOption.IGNORE_CASE)
    private val FULL_WITH_PATH = Regex("""^https?://[^${JsSpace.CLASS}/?#]+[/?#]""", RegexOption.IGNORE_CASE)
    private val BARE_SCHEME = Regex("""^(javascript|vbscript|data|blob|file|about|view-source|mailto|tel|sms|intent):""", RegexOption.IGNORE_CASE)
    private val LOCAL = Regex("""^(localhost|\[::1])(:[0-9]+)?([/?#]|$)""", RegexOption.IGNORE_CASE)
    private val NAMED = Regex("""^[\p{L}\p{M}\p{N}_-]+(\.[\p{L}\p{M}\p{N}_-]+)+(:[0-9]+)?([/?#]|$)""")
    private val IP = Regex("""^[0-9]{1,3}(\.[0-9]{1,3}){3}(:[0-9]+)?([/?#]|$)""")
    private val HOST_PART = Regex("""^(\[[^]]*]|[^:/?#]*)""")
    private val LOCAL_HOST = Regex("""^(?:(?:[A-Za-z0-9_-]+\.)*localhost|\[::1]|[0-9]{1,3}(?:\.[0-9]{1,3}){3})$""", RegexOption.IGNORE_CASE)

    fun addressOrSearch(q: String): String? {
        val s = q.trim()
        if (s.isEmpty() || foreignScheme(s)) return null
        if (!looksLikeUrl(s)) return searchUrl(s)
        if (WEB.containsMatchIn(s)) return s
        val host = HOST_PART.find(s)?.groupValues?.get(1).orEmpty()
        return (if (LOCAL_HOST.matches(host)) "http://" else "https://") + s
    }

    /** Does the input look like an address rather than words to search for? A host may have letters of any script. A
     *  space makes it words, except after the host of a full http(s) address. */
    fun looksLikeUrl(q: String): Boolean {
        val s = q.trim()
        if (s.isEmpty() || numberLike(s)) return false
        if (s.any { it.isWhitespace() } && !FULL_WITH_PATH.containsMatchIn(s)) return false
        return SCHEME.containsMatchIn(s) || LOCAL.containsMatchIn(s) || NAMED.containsMatchIn(s) || IP.containsMatchIn(s)
    }

    /** A scheme an address bar never opens: one with "//" other than http(s), or one of the few without (javascript:, …).
     *  Words with a colon ("TypeError: x", "site:github.com x") are no scheme. */
    fun foreignScheme(q: String): Boolean {
        val s = q.trim()
        return (SCHEME.containsMatchIn(s) && !WEB.containsMatchIn(s)) || BARE_SCHEME.containsMatchIn(s)
    }

    /** The Google search page for the words, encoded like the web's encodeURIComponent. */
    fun searchUrl(q: String): String = "https://www.google.com/search?q=" + URLEncoder.encode(q.trim(), "UTF-8")
        .replace("+", "%20").replace("%21", "!").replace("%27", "'").replace("%28", "(").replace("%29", ")").replace("%7E", "~")
}

/** A number or a version ("3.14", "1.2.3", "v1.2.3"): dotted, its last label digits only, and no four-part IPv4
 *  address. A site's last label has a letter, so this is words to search for (`numberLike` in web/omnibox.ts). */
internal fun numberLike(s: String): Boolean {
    val host = s.trim().split(Regex("[:/?#]"))[0]
    return Regex("""^[\p{L}\p{M}\p{N}_-]+(\.[\p{L}\p{M}\p{N}_-]+)+$""").matches(host) &&
        Regex("""\.[0-9]+$""").containsMatchIn(host) &&
        !Regex("""^[0-9]{1,3}(\.[0-9]{1,3}){3}$""").matches(host)
}

@Serializable data class BrowserItem(
    val id: String = "", val task: String? = null, val url: String = "", val title: String = "",
    val name: String = "", val state: String = "", val path: String? = null,
    val tool: String = "", val target: String = "", val note: String = "", val n: Int = 0,
    val thumb: String? = null,
)

@Serializable data class PickRect(val x: Float, val y: Float, val w: Float, val h: Float) {
    fun map() = mapOf("x" to x, "y" to y, "w" to w, "h" to h)
    fun crop(width: Int, height: Int): PickRect? {
        val l = (x * width).coerceIn(0f, width.toFloat())
        val t = (y * height).coerceIn(0f, height.toFloat())
        val r = ((x + w) * width).coerceIn(0f, width.toFloat())
        val b = ((y + h) * height).coerceIn(0f, height.toFloat())
        return if (r > l && b > t) PickRect(l, t, r - l, b - t) else null
    }
    companion object {
        fun between(a: Pt, b: Pt) = PickRect(min(a.x, b.x), min(a.y, b.y), abs(a.x - b.x), abs(a.y - b.y))
    }
}
/**
 * One picked element: `Picked` of web/picker.ts, as the preview's script (web/phone-pick.js) gives it (its styles as
 * [name, value] pairs, in their order) or made from a server browser pick ([fromServer], the web's pagePick).
 */
@Serializable data class BrowserPick(
    val url: String = "", val title: String = "", val tag: String = "element", val id: String? = null,
    val classes: List<String> = emptyList(), val selector: String = "", val path: String = "", val text: String = "",
    val html: String = "", val role: String? = null, val label: String? = null, val rect: Box = Box(), val visible: Box? = null,
    val viewport: Size = Size(), val dpr: Double = 1.0, val styles: List<List<String>> = emptyList(),
    val component: Component? = null, val frame: String? = null, val comment: String? = null, val area: Box? = null,
    /** The element's box as fractions of the visible web view (what the snapshot is cropped to). */
    val crop: Box? = null,
) {
    @Serializable data class Box(val x: Double = 0.0, val y: Double = 0.0, val width: Double = 0.0, val height: Double = 0.0) {
        fun rect() = PickRect(x.toFloat(), y.toFloat(), width.toFloat(), height.toFloat())
    }
    @Serializable data class Size(val width: Double = 0.0, val height: Double = 0.0)
    @Serializable data class Component(
        val framework: String = "", val chain: List<String> = emptyList(), val file: String? = null,
        val line: Int? = null, val column: Int? = null, val compiled: String? = null,
    )

    /** Where a note pinned to it sits in the server browser's page (its rect, as the server keeps pins). */
    fun pinRect() = mapOf("x" to rect.x, "y" to rect.y, "w" to rect.width, "h" to rect.height)

    companion object {
        private val NAME = Regex("^([a-zA-Z0-9-]+)(?:#([^.\\s]+))?((?:\\.[^.\\s]+)*)")

        /** A server browser pick in the shape of a local one (web/picker.ts pagePick), for the same block. */
        fun fromServer(i: ServerPick): BrowserPick {
            val m = NAME.find(i.name)
            return BrowserPick(
                url = i.url, title = i.title, tag = m?.groupValues?.get(1)?.lowercase() ?: "element",
                id = m?.groupValues?.get(2)?.ifEmpty { null }, classes = (m?.groupValues?.get(3) ?: "").split('.').filter { it.isNotEmpty() },
                selector = i.selector, path = i.selector, text = i.text, html = i.html,
                rect = Box(i.rect.x.toDouble(), i.rect.y.toDouble(), i.rect.w.toDouble(), i.rect.h.toDouble()),
                viewport = Size(i.viewport.w, i.viewport.h),
            )
        }
    }
}

/** What the server browser's picker tells of an element (`info` of server/browser.ts PICK_JS, the web's PickInfo): its rect in page pixels. */
@Serializable data class ServerPick(
    val url: String = "", val title: String = "", val name: String = "", val selector: String = "", val text: String = "",
    val html: String = "", val rect: PickRect = PickRect(0f, 0f, 0f, 0f), val viewport: Viewport = Viewport(),
) {
    @Serializable data class Viewport(val w: Double = 0.0, val h: Double = 0.0)
}

@Serializable data class BrowserTools(
    val t: String, val id: String? = null, val list: List<BrowserItem> = emptyList(),
    val steps: List<BrowserItem> = emptyList(), val step: BrowserItem? = null, val info: ServerPick? = null,
    val shot: String? = null, val data: String? = null, val name: String? = null,
) {
    companion object {
        val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false; isLenient = true }
    }
}

data class BrowserDraft(val url: String, val image: ByteArray? = null, val pick: BrowserPick? = null, val prompt: String = "") {
    companion object {
        /**
         * A capture of the preview as the person sees it: the page line of the draft and of its pick is the address the
         * app shows for [webUrl] ([shown]: a share link or a task file's path for a listener page), never the phone's
         * loopback listener the preview loads from.
         */
        fun shown(webUrl: String, image: ByteArray, pick: BrowserPick?, shown: (String) -> String): BrowserDraft {
            val page = shown(webUrl)
            return BrowserDraft(page, image, pick?.copy(url = page))
        }
    }

    fun message(note: String, path: String?): String {
        fun clean(s: String) = s.replace(Regex("[\\r\\n]+"), " ").take(2048)
        val text = when {
            pick != null -> (listOf(Picks.HEAD) + Picks.lines(pick, if (path == null) 0 else 1)).joinToString("\n")
            image != null -> "Screenshot of " + clean(url)
            else -> ""
        }
        return Attachments.compose(listOf(note.trim(), text).filter { it.isNotBlank() }.joinToString("\n\n"), listOfNotNull(path?.let { it + " (image #1)" }))
    }
}
