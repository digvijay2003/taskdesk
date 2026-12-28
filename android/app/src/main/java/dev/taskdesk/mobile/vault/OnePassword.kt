package dev.taskdesk.mobile.vault

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.encode
import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayInputStream
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * 1Password on this phone (ios/Dreamshift/OnePassword.swift, docs/logins.md "One item per approval"): the official
 * 1Password SDK and server/vaultops.cjs (the code the Mac runs too) in a hidden WebView. The files are bundled under
 * assets/OnePasswordSDK by scripts/onepassword-sdk-ios.sh (pinned, checked against pnpm-lock.yaml).
 *
 * - The page loads only from the app's own assets (an address that never reaches the network); every other request
 *   of the WebView is refused, and it never navigates.
 * - The SDK's fetch goes through [Bridge.fetch]: OkHttp here, https to 1Password's own hosts only.
 * - A token is handed in per call, after the approval opened it, and leaves the phone only to 1Password. The page
 *   keeps a signed-in client for five minutes (a sign-in costs about eight requests), then forgets it.
 */
object OnePassword {
    private const val HOST = "tdop.taskdesk.invalid"
    private const val BASE = "https://$HOST/"
    private const val DIR = "OnePasswordSDK"
    private val main = Handler(Looper.getMainLooper())
    private var web: WebView? = null
    private var loading: CompletableDeferred<Unit>? = null
    private val calls = ConcurrentHashMap<String, CompletableDeferred<String>>()

    /** The bundled SDK is in this build (CI fetches it; a local build without the script has none). */
    fun bundled(ctx: Context): Boolean = runCatching { ctx.assets.list("$DIR/core")?.contains("core_bg.wasm") == true }.getOrDefault(false)

    /** Only https to 1Password's own hosts. */
    fun allowed(url: String): Boolean {
        val u = url.toHttpUrlOrNull() ?: return false
        if (u.scheme != "https") return false
        val h = u.host.lowercase()
        return listOf("1password.com", "1password.eu", "1password.ca").any { h == it || h.endsWith(".$it") }
    }

    /** One item with its secrets: {kind, meta, secrets} (vaultops.cjs read). */
    suspend fun read(ctx: Context, token: String, vault: String, id: String): JsonObject =
        call(ctx, "read", mapOf("token" to token, "vault" to vault, "id" to id)) as? JsonObject ?: throw IllegalStateException("1Password: no such login or card.")

    /** One change (vaultops.cjs change): {ok, item?, error?}. */
    suspend fun change(ctx: Context, vaults: Map<String, Map<String, String>>, change: JsonObject, secrets: Map<String, String>, before: Map<String, String>?): JsonObject =
        call(ctx, "change", buildMap { put("vaults", vaults); put("change", change); put("secrets", secrets); if (before != null) put("before", before) }) as? JsonObject
            ?: JsonObject(mapOf("ok" to JsonPrimitive(false), "error" to JsonPrimitive(tr("1Password did not answer."))))

    /** The vault's list for the server, no secrets: {index, cards, known, failed}. */
    suspend fun listing(ctx: Context, token: String, vault: String, known: JsonObject): JsonObject =
        call(ctx, "listing", mapOf("token" to token, "vault" to vault, "known" to known)) as? JsonObject ?: throw IllegalStateException(tr("1Password sent no list."))

    /** The vaults a token reads: [{id, title}]. */
    suspend fun vaults(ctx: Context, token: String): List<JsonObject> =
        (call(ctx, "vaults", mapOf("token" to token)) as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()

    private suspend fun call(ctx: Context, fn: String, args: Map<String, Any?>): JsonElement? {
        return try {
            callOnce(ctx, fn, args)
        } catch (e: Gone) {
            // The WebView's renderer was ended (Android does that under memory pressure): load it again once.
            withContext(Dispatchers.Main) { reset() }
            callOnce(ctx, fn, args)
        }
    }

    private class Gone : Exception(tr("The 1Password reader was ended by Android."))

    private suspend fun callOnce(ctx: Context, fn: String, args: Map<String, Any?>): JsonElement? {
        val id = UUID.randomUUID().toString()
        val d = CompletableDeferred<String>()
        calls[id] = d
        try {
            withContext(Dispatchers.Main) {
                start(ctx.applicationContext)
                val w = web ?: throw Gone()
                w.evaluateJavascript("window.__tdCall(${q(id)}, ${q(fn)}, ${encode(args)})", null)
            }
            val text = withTimeout(120_000) { d.await() }
            if (text == GONE) throw Gone()
            val r = json.parseToJsonElement(text)
            if (r is JsonNull) return null
            (r as? JsonObject)?.get("__error")?.let { throw IllegalStateException(it.jsonPrimitive.content) }
            return r
        } finally {
            calls.remove(id)
        }
    }

    private const val GONE = "\"__dreamshift_page_gone__\""

    private fun reset() {
        loading?.cancel()
        loading = null
        web?.destroy()
        web = null
        calls.values.forEach { it.complete(GONE) }
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private suspend fun start(ctx: Context) {
        loading?.let { return it.await() }
        if (!bundled(ctx)) throw IllegalStateException(tr("This build has no 1Password SDK. Update Dreamshift."))
        val d = CompletableDeferred<Unit>()
        loading = d
        val w = WebView(ctx)
        web = w
        w.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            setGeolocationEnabled(false)
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
        }
        val names = buildList {
            for (sub in listOf("sdk", "core")) for (f in ctx.assets.list("$DIR/$sub").orEmpty()) if (f.endsWith(".js")) add("$sub/$f")
            add("vaultops.cjs")
        }
        w.addJavascriptInterface(Bridge(), "TdBridge")
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val u = request.url
                if (u.scheme != "https" || u.host != HOST || request.method != "GET") return refused()
                val path = u.path.orEmpty().trimStart('/')
                // No connection of its own (fetch, WebSocket, beacon): the SDK's requests go only through the bridge.
                if (path.isEmpty()) return WebResourceResponse("text/html", "utf-8", 200, "OK", mapOf("Content-Security-Policy" to "default-src 'none'; script-src $BASE 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src $BASE"), ByteArrayInputStream("<!doctype html><html><body></body></html>".toByteArray())) // i18n-ignore: an empty page
                if (path.contains("..") || (path !in names && path != "core/core_bg.wasm")) return refused()
                return runCatching {
                    WebResourceResponse(if (path.endsWith(".wasm")) "application/wasm" else "text/javascript", "utf-8", ctx.assets.open("$DIR/$path"))
                        .apply { responseHeaders = mapOf("Access-Control-Allow-Origin" to BASE.trimEnd('/')) }
                }.getOrElse { refused() }
            }
            override fun onPageFinished(view: WebView, url: String) {
                if (view !== web || d.isCompleted) return
                view.evaluateJavascript(loader(names), null)
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (view === web) { reset() }
                return true
            }
        }
        pendingLoad = d
        w.loadUrl(BASE)
        try { withTimeout(60_000) { d.await() } } catch (e: Throwable) { reset(); throw e }
    }

    private var pendingLoad: CompletableDeferred<Unit>? = null

    private fun refused() = WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0))) // i18n-ignore: HTTP

    private fun q(s: String?): String = if (s == null) "null" else JsonPrimitive(s).toString()

    /** The page's way out: the SDK's requests, the results of calls, the end of loading. */
    private class Bridge {
        @JavascriptInterface
        fun fetch(id: String, request: String) {
            Thread {
                val (text, err) = runCatching { send(request) }.fold({ it to null }, { null to (it.message ?: tr("Network error")) })
                main.post { web?.evaluateJavascript("window.__tdNet(${q(id)}, ${q(text)}, ${q(err)})", null) }
            }.start()
        }

        @JavascriptInterface
        fun done(id: String, result: String) { calls[id]?.complete(result) }

        @JavascriptInterface
        fun loaded(result: String) {
            main.post {
                val d = pendingLoad ?: return@post
                pendingLoad = null
                if (result == "ok") d.complete(Unit) else d.completeExceptionally(IllegalStateException("The 1Password SDK did not load: ${result.removePrefix("error:").take(200)}"))
            }
        }

        private fun send(request: String): String {
            val o = json.parseToJsonElement(request).jsonObject
            val url = o["url"]?.jsonPrimitive?.content.orEmpty()
            if (!allowed(url)) throw IllegalStateException("Only 1Password's own servers.")
            val method = o["method"]?.jsonPrimitive?.content ?: "GET"
            val body = (o["body"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.let { Base64.getDecoder().decode(it) }
            val b = Request.Builder().url(url).method(method, if (method == "GET" || method == "HEAD") null else (body ?: ByteArray(0)).toRequestBody())
            o["headers"]?.jsonArray?.forEach { h -> val p = h.jsonArray; if (p.size == 2) b.header(p[0].jsonPrimitive.content, p[1].jsonPrimitive.content) }
            Api.http.newBuilder().cache(null).build().newCall(b.build()).execute().use { r ->
                // The body comes decoded: its encoding and length headers would not fit it any more.
                val headers = r.headers.names().filter { it.lowercase() != "content-encoding" && it.lowercase() != "content-length" }
                    .flatMap { n -> r.headers.values(n).map { JsonArray(listOf(JsonPrimitive(n.lowercase()), JsonPrimitive(it))) } }
                val bytes = r.body?.bytes() ?: ByteArray(0)
                return JsonObject(mapOf("status" to JsonPrimitive(r.code), "headers" to JsonArray(headers), "body" to JsonPrimitive(Base64.getEncoder().encodeToString(bytes)))).toString()
            }
        }
    }

    /** The page's script: a small CommonJS loader for the SDK (built for Node), the fetch bridge and `window.td`.
     *  The same as the iPhone's loader, with TdBridge in place of WebKit's message handler. */
    private fun loader(names: List<String>) = """
(async () => {
  try {
    const own = window.fetch.bind(window);
    const files = {};
    for (const n of ${encode(names)}) files[n] = await (await own('$BASE' + n)).text();
    const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
    const netWait = new Map(); let netN = 0;
    window.__tdNet = (id, text, err) => { const w = netWait.get(id); netWait.delete(id); if (!w) return; if (err) w.reject(new Error(err)); else w.resolve(text); };
    const post = (s) => new Promise((resolve, reject) => { const id = 'n' + (++netN); netWait.set(id, { resolve, reject }); TdBridge.fetch(id, s); });
    window.fetch = async (input, init) => {
      const r = input instanceof Request ? input : new Request(input, init);
      const body = ['GET', 'HEAD'].includes(r.method) ? null : b64(new Uint8Array(await r.arrayBuffer()));
      const res = JSON.parse(await post(JSON.stringify({ url: r.url, method: r.method, headers: [...r.headers.entries()], body })));
      const out = new Response(unb64(res.body), { status: res.status, headers: res.headers });
      Object.defineProperty(out, 'url', { value: r.url });
      return out;
    };
    const wasm = new Uint8Array(await (await own('${BASE}core/core_bg.wasm')).arrayBuffer());
    window.__wasmModule = await WebAssembly.compile(wasm);
    files['core/core.js'] = files['core/core.js'].replace(/const wasmModule = new WebAssembly\.Module\(bytes\);\nconst wasmInstance = new WebAssembly\.Instance\(wasmModule, imports\);\nwasm = wasmInstance\.exports;\nmodule\.exports\.__wasm = wasm;\n\nwasm\.__wbindgen_start\(\);/, 'module.exports.__ready = WebAssembly.instantiate(window.__wasmModule, imports).then((i) => { wasm = i.exports; module.exports.__wasm = wasm; wasm.__wbindgen_start(); });');
    window.process = { env: {}, execPath: '', platform: 'linux' };
    const stub = { util: { TextDecoder, TextEncoder }, fs: { readFileSync: () => wasm, existsSync: () => false }, path: { join: (...a) => a.join('/'), dirname: () => '' }, os: { platform: () => 'linux', arch: () => 'arm64', release: () => '0', type: () => 'Linux', homedir: () => '/', hostname: () => 'android' } };
    const cache = {};
    const load = (key) => {
      if (cache[key]) return cache[key].exports;
      const m = { exports: {} }; cache[key] = m;
      const req = (n) => { const s = stub[n.replace(/^node:/, '')]; if (s) return s; if (n === '@1password/sdk-core') return load('core/core.js'); const f = 'sdk/' + n.replace(/^\.\//, '').replace(/(\.js)?$/, '.js'); if (!files[f]) throw new Error('missing module ' + n); return load(f); };
      new Function('require', 'module', 'exports', '__dirname', files[key])(req, m, m.exports, '');
      return m.exports;
    };
    await load('core/core.js').__ready;
    const sdk = load('sdk/sdk.js');
    const ops = load('vaultops.cjs');
    const clients = new Map();
    const digest = async (s) => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
    const make = (token) => sdk.createClient({ auth: token, integrationName: 'Dreamshift Android', integrationVersion: '1' });
    const clientFor = async (token, name) => {
      const k = await digest((name || '') + '\n' + token);
      const had = clients.get(k);
      if (had && Date.now() - had.at < 5 * 60000) return had.c;
      const c = (async () => { const client = await make(token); const v = await ops.vaultOf(client, name); return { client, vaultId: v.id, title: v.title }; })();
      clients.set(k, { at: Date.now(), c });
      c.catch(() => clients.delete(k));
      return c;
    };
    setInterval(() => { for (const [k, v] of clients) if (Date.now() - v.at > 5 * 60000) clients.delete(k); }, 60000);
    window.td = {
      read: async ({ token, vault, id }) => { const { client, vaultId } = await clientFor(token, vault); return await ops.read(client, vaultId, id); },
      listing: async ({ token, vault, known }) => { const { client, vaultId, title } = await clientFor(token, vault); return { ...(await ops.listing(client, vaultId, known || {})), title }; },
      vaults: async ({ token }) => await ops.vaults(await make(token)),
      change: async ({ vaults, change, secrets, before }) => {
        const vs = {};
        for (const [slug, v] of Object.entries(vaults)) vs[slug] = await clientFor(v.token, v.name);
        if (before && change.item) {
          const now = await ops.read(vs[change.vault].client, vs[change.vault].vaultId, change.item);
          if (!now || now.meta.title !== before.title) return { ok: false, error: 'The item is "' + (now ? now.meta.title : '?') + '" in 1Password now, not "' + before.title + '": nothing was changed.' };
        }
        return await ops.change(sdk, vs, change, secrets);
      },
    };
    window.__tdCall = async (id, fn, args) => {
      let out;
      try { out = JSON.stringify((await window.td[fn](args)) ?? null); } catch (e) { out = JSON.stringify({ __error: String((e && e.message) || e).slice(0, 300) }); }
      TdBridge.done(id, out);
    };
    TdBridge.loaded('ok');
  } catch (e) {
    TdBridge.loaded('error:' + String((e && e.message) || e));
  }
})();
""".trimIndent()
}
