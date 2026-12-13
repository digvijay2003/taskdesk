package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.taskdesk.mobile.Demo
import dev.taskdesk.mobile.Previews
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.TaskItem

/**
 * The chat's Previews button: one page opens at once, several show a list (newest first) to pick from. `fresh`: the
 * agent just opened a page that is not shown yet (tinted, like the iPhone's).
 */
@Composable
fun PreviewsButton(previews: List<TaskItem.PreviewRef>, fresh: Boolean = false, onOpen: (TaskItem.PreviewRef) -> Unit) {
    if (previews.isEmpty()) return
    val p = LocalPalette.current
    var menu by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { if (previews.size == 1) onOpen(previews[0]) else menu = true }) {
            Box {
                Icon(Glyphs.Preview, if (previews.size == 1) tr("Open the preview") else tr("Previews ({n})", "n" to previews.size), tint = if (fresh) p.info else androidx.compose.ui.graphics.Color.Unspecified)
                // A dot while the agent's newest page was not opened on this phone (#1413).
                if (fresh) Box(
                    Modifier.align(Alignment.TopEnd).offset(x = 3.dp, y = (-3).dp).size(9.dp)
                        .background(p.bg, androidx.compose.foundation.shape.CircleShape).padding(1.5.dp)
                        .background(p.info, androidx.compose.foundation.shape.CircleShape),
                )
            }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            Text(tr("Previews"), style = MaterialTheme.typography.labelMedium, color = p.inkFaint, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            val now = System.currentTimeMillis().toDouble()
            previews.forEach { pv ->
                DropdownMenuItem(
                    leadingIcon = { Icon(Glyphs.Preview, null, tint = p.inkMuted) },
                    text = {
                        Column {
                            Text(Previews.nameOf(pv.url, pv.label), color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                listOf(Previews.whereOf(pv.url), shownAgo(pv.at, now)).filter { it.isNotBlank() }.joinToString(" · "),
                                style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    },
                    onClick = { menu = false; onOpen(pv) },
                )
            }
        }
    }
}

/** Previews.ago in the app's language ("now", "5 min", "2 h", "3 d"; Previews.ago stays English for its tests). */
private fun shownAgo(at: Double, now: Double): String {
    val m = Math.round((now - at) / 60_000.0)
    if (m < 1) return tr("now")
    if (m < 60) return tr("{n} min", "n" to m)
    val h = Math.round(m / 60.0)
    return if (h < 24) tr("{n} h", "n" to h) else tr("{n} d", "n" to Math.round(h / 24.0))
}

/**
 * Pinned at the bottom of the chat, right above the reply box, while the agent's newest page has not been opened on
 * this phone (#1413): it stays until it is opened, also when the person comes to the chat later (a notification, the
 * list, after the background). Open preview shows it full screen (beside the chat where the window has room).
 */
@Composable
fun PreviewPending(preview: TaskItem.PreviewRef, modifier: Modifier = Modifier, open: () -> Unit) {
    val p = LocalPalette.current
    Row(
        modifier.fillMaxWidth().clip(androidx.compose.foundation.shape.RoundedCornerShape(12.dp)).background(p.info.copy(alpha = 0.12f))
            .clickable(onClickLabel = tr("Open preview"), onClick = open).padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Glyphs.Preview, null, tint = p.info, modifier = Modifier.padding(end = 10.dp))
        Column(Modifier.weight(1f)) {
            Text(tr("New in the preview"), style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
            Text(Previews.nameOf(preview.url, preview.label), color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
        }
        androidx.compose.material3.Button(onClick = open) { Text(tr("Open preview")) }
    }
}

/**
 * One page of the preview (web/Artifact.tsx on the desktop), full screen or beside the chat (`beside`: a foldable
 * open, a tablet; MainActivity): a task's file through the app's own connection (`fileResponse`: Tailscale or the
 * Taskdesk network alike), a share link on its own origin through the same connection (`shareResponse`), a tailnet
 * page or claude.ai in the WebView as it is; a page on the person's computer (localhost) only says so. On the
 * Taskdesk network (NetLinks.kt) a page of the server on another port is shared first (`Api.sharePort`), and any other
 * page of the server says that the desktop app opens it. Back goes back in the page first.
 */
@SuppressLint("SetJavaScriptEnabled")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PreviewScreen(preview: TaskItem.PreviewRef, api: Api?, demo: Boolean, beside: Boolean = false, onClose: () -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val net = api?.netCtx ?: dev.taskdesk.mobile.NetLinks.NO_CTX
    val kind = Previews.kindOf(preview.url, net)
    // The demo has no server: its task files are pages of the app itself.
    val demoHtml = if (demo && kind == Previews.Kind.TASK_FILE) Demo.previewHtml(preview.url) else null
    // A page on another port of the server (Taskdesk network): no address until the server shared it with the phone.
    var startState by remember(preview.url) { mutableStateOf(if (demoHtml != null) Demo.PREVIEW_BASE + preview.url else Previews.resolve(preview.url, net)) }
    var portError by remember(preview.url) { mutableStateOf<String?>(null) }
    androidx.compose.runtime.LaunchedEffect(preview.url) {
        val port = dev.taskdesk.mobile.NetLinks.routeLink(preview.url, net) as? dev.taskdesk.mobile.NetLinks.Link.Port ?: return@LaunchedEffect
        if (api == null) { portError = tr("not connected"); return@LaunchedEffect }
        try {
            startState = Previews.shareOrigin(api.sharePort(port.port)) + port.path
        } catch (e: Exception) {
            portError = e.message ?: e.javaClass.simpleName
        }
    }
    val start = startState
    var title by remember(preview.url) { mutableStateOf("") }
    var current by remember(preview.url) { mutableStateOf(start) }
    var canBack by remember { mutableStateOf(false) }
    var canForward by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }

    val web = remember(preview.url, start) {
        if (start == null) null else WebView(ctx).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.loadWithOverviewMode = true
            settings.useWideViewPort = true
            settings.builtInZoomControls = true
            settings.displayZoomControls = false
            webChromeClient = object : WebChromeClient() {
                override fun onReceivedTitle(view: WebView, t: String?) { title = t.orEmpty() }
            }
            webViewClient = object : WebViewClient() {
                // http(s) stays in the preview; mail, phone and app links go to the app that handles them.
                override fun shouldOverrideUrlLoading(view: WebView, r: WebResourceRequest): Boolean {
                    val scheme = r.url.scheme?.lowercase()
                    if (scheme == "http" || scheme == "https") return false
                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, r.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    return true
                }
                // A task's files and shared pages: answered here through the app's connection, never from the network.
                override fun shouldInterceptRequest(view: WebView, r: WebResourceRequest): WebResourceResponse? {
                    val address = r.url.toString()
                    if (r.url.host?.lowercase()?.endsWith(Previews.SHARE_SUFFIX) == true) {
                        val res = shareResponse(api, address, r.method ?: "GET", r.requestHeaders.orEmpty(), r.isForMainFrame)
                        if (r.isForMainFrame && res.responseHeaders?.containsKey(OWN_ERROR) == true) view.post { failed = res.reasonPhrase; loading = false }
                        return res
                    }
                    if (!address.startsWith(Previews.ORIGIN + "/")) return null
                    val res = fileResponse(api, address, r.requestHeaders.orEmpty(), r.isForMainFrame)
                    if (r.isForMainFrame && res.statusCode >= 500) view.post { failed = res.reasonPhrase; loading = false }
                    return res
                }
                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) { loading = true; failed = null }
                override fun onPageFinished(view: WebView, url: String?) { loading = false }
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    current = url ?: current
                    canBack = view.canGoBack()
                    canForward = view.canGoForward()
                }
                override fun onReceivedError(view: WebView, r: WebResourceRequest, error: WebResourceError) {
                    if (r.isForMainFrame) { failed = error.description?.toString().orEmpty().ifBlank { "error ${error.errorCode}" }; loading = false }
                }
            }
            if (demoHtml != null) loadDataWithBaseURL(start, demoHtml, "text/html", "utf-8", null) else loadUrl(start)
        }
    }
    DisposableEffect(web) { onDispose { web?.apply { stopLoading(); destroy() } } }
    BackHandler { if (web?.canGoBack() == true) web.goBack() else onClose() }

    // What "Open in browser" and Share give: the page shown now (the agent's page for one on the computer).
    // A task's file has no address outside the app: Share gives its path, Open in browser is not offered.
    // A shared page (and any page of the server on the Taskdesk network) has none a browser could reach: neither is
    // offered, only Copy link with its `taskdesk://netshare/<id>` link, which opens it in the phone and desktop apps.
    val shareUrl = if (kind == Previews.Kind.TASK_FILE) preview.url else (current?.takeUnless { demoHtml != null } ?: start ?: preview.url)
    val shownShare = (current ?: start)?.let { Previews.shareIdOf(it) }
    val appOnly = shownShare != null || kind == Previews.Kind.SHARE || kind == Previews.Kind.PORT || kind == Previews.Kind.SERVER
    val heading = title.takeIf { it.isNotBlank() && it != current && !it.startsWith("http") } ?: Previews.nameOf(preview.url, preview.label)

    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.Filled.Close, if (beside) tr("Close the preview") else tr("Close")) } },
                title = {
                    Column {
                        Text(heading, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                        // The agent's page names its file (a task's file) or host; a page the person went on to, its host.
                        Text(Previews.whereOf(if (start != null && current != null && Previews.away(current, start)) current!! else preview.url), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall, color = p.inkFaint)
                    }
                },
                actions = {
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, tr("More")) }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            if (demoHtml == null && kind == Previews.Kind.WEB && !appOnly) {
                                DropdownMenuItem(text = { Text(tr("Open in browser")) }, onClick = {
                                    menu = false
                                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(shareUrl))) }
                                })
                            }
                            if (!appOnly) DropdownMenuItem(text = { Text(tr("Share")) }, onClick = {
                                menu = false
                                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, shareUrl).putExtra(Intent.EXTRA_SUBJECT, heading)
                                runCatching { ctx.startActivity(Intent.createChooser(send, null)) }
                            })
                            val linkId = shownShare ?: (dev.taskdesk.mobile.NetLinks.routeLink(preview.url, net) as? dev.taskdesk.mobile.NetLinks.Link.Share)?.id
                            if (linkId != null) DropdownMenuItem(text = { Text(tr("Copy link")) }, onClick = {
                                menu = false
                                val page = current?.let { c -> runCatching { java.net.URI(c) }.getOrNull()?.takeIf { Previews.shareIdOf(c) == linkId }?.let { u -> u.rawPath.orEmpty() + (u.rawQuery?.let { q -> "?$q" } ?: "") } } ?: "/"
                                val cm = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                cm.setPrimaryClip(android.content.ClipData.newPlainText(heading, dev.taskdesk.mobile.NetLinks.shareLink(linkId, page)))
                                android.widget.Toast.makeText(ctx, tr("Link copied. It opens in the Taskdesk apps."), android.widget.Toast.LENGTH_SHORT).show()
                            })
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
        bottomBar = {
            if (web != null) Column(Modifier.navigationBarsPadding()) {
                HorizontalDivider(color = p.line)
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                    IconButton(onClick = { web.goBack() }, enabled = canBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
                    IconButton(onClick = { web.goForward() }, enabled = canForward) { Icon(Icons.AutoMirrored.Filled.ArrowForward, tr("Forward")) }
                    IconButton(onClick = { failed = null; web.reload() }) { Icon(Icons.Filled.Refresh, tr("Reload")) }
                    // Back to the page the agent opened, once the person went elsewhere.
                    IconButton(
                        onClick = { if (demoHtml != null) web.loadDataWithBaseURL(start, demoHtml, "text/html", "utf-8", null) else start?.let(web::loadUrl) },
                        enabled = start != null && Previews.away(current, start),
                    ) { Icon(Icons.Filled.Home, tr("Back to the page the agent opened")) }
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            if (web == null) {
                Note(
                    when {
                        kind == Previews.Kind.ON_COMPUTER -> tr(Previews.ON_COMPUTER)
                        kind == Previews.Kind.SERVER -> tr(dev.taskdesk.mobile.NetLinks.SERVER_NOTE)
                        kind == Previews.Kind.PORT && portError != null -> tr("This page could not be shared with your phone ({why}).", "why" to portError!!)
                        kind == Previews.Kind.PORT -> tr("Sharing this page with your phone…")
                        else -> tr("This page can't be shown here.")
                    },
                    preview.url,
                )
            } else {
                AndroidView(factory = { web }, modifier = Modifier.fillMaxSize())
                if (loading) LinearProgressIndicator(Modifier.fillMaxWidth().align(Alignment.TopCenter), color = p.inkMuted, trackColor = p.surfaceStrong)
                failed?.let { why ->
                    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            if (kind == Previews.Kind.TASK_FILE) tr("This file did not load ({why}). Is your Taskdesk reachable?", "why" to why) else tr("This page did not load ({why}).", "why" to why),
                            color = p.ink, textAlign = TextAlign.Center,
                        )
                        TextButton(onClick = { failed = null; web.reload() }) { Text(tr("Reload")) }
                    }
                }
            }
        }
    }
}

/**
 * The answer to one request of the page for a task's file: the server's answer through `api` (status, type, headers
 * like its sandbox CSP), a redirect as a page that goes on (a WebView takes no 3xx here), an error as a 502 page.
 */
private fun fileResponse(api: Api?, address: String, headers: Map<String, String>, mainFrame: Boolean): WebResourceResponse {
    fun page(code: Int, reason: String, html: String) =
        WebResourceResponse("text/html", "utf-8", code, reason, mapOf("Cache-Control" to "no-store"), html.byteInputStream()) // i18n-ignore
    val path = Previews.serverPath(address) ?: return page(404, "Not found", "")
    if (api == null) return page(502, "not connected", "")
    return try {
        api.previewFile(path, Previews.forwarded(headers, mainFrame)).use { resp ->
            val body = resp.body?.bytes() ?: ByteArray(0)
            if (resp.code in 300..399) {
                val next = Previews.redirectPage(resp.header("Location").orEmpty(), address)
                return@use if (next != null) page(200, "OK", next) else page(502, "redirect out of the preview", "")
            }
            val type = resp.header("Content-Type") ?: "application/octet-stream"
            val charset = Regex("charset=\"?([^;\"]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)?.trim()
            // OkHttp has already unpacked a compressed body; the length is what the WebView gets.
            val skip = setOf("content-encoding", "content-length", "transfer-encoding", "connection")
            val out = resp.headers.names().filter { it.lowercase() !in skip }.associateWith { resp.headers.values(it).joinToString(", ") }
            WebResourceResponse(type.substringBefore(';').trim(), charset, resp.code, resp.message.ifBlank { "OK" }, out, body.inputStream())
        }
    } catch (e: Exception) {
        page(502, (e.message ?: e.javaClass.simpleName).ifBlank { "no connection" }, "")
    }
}

/** A header on the error pages the preview makes itself (not the shared page's own errors): the page then says it did not load. */
private const val OWN_ERROR = "X-Taskdesk-Preview-Error"

/**
 * The answer to one request of a shared page (`https://<id>.share.taskdesk.invalid/…`): the phone listener's
 * `/s/<id>/…` through `api` (only that share; Previews.sharePath refuses `.`/`..` segments), a redirect within the
 * share as a page that goes on (a WebView takes no 3xx here; `Location: /login` stays on the share's origin), the
 * WebView's cookies of that origin both ways (it does not read Set-Cookie from an intercepted answer itself), an error
 * as a page of our own. `shouldInterceptRequest` gives no request body: only GET and HEAD go out; a form that posts
 * gets a short page that says so.
 */
private fun shareResponse(api: Api?, address: String, method: String, headers: Map<String, String>, mainFrame: Boolean): WebResourceResponse {
    fun page(code: Int, reason: String, html: String) =
        WebResourceResponse("text/html", "utf-8", code, reason, mapOf("Cache-Control" to "no-store", OWN_ERROR to "1"), html.byteInputStream()) // i18n-ignore
    val path = Previews.sharePath(address) ?: return page(404, "Not found", "")
    if (api == null) return page(502, "not connected", "")
    val m = method.uppercase()
    if (m != "GET" && m != "HEAD") return page(405, "Not supported", "<p>" + tr("The preview in the phone app can only load pages, not send forms.") + "</p>")
    val cookies = android.webkit.CookieManager.getInstance()
    val ask = LinkedHashMap(Previews.forwarded(headers, mainFrame))
    headers.entries.firstOrNull { it.key.equals("Accept-Language", ignoreCase = true) }?.let { ask["Accept-Language"] = it.value }
    cookies.getCookie(address)?.takeIf { it.isNotBlank() }?.let { ask["Cookie"] = it }
    return try {
        api.shareFile(path, m, ask).use { resp ->
            resp.headers("Set-Cookie").forEach { cookies.setCookie(address, it) }
            val body = resp.body?.bytes() ?: ByteArray(0)
            if (resp.code in 300..399 && resp.code != 304) {
                val next = Previews.redirectPage(resp.header("Location").orEmpty(), address)
                return@use if (next != null) WebResourceResponse("text/html", "utf-8", 200, "OK", mapOf("Cache-Control" to "no-store"), next.byteInputStream()) // i18n-ignore
                else page(502, "redirect out of the shared page", "")
            }
            val type = resp.header("Content-Type") ?: "application/octet-stream"
            val charset = Regex("charset=\"?([^;\"]+)", RegexOption.IGNORE_CASE).find(type)?.groupValues?.get(1)?.trim()
            val skip = setOf("content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie")
            val out = resp.headers.names().filter { it.lowercase() !in skip }.associateWith { resp.headers.values(it).joinToString(", ") }
            WebResourceResponse(type.substringBefore(';').trim(), charset, resp.code, resp.message.ifBlank { "OK" }, out, body.inputStream())
        }
    } catch (e: Exception) {
        page(502, (e.message ?: e.javaClass.simpleName).ifBlank { "no connection" }, "")
    }
}

@Composable
private fun Note(text: String, url: String) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Glyphs.Preview, null, tint = p.inkFaint, modifier = Modifier.padding(bottom = 12.dp))
        Text(text, color = p.ink, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
        Text(url, color = p.inkFaint, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 8.dp))
    }
}
