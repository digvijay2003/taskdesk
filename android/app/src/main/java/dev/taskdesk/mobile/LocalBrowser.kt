package dev.taskdesk.mobile

import java.net.URI
import kotlin.math.abs

/**
 * The pages an agent opened "in the preview next to the chat" (`ui` open_artifact), kept on the task as `previews`
 * (server/store.ts `addPreview`, newest first, at most 8). The desktop app shows them next to the chat
 * (web/Previews.tsx, web/previews.ts); the phone shows them beside the chat when it is wide enough (a foldable open,
 * a tablet, ui/PreviewScreen.kt `PreviewPane`), else full screen. Pure, tested in PreviewsTest.
 */
object Previews {
    enum class Kind {
        /** `/preview/<token>/…`: the task's own files, served by Dreamshift (server/preview.ts), also on the phone listener. */
        TASK_FILE,
        /** A page the phone can load itself: claude.ai, any other https address. */
        WEB,
        /** localhost / 127.0.0.1: it runs on the person's computer, out of the phone's reach. */
        ON_COMPUTER,
        /** Anything else (file:, a broken address). */
        NONE,
        /** A share link (NetLinks `Share`): a page on the server shared with the phone, loaded from the node's loopback listener
         *  (the page is opened on a loopback listener, see PreviewSession). */
        SHARE,
        /** Dreamshift network only: a page of the server on another port (NetLinks `Port`): the preview shares the port
         *  first (`POST /api/mesh/shares`), then loads the share. */
        PORT,
        /** Dreamshift network only: any other page of the server (NetLinks `Server`): only the desktop app or a browser
         *  on the server's network opens it ([NetLinks.SERVER_NOTE]). */
        SERVER,
    }

    private val LOCAL = Regex("""^https?://(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(/|$|\?|#)""", RegexOption.IGNORE_CASE)

    /** `net`: the pairing's NetLinks context (on the Dreamshift network an old `*.ts.net` page of a chat is the server's, NetLinks.kt). */
    fun kindOf(url: String, net: NetLinks.Ctx = NetLinks.NO_CTX): Kind = when {
        url.startsWith("/local-browser/") || url.startsWith("/preview/") -> Kind.TASK_FILE
        else -> when (NetLinks.routeLink(url, net)) {
            is NetLinks.Link.Share -> Kind.SHARE
            is NetLinks.Link.LocalBrowser -> Kind.TASK_FILE
            is NetLinks.Link.Port -> Kind.PORT
            is NetLinks.Link.Server -> Kind.SERVER
            NetLinks.Link.Web -> plainKindOf(url)
        }
    }

    private fun plainKindOf(url: String): Kind = when {
        LOCAL.containsMatchIn(url) -> Kind.ON_COMPUTER
        Regex("^https?://[^/\\s]+", RegexOption.IGNORE_CASE).containsMatchIn(url) -> Kind.WEB
        else -> Kind.NONE
    }

    /** What the preview says for a page on the person's computer (localhost), which the phone cannot reach. */
    const val ON_COMPUTER = "This page runs on your computer, which the phone cannot reach. Open it there."

    /**
     * The address in the app's own form for a page: a task's file as its server path (`/local-browser/<token>/…`), a
     * share as its link (`taskdesk://netshare/<id>/…`), a web page as it is, nothing for a page on the computer or one
     * the preview must share first (PORT) or cannot open (SERVER). This is the form shown, copied and shared; what
     * the WebView loads is a loopback address of the node's listeners ([PreviewAddress], PreviewSession).
     */
    fun resolve(url: String, net: NetLinks.Ctx = NetLinks.NO_CTX): String? = when (val r = NetLinks.routeLink(url, net)) {
        is NetLinks.Link.Share -> NetLinks.shareLink(r.id, r.path)
        is NetLinks.Link.LocalBrowser -> r.path
        else -> when (kindOf(url, net)) {
            Kind.TASK_FILE -> url
            Kind.WEB -> url
            else -> null
        }
    }

    /** Where the page is, short: the file's name of a task's file, else the host (with a port). */
    fun whereOf(address: String): String {
        // A share (its link): "Shared page", or the page in it.
        if (kindOf(address) == Kind.SHARE) {
            val page = (NetLinks.routeLink(address, NetLinks.NO_CTX) as? NetLinks.Link.Share)?.path
                ?: runCatching { URI(address).rawPath }.getOrNull().orEmpty()
            val path = page.substringBefore('?').substringBefore('#')
            return if (path.isEmpty() || path == "/") tr("Shared page") else path
        }
        // A page of the task's files the person went on to: its file's name, like the agent's page.
        val url = (NetLinks.routeLink(address, NetLinks.NO_CTX) as? NetLinks.Link.LocalBrowser)?.path ?: address
        if (kindOf(url) == Kind.TASK_FILE) {
            val path = url.substringBefore('?').substringBefore('#').trimEnd('/')
            return java.net.URLDecoder.decode(path.substringAfterLast('/').replace("+", "%2B"), "UTF-8")
        }
        val u = runCatching { URI(url) }.getOrNull() ?: return url
        val host = u.host ?: return url
        return if (u.port > 0) "$host:${u.port}" else host
    }

    /** What a row says (web/previews.ts `previewName`): the agent's label, else where the page is with its path. */
    fun nameOf(url: String, label: String): String {
        if (label.isNotBlank()) return label.trim()
        if (kindOf(url) == Kind.TASK_FILE || kindOf(url) == Kind.SHARE) return whereOf(url)
        val u = runCatching { URI(url) }.getOrNull() ?: return url
        val host = u.host ?: return url
        val path = u.rawPath.orEmpty()
        return host.substringBefore('.') + (if (u.port > 0) ":${u.port}" else "") + (if (path == "/" || path.isEmpty()) "" else path)
    }

    /** How long ago (web/previews.ts `previewAgo`): now, 5 min, 2 h, 3 d. */
    fun ago(at: Double, now: Double): String {
        val m = Math.round((now - at) / 60_000.0)
        if (m < 1) return tr("now")
        if (m < 60) return tr("{n} min", "n" to m)
        val h = Math.round(m / 60.0)
        return if (h < 24) tr("{n} h", "n" to h) else tr("{n} d", "n" to Math.round(h / 24.0))
    }

    /** True when the page shown is not the one the agent opened any more (the start page button then shows). */
    fun away(current: String?, start: String): Boolean {
        if (current.isNullOrBlank()) return false
        fun norm(s: String) = s.substringBefore('#').trimEnd('/')
        return norm(current) != norm(start)
    }
}

/**
 * The two-way map between the app's own addresses and the loopback listeners the WebView loads from (the node's
 * `mobile.PreviewFiles` / `PreviewShare`, mesh/meshclient/preview.go): a task's files on `http://127.0.0.1:<files>/…`,
 * each share on `http://127.0.0.1:<its port>/…` after its one-time open address. The address the person sees, copies
 * and shares is always the app's own form, never a loopback one. Pure, tested in PreviewsTest.
 */
object PreviewAddress {
    /** The path on a share's listener that sets its cookie and goes on to `to` (meshclient `previewOpenPath`). */
    const val OPEN = "/__td/open/"

    /** The address of a task's file on the files listener (`path` as the server has it, with the query). */
    fun fileUrl(port: Int, path: String): String = "http://127.0.0.1:$port$path"

    /** The first address of a share: sets the listener's cookie, then goes on to `page` (a path with query and fragment). */
    fun openUrl(port: Int, token: String, page: String): String {
        val p = if (page.startsWith("/")) page else "/$page"
        return "http://127.0.0.1:$port$OPEN$token?to=" + java.net.URLEncoder.encode(p, "UTF-8").replace("+", "%20")
    }

    private fun parsed(address: String): URI? = runCatching { URI(address) }.getOrNull()

    /** The port of an address on 127.0.0.1 over http, else null. */
    fun loopbackPort(address: String): Int? {
        val u = parsed(address) ?: return null
        if (u.scheme?.lowercase() != "http" || u.host != "127.0.0.1" || u.port < 1) return null
        return u.port
    }

    /** True for any address that names this phone (ThisMachine: 127.0.0.0/8, localhost, ::1, 0.0.0.0, any port, http or https). */
    fun isLoopback(address: String): Boolean = parsed(address)?.host?.let(ThisMachine::host) ?: false

    /**
     * The app's own form of a loopback address: a file of the task as its server path, a page of a share (with its open
     * address resolved to the page it leads to) as the share's link; anything else unchanged.
     */
    fun toApp(address: String, files: Int?, shares: Map<Int, String>): String {
        val port = loopbackPort(address) ?: return address
        val u = parsed(address) ?: return address
        val tail = u.rawPath.orEmpty().ifEmpty { "/" } + (u.rawQuery?.let { "?$it" } ?: "") + (u.rawFragment?.let { "#$it" } ?: "")
        if (port == files) return tail
        val id = shares[port] ?: return address
        var page = tail
        if (u.rawPath.orEmpty().startsWith(OPEN)) {
            val to = u.rawQuery.orEmpty().split('&').firstOrNull { it.startsWith("to=") }?.removePrefix("to=")
            page = to?.let { runCatching { java.net.URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.getOrNull() }?.takeIf { it.startsWith("/") && !it.startsWith("//") } ?: "/"
        }
        return NetLinks.shareLink(id, page)
    }
}

/**
 * Which of a task's pages the person has not opened yet on this phone (#1413): the agent's newest page, until it is
 * opened (the chat's "Open preview" row, the Preview button, a link or beside the chat). Kept on this device per task
 * as the time of the newest page opened; pages from before this app version count as seen (`since`), so old tasks do
 * not all light up at once. The iPhone does the same (ios/Dreamshift/Previews.swift `PreviewSeen`). Pure parts tested in PreviewsTest.
 */
object PreviewSeen {
    /** The newest page when it is newer than the one opened last (and than `since`), else null. */
    fun unseen(previews: List<dev.taskdesk.mobile.api.TaskItem.PreviewRef>, seen: Double?, since: Double): dev.taskdesk.mobile.api.TaskItem.PreviewRef? {
        val p = newest(previews) ?: return null
        return if (p.at > maxOf(seen ?: 0.0, since)) p else null
    }

    /** The agent's newest page: a page the person opened themselves (`byPerson`, a path tapped in the chat) is no news. */
    fun newest(previews: List<dev.taskdesk.mobile.api.TaskItem.PreviewRef>): dev.taskdesk.mobile.api.TaskItem.PreviewRef? = previews.firstOrNull { !it.byPerson }

    private fun prefs(ctx: android.content.Context) = ctx.applicationContext.getSharedPreferences("previewSeen", 0)

    /** Start tracking once, without resetting the baseline on later launches. */
    fun initialize(ctx: android.content.Context) {
        val pr = prefs(ctx)
        if (!pr.contains("since")) pr.edit().putLong("since", System.currentTimeMillis()).apply()
    }

    /** Read the baseline that DreamshiftApp sets before any chat opens. */
    fun since(ctx: android.content.Context): Double = prefs(ctx).getLong("since", 0L).toDouble()

    fun seen(ctx: android.content.Context, task: String): Double? = prefs(ctx).let { if (it.contains("t.$task")) it.getLong("t.$task", 0L).toDouble() else null }

    /** A page of the task was opened: its time counts as seen (never back to an older one). */
    fun mark(ctx: android.content.Context, task: String, at: Double) {
        if (at <= (seen(ctx, task) ?: 0.0)) return
        prefs(ctx).edit().putLong("t.$task", at.toLong()).apply()
    }
}

/**
 * A file path in the chat's inline code (web/chatpath.ts `chatPathOf`; the same cases in web/chatpath.cases.json,
 * ChatPathTest): a tap opens it in the local browser (POST /api/tasks/<id>/open-path, server/openpath.ts). Markdown gives
 * such code a link of [SCHEME]; ChatScreen's `openLink` asks the server. The iPhone has the same (`ChatPath`).
 */
object ChatPath {
    data class Hit(val path: String, val line: Int? = null)
    const val SCHEME = "dreamshift-path"

    private val group = Regex("""^\([A-Za-z0-9_.-]+\)[A-Za-z0-9_.-]*$""")
    private val shellChar = Regex("""[<>|"'`*?{}()$;,\\]""")
    private val dollarName = Regex("""\$(?=[A-Za-z_])""")
    private val url = Regex("""^[A-Za-z][A-Za-z0-9+.-]*://""")
    private val lineTail = Regex("""^(.*?)(?::(\d+)(?:-\d+)?)?(?::\d+)?$""")
    private val named = Regex("""^[^.].*\.[A-Za-z0-9]{1,10}$""")
    private val dotName = Regex("""^\.[A-Za-z0-9][A-Za-z0-9_.-]*$""")
    private val known = Regex("""^(Makefile|Dockerfile|LICENSE|README|Procfile|Gemfile)$""")
    private val version = Regex("""^v?\d+(\.\d+)+$""")
    private val single = Regex("""^[^.]{2,}.*\.[A-Za-z][A-Za-z0-9]{0,4}$""")
    private val domain = Regex("""\.(com|org|net|edu|gov|de|io|dev|ai|co|me|eu|id|us|uk|fr|ch|at|nl)$""", RegexOption.IGNORE_CASE)

    /** A path part that is a shell word or a call, not a name (route folders like "(marketing)" stay). */
    fun unfit(part: String): Boolean {
        val name = if (group.matches(part)) part.replace("(", "").replace(")", "") else part
        return shellChar.containsMatchIn(dollarName.replace(name, ""))
    }

    fun of(text: String): Hit? {
        var s = text.trim()
        if (s.isEmpty() || s.length > 500 || s.any { it.isWhitespace() }) return null
        if (s.lowercase().startsWith("file://")) {
            s = s.substring(7).let { if (it.lowercase().startsWith("localhost/")) it.substring(9) else it }
            s = decode(s) ?: return null
        } else if (url.containsMatchIn(s)) return null
        val m = lineTail.matchEntire(s) ?: return null
        var p = m.groupValues[1]
        val line = m.groupValues[2].takeIf { it.isNotEmpty() }?.toIntOrNull()
        if (p.startsWith("./")) p = p.substring(2)
        if (p.isEmpty() || ':' in p || p.startsWith("//") || p.startsWith("$") || (p.startsWith("~") && !p.startsWith("~/"))) return null
        val home = p.startsWith("~/")
        val abs = p.startsWith("/")
        val body = if (home) p.substring(2) else if (abs) p.substring(1) else p
        val folder = body.endsWith("/")
        val parts = (if (folder) body.dropLast(1) else body).split("/")
        if (parts.any { it.isEmpty() || it == "." || it == ".." } || parts.any { unfit(it) }) return null
        // A folder: only with its full path ("~/site/", "/tmp/out/").
        if (folder) return if ((abs || home) && line == null) Hit(p) else null
        val last = parts.last()
        if (!named.matches(last) && !dotName.matches(last) && !known.matches(last)) return null
        if (parts.size == 1 && !abs && !home) {
            if (version.matches(last)) return null
            if (line == null && (!single.matches(last) || domain.containsMatchIn(last))) return null
        }
        return Hit(p, line)
    }

    /** Percent-decoding as JavaScript's decodeURIComponent (a "+" stays a "+"); null when it is broken. */
    private fun decode(s: String): String? = runCatching { java.net.URLDecoder.decode(s.replace("+", "%2B"), "UTF-8") }.getOrNull()

    /** The link Markdown puts on such inline code (`dreamshift-path:open?p=<path>`), and the path back from it. */
    fun link(path: String): String = "$SCHEME:open?p=" + java.net.URLEncoder.encode(path, "UTF-8").replace("+", "%20")

    fun pathOf(url: String): String? {
        if (!url.startsWith("$SCHEME:open?p=")) return null
        return decode(url.substring("$SCHEME:open?p=".length))
    }
}

/**
 * A link tapped in the chat or on a card (#1413). A path on the server (`/home/…/index.html`, `file://…`, `~/…`) does
 * not open on the phone: when it is one of the task's previews (same path, the folder's index.html, else the same file
 * name) that preview opens, else a short note says so ([NOTE]). Anything else goes the usual way. The iPhone does the
 * same (ios/Dreamshift/Previews.swift `PreviewTap`). Tested in PreviewsTest.
 */
object PreviewTap {
    sealed interface Result {
        data class Open(val preview: dev.taskdesk.mobile.api.TaskItem.PreviewRef) : Result
        data object ServerFile : Result
        data object Other : Result
    }

    const val NOTE = "This file is on the server; ask the agent to open it in the local browser."

    fun of(raw: String, previews: List<dev.taskdesk.mobile.api.TaskItem.PreviewRef>): Result {
        val s = raw.trim()
        // The old /preview/ addresses, which older versions saved in chats, open too (saved data: read with no end date).
        // A link to one of the task's own pages (`/local-browser/<token>/…` or legacy `/preview/<token>/…`).
        if (s.startsWith("/local-browser/") || s.startsWith("/preview/")) return previews.firstOrNull { it.url == s }?.let { Result.Open(it) } ?: Result.Other
        val path = serverPath(s) ?: return Result.Other
        return match(path, previews)?.let { Result.Open(it) } ?: Result.ServerFile
    }

    /** The path a link names on the server, or null for anything else (a web page, mailto:, a relative link). */
    fun serverPath(s: String): String? {
        var p = when {
            s.lowercase().startsWith("file://") -> s.substring(7).let { if (it.lowercase().startsWith("localhost/")) it.substring(9) else it }
            s.startsWith("~/") || (s.startsWith("/") && !s.startsWith("//")) -> s
            else -> return null
        }
        p = runCatching { java.net.URLDecoder.decode(p.replace("+", "%2B"), "UTF-8") }.getOrDefault(p)
        return if (p.length > 1) p else null
    }

    /** The task's page for a server path: the same file, a folder's index.html, else the same file name (newest first). */
    fun match(path: String, previews: List<dev.taskdesk.mobile.api.TaskItem.PreviewRef>): dev.taskdesk.mobile.api.TaskItem.PreviewRef? {
        fun trim(s: String) = if (s.length > 1 && s.endsWith("/")) s.dropLast(1) else s
        val want = trim(path)
        // `~/x` from the agent: the same file as `/home/<user>/x` on the server.
        fun same(a: String, b: String) = a == b || (b.startsWith("~/") && a.endsWith(b.substring(1)))
        previews.firstOrNull { p -> p.path?.let { same(trim(it), want) } ?: false }?.let { return it }
        previews.firstOrNull { p -> p.path?.let { same(trim(it) + "/index.html", want) } ?: false }?.let { return it }
        val name = base(want)
        if (name.isEmpty()) return null
        return previews.firstOrNull { p ->
            (p.path != null && base(trim(p.path)) == name) ||
                ((p.url.startsWith("/local-browser/") || p.url.startsWith("/preview/")) && runCatching { java.net.URLDecoder.decode(base(trim(p.url)).replace("+", "%2B"), "UTF-8") }.getOrNull() == name) ||
                p.label.trim() == name
        }
    }

    private fun base(s: String) = s.split('/').lastOrNull { it.isNotEmpty() }.orEmpty()
}

/**
 * Elements the person picked in the desktop app's local browser (web/picker.ts `pickBlock`): the block the agent reads after
 * the person's text. The chat shows a short list instead (web/Chat.tsx `PickedList`). A port of `splitPicks`, tested
 * against web/picker.cases.json (PicksTest), like the iPhone.
 */
object Picks {
    const val HEAD = "Elements picked in the local browser (each one's screenshot is the image named):"
    /** The head before the preview was renamed "Local browser": messages sent before still carry it. */
    const val OLD_HEAD = "Elements picked in the preview (each one's screenshot is the image named):"
    private const val ATTACHED = "Attached files (open them with the Read tool):"

    /** One picked element: its screenshot's image number (0: none), its first line, where it is written, selector, page. */
    data class Shown(val n: Int, val what: String, val source: String, val selector: String, val url: String)

    private val HEAD_LINE = Regex("""^- (?:\[image #(\d+)\]|element): (.*)$""")
    private val DETAIL = Regex("""^ {2}(\w+): (.*)$""")
    private val FRAMEWORK = Regex("^(react|vue|svelte|angular)$")
    private val SOURCE = Regex(""" · (?:written )?at (\S+)""")

    /** The lines for one picked element under its image number (0: no screenshot): web/picker.ts pickLines, the `lines`
     *  cases of web/picker.cases.json. */
    fun lines(p: BrowserPick, n: Int): List<String> {
        val attrs = listOfNotNull(
            p.id?.takeIf { it.isNotEmpty() }?.let { "id=\"$it\"" },
            p.classes.takeIf { it.isNotEmpty() }?.let { "class=\"${it.joinToString(" ")}\"" },
            p.role?.takeIf { it.isNotEmpty() }?.let { "role=\"$it\"" },
        )
        val open = "<${p.tag}${if (attrs.isEmpty()) "" else " " + attrs.joinToString(" ")}>"
        val label = p.label.orEmpty()
        val named = if (p.text.isNotEmpty()) " \"${one(p.text, 80)}\"" else if (label.isNotEmpty()) " \"${one(label, 80)}\"" else ""
        val lines = mutableListOf(
            "- ${if (n > 0) "[image #$n]" else "element"}: $open$named",
            "  page: ${if (p.title.isEmpty()) "" else one(p.title, 80) + " · "}${p.url}",
            "  selector: ${p.selector}",
        )
        p.frame?.takeIf { it.isNotEmpty() }?.let { lines += "  inside a frame of another site ($it): only the frame itself could be picked" }
        p.component?.let { c ->
            val names = c.chain.filter { it != "?" }
            val file = c.file.orEmpty()
            val src = if (file.isEmpty()) "" else file + (c.line?.takeIf { it != 0 }?.let { l -> ":$l" + (c.column?.takeIf { it != 0 }?.let { ":$it" } ?: "") } ?: "")
            val at = when {
                src.isEmpty() -> ""
                c.compiled.isNullOrEmpty() -> " · written at $src"
                else -> " · at $src of the served, compiled module (its source map did not say; the source line differs)"
            }
            lines += "  ${c.framework}: ${if (names.isEmpty()) "component" else names.joinToString(" in ") { "<$it>" }}$at"
        }
        p.comment?.takeIf { it.isNotEmpty() }?.let { lines += "  comment: ${one(it, 600)}" }
        p.area?.let { a ->
            lines += "  area: the person marked ${num(a.width)}×${num(a.height)} px at ${num(a.x)},${num(a.y)} (the screenshot shows it; the element is the smallest one around it)"
        }
        lines += "  path: ${p.path}"
        lines += "  box: ${num(p.rect.width)}×${num(p.rect.height)} px at ${num(p.rect.x)},${num(p.rect.y)} in a ${num(p.viewport.width)}×${num(p.viewport.height)} viewport" +
            (if (p.dpr != 1.0) " @${num(p.dpr)}x" else "") + (if (p.visible == null) " (out of view)" else "")
        val styles = p.styles.filter { it.size == 2 }
        if (styles.isNotEmpty()) lines += "  styles: " + styles.joinToString("; ") { "${it[0]}: ${it[1]}" }
        if (label.isNotEmpty() && p.text.isNotEmpty()) lines += "  label: ${one(label, 120)}"
        lines += "  html: ${one(p.html, 1500)}"
        // Each one line, whatever the page put into a selector or an address.
        return lines.map { it.replace(BREAKS, " ") }
    }

    private val BREAKS = Regex("[\\r\\n\\u2028\\u2029]+")

    /** JavaScript's \s (web/picker.ts cuts with it; Java's \s has only the ASCII ones). */
    private fun jsSpace(c: Char) = c in "\t\n\u000B\u000C\r \u00A0\u1680\u2028\u2029\u202F\u205F\u3000\uFEFF" || c in '\u2000'..'\u200A'

    /** `s` on one line, cut at `max` UTF-16 units with "…", never through an emoji (the web's one(), clipDots). */
    private fun one(s: String, max: Int): String {
        val t = buildString {
            var gap = false
            for (c in s) {
                if (jsSpace(c)) { gap = true; continue }
                if (gap && isNotEmpty()) append(' ')
                gap = false
                append(c)
            }
        }
        return if (t.length <= max) t else UndoText.clip(t, max - 1).trimEnd(' ') + "…"
    }

    /** A number as JavaScript writes it in a text: 44, 2.625. */
    private fun num(d: Double) = if (d == Math.rint(d) && abs(d) < 1e15) d.toLong().toString() else d.toString()

    /** The message's text without the block, and the elements in it. */
    fun split(text: String): Pair<String, List<Shown>> {
        val found = listOf(HEAD, OLD_HEAD).mapNotNull { h ->
            val i = text.indexOf("\n$h\n")
            val at = if (text.startsWith("$h\n")) 0 else if (i >= 0) i + 1 else -1
            if (at >= 0) at to h else null
        }.minByOrNull { it.first } ?: return text to emptyList()
        val (at, head) = found
        val rest = text.substring(at + head.length + 1)
        val end = rest.indexOf("\n\n$ATTACHED")
        val block = if (end >= 0) rest.substring(0, end) else rest
        val after = if (end >= 0) rest.substring(end) else ""
        data class M(val n: Int, val what: String, var source: String = "", var selector: String = "", var url: String = "")
        val picks = mutableListOf<M>()
        for (line in block.split('\n')) {
            val head = HEAD_LINE.find(line)
            if (head != null) {
                picks += M(head.groupValues[1].toIntOrNull() ?: 0, head.groupValues[2])
                continue
            }
            val last = picks.lastOrNull() ?: continue
            val kv = DETAIL.find(line) ?: continue
            val (key, value) = kv.destructured
            when {
                key == "selector" -> last.selector = value
                key == "page" -> last.url = value.split(" · ").last()
                FRAMEWORK.matches(key) -> last.source = SOURCE.find(value)?.groupValues?.get(1) ?: ""
            }
        }
        val body = (text.substring(0, at).trimEnd('\n') + after).trim()
        return body to picks.map { Shown(it.n, it.what, it.source, it.selector, it.url) }
    }
}
