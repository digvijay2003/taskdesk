import CryptoKit
import Foundation
import WebKit

/// 1Password on this iPhone (docs/logins.md, "One item per approval"): the official 1Password SDK and
/// server/vaultops.cjs (the same code the Mac runs) in a hidden WKWebView. Bundled in ios/OnePasswordSDK by
/// scripts/onepassword-sdk-ios.sh, pinned and checked against pnpm-lock.yaml.
///
/// - The SDK's requests go through URLSession here (1Password's servers allow a web page only from their own sites),
///   and only to 1Password's own hosts over https.
/// - A token is handed in per call, after Face ID opened it (it is sealed to this phone's key on the server), and it
///   leaves this phone only to 1Password. The page keeps a signed-in client for a few minutes (a sign-in costs about
///   eight requests; family accounts allow 1,000 a day), then forgets it.
@MainActor
final class OnePassword: NSObject, WKURLSchemeHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    static let shared = OnePassword()
    private var web: WKWebView?
    private var loading: Task<Void, Error>?
    private let dir = Bundle.main.url(forResource: "OnePasswordSDK", withExtension: nil)

    enum Failure: LocalizedError {
        case missing, gone, js(String)
        var errorDescription: String? {
            switch self {
            case .missing: return tr("This build has no 1Password SDK. Update Dreamshift (TestFlight).")
            case .gone: return tr("The 1Password reader's web view process was ended by iOS.")
            case .js(let m): return m
            }
        }
    }
    private static let goneMark = "__taskdesk_page_gone__"

    /// Forgets the page: the next call loads it again (also after iOS ended its process).
    private func reset() {
        loading?.cancel()
        loading = nil
        web?.navigationDelegate = nil
        web = nil
    }

    /// One item with its secrets: ["kind": "login"|"card", "meta": [...], "secrets": [...]] (vaultops.cjs read).
    func read(token: String, vault: String, id: String) async throws -> [String: Any] {
        let r = try await call("read", ["token": token, "vault": vault, "id": id])
        guard let o = r as? [String: Any] else { throw Failure.js(tr("1Password: no such login or card.")) }
        return o
    }

    /// One change (vaultops.cjs change). `vaults`: slug → [token, name]; `before`: the item as shown (its title must
    /// still be that). Returns ["ok": Bool, "item": String?, "error": String?].
    func change(vaults: [String: [String: String]], change: [String: Any], secrets: [String: String], before: [String: Any]?) async throws -> [String: Any] {
        var args: [String: Any] = ["vaults": vaults, "change": change, "secrets": secrets]
        if let before { args["before"] = before }
        return (try await call("change", args) as? [String: Any]) ?? ["ok": false, "error": tr("1Password did not answer.")]
    }

    /// The vault's list for the server, no secrets (vaultops.cjs listing): ["index": [...], "cards": [...], "known":
    /// [...], "failed": String]. `known`: what this phone kept from the last time, so only new or changed items are read.
    func listing(token: String, vault: String, known: [String: Any]) async throws -> [String: Any] {
        guard let o = try await call("listing", ["token": token, "vault": vault, "known": known]) as? [String: Any] else { throw Failure.js(tr("1Password sent no list.")) }
        return o
    }

    /// The vaults a token reads (a setup on this iPhone picks one): [["id": …, "title": …]].
    func vaults(token: String) async throws -> [[String: Any]] {
        (try await call("vaults", ["token": token]) as? [[String: Any]]) ?? []
    }

    private func call(_ fn: String, _ args: [String: Any]) async throws -> Any? {
        do {
            return try await callOnce(fn, args)
        } catch Failure.gone {
            // iOS ended the hidden page's process (it does that to a background app's web views): the page is empty
            // now, so load it again once and repeat the call.
            reset()
            return try await callOnce(fn, args)
        }
    }

    private func callOnce(_ fn: String, _ args: [String: Any]) async throws -> Any? {
        try await start()
        guard let web else { throw Failure.missing }
        // The result comes back as JSON text: WebKit refuses some values (an SDK Date, undefined in an object, a Map)
        // with "JavaScript execution returned a result of an unsupported type". No `window.td` means the page is not
        // the one this app loaded any more (its process was ended and WebKit started an empty one).
        let raw: Any?
        do {
            raw = try await web.callAsyncJavaScript("if (!window.td) return '\(Self.goneMark)'; return JSON.stringify((await window.td.\(fn)(args)) ?? null)", arguments: ["args": args], contentWorld: .page)
        } catch {
            let ns = error as NSError
            if ns.domain == WKError.errorDomain, ns.code == WKError.webContentProcessTerminated.rawValue || ns.code == WKError.webViewInvalidated.rawValue { throw Failure.gone }
            // WebKit's own text is only "A JavaScript exception occurred": add what the page said.
            if let m = ns.userInfo["WKJavaScriptExceptionMessage"] as? String { throw Failure.js("A JavaScript exception occurred: \(m)") }
            throw error
        }
        if raw as? String == Self.goneMark { throw Failure.gone }
        guard let text = raw as? String, let data = text.data(using: .utf8) else { return nil }
        let r = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        if r is NSNull { return nil }
        if let o = r as? [String: Any], let e = o["__error"] as? String { throw Failure.js(e) }
        return r
    }

    /// Loads the page once: the SDK's modules (from the bundle), its WebAssembly core, vaultops.cjs.
    private func start() async throws {
        if let loading { return try await loading.value }
        let t = Task { @MainActor in
            guard let dir else { throw Failure.missing }
            var files: [String: String] = [:]
            for sub in ["sdk", "core"] {
                for f in (try? FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent(sub).path)) ?? [] where f.hasSuffix(".js") {
                    files["\(sub)/\(f)"] = try String(contentsOf: dir.appendingPathComponent("\(sub)/\(f)"), encoding: .utf8)
                }
            }
            files["vaultops.cjs"] = try String(contentsOf: dir.appendingPathComponent("vaultops.cjs"), encoding: .utf8)
            guard files["core/core.js"] != nil, files["sdk/sdk.js"] != nil else { throw Failure.missing }
            let cfg = WKWebViewConfiguration()
            cfg.websiteDataStore = .nonPersistent()
            cfg.setURLSchemeHandler(self, forURLScheme: "tdop")
            cfg.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "net")
            let w = WKWebView(frame: .zero, configuration: cfg)
            w.navigationDelegate = self
            self.web = w
            w.loadHTMLString("<html><body></body></html>", baseURL: URL(string: "tdop://app/")!)
            // Wait for the empty page, then run the loader with the files.
            for _ in 0..<50 where w.isLoading { try await Task.sleep(nanoseconds: 100_000_000) }
            _ = try await w.callAsyncJavaScript(Self.loader, arguments: ["files": files], contentWorld: .page)
        }
        loading = t
        do { try await t.value } catch { loading = nil; web = nil; throw error }
    }

    // The WebAssembly core, served to the page from the bundle.
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let dir, url.path == "/core/core_bg.wasm",
              let data = try? Data(contentsOf: dir.appendingPathComponent("core/core_bg.wasm")) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/wasm"])!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    /// iOS ends a hidden web view's process when the app is in the background (memory): the page with the SDK is gone,
    /// and every later call would fail with "A JavaScript exception occurred". Load it again on the next call.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === web { reset() }
    }

    /// The SDK's fetch: only https to 1Password's own hosts.
    static func allowed(_ url: URL) -> Bool {
        guard url.scheme == "https", let h = url.host?.lowercased() else { return false }
        return ["1password.com", "1password.eu", "1password.ca"].contains { h == $0 || h.hasSuffix(".\($0)") }
    }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard m.name == "net", let s = m.body as? String, let o = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any],
              let u = URL(string: o["url"] as? String ?? ""), Self.allowed(u) else { return replyHandler(nil, "Only 1Password's own servers.") }
        var r = URLRequest(url: u)
        r.httpMethod = o["method"] as? String ?? "GET"
        r.cachePolicy = .reloadIgnoringLocalCacheData
        for h in (o["headers"] as? [[String]]) ?? [] where h.count == 2 { r.setValue(h[1], forHTTPHeaderField: h[0]) }
        if let b = o["body"] as? String { r.httpBody = Data(base64Encoded: b) }
        URLSession.shared.dataTask(with: r) { d, resp, err in
            let hr = resp as? HTTPURLResponse
            // The body comes decoded: its encoding and length headers would not fit it any more.
            let headers = (hr?.allHeaderFields ?? [:]).compactMap { (k, v) -> [String]? in
                let k = "\(k)".lowercased()
                return k == "content-encoding" || k == "content-length" ? nil : [k, "\(v)"]
            }
            let out: [String: Any] = ["status": hr?.statusCode ?? 0, "headers": headers, "body": (d ?? Data()).base64EncodedString()]
            let text = (try? JSONSerialization.data(withJSONObject: out)).flatMap { String(data: $0, encoding: .utf8) }
            Task { @MainActor in replyHandler(text, err?.localizedDescription) }
        }.resume()
    }

    /// The page: a small CommonJS loader for the SDK (which targets Node), the fetch bridge, and `window.td`.
    static let loader = #"""
    const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
    const own = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const r = input instanceof Request ? input : new Request(input, init);
      const body = ['GET', 'HEAD'].includes(r.method) ? null : b64(new Uint8Array(await r.arrayBuffer()));
      const res = JSON.parse(await window.webkit.messageHandlers.net.postMessage(JSON.stringify({ url: r.url, method: r.method, headers: [...r.headers.entries()], body })));
      const out = new Response(unb64(res.body), { status: res.status, headers: res.headers });
      Object.defineProperty(out, 'url', { value: r.url });
      return out;
    };
    const wasm = new Uint8Array(await (await own('tdop://app/core/core_bg.wasm')).arrayBuffer());
    window.__wasmModule = await WebAssembly.compile(wasm);
    // The SDK's core is built for Node: synchronous instantiation becomes asynchronous here.
    files['core/core.js'] = files['core/core.js'].replace(/const wasmModule = new WebAssembly\.Module\(bytes\);\nconst wasmInstance = new WebAssembly\.Instance\(wasmModule, imports\);\nwasm = wasmInstance\.exports;\nmodule\.exports\.__wasm = wasm;\n\nwasm\.__wbindgen_start\(\);/, 'module.exports.__ready = WebAssembly.instantiate(window.__wasmModule, imports).then((i) => { wasm = i.exports; module.exports.__wasm = wasm; wasm.__wbindgen_start(); });');
    window.process = { env: {}, execPath: '', platform: 'darwin' };
    const stub = { util: { TextDecoder, TextEncoder }, fs: { readFileSync: () => wasm, existsSync: () => false }, path: { join: (...a) => a.join('/'), dirname: () => '' }, os: { platform: () => 'darwin', arch: () => 'arm64', release: () => '0', type: () => 'Darwin', homedir: () => '/', hostname: () => 'iphone' } };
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
    const clientFor = async (token, name) => {
      const k = await digest(`${name || ''}\n${token}`);
      const had = clients.get(k);
      if (had && Date.now() - had.at < 5 * 60000) return had.c;
      const c = (async () => { const client = await sdk.createClient({ auth: token, integrationName: 'Dreamshift iPhone', integrationVersion: '1' }); const v = await ops.vaultOf(client, name); return { client, vaultId: v.id, title: v.title }; })();
      clients.set(k, { at: Date.now(), c });
      c.catch(() => clients.delete(k));
      return c;
    };
    setInterval(() => { for (const [k, v] of clients) if (Date.now() - v.at > 5 * 60000) clients.delete(k); }, 60000);
    const safe = (fn) => async (a) => { try { return await fn(a); } catch (e) { return { __error: String((e && e.message) || e).slice(0, 300) }; } };
    window.td = {
      read: safe(async ({ token, vault, id }) => { const { client, vaultId } = await clientFor(token, vault); return await ops.read(client, vaultId, id); }),
      listing: safe(async ({ token, vault, known }) => { const { client, vaultId, title } = await clientFor(token, vault); return { ...(await ops.listing(client, vaultId, known || {})), title }; }),
      vaults: safe(async ({ token }) => { const client = await sdk.createClient({ auth: token, integrationName: 'Dreamshift iPhone', integrationVersion: '1' }); return await ops.vaults(client); }),
      change: safe(async ({ vaults, change, secrets, before }) => {
        const vs = {};
        for (const [slug, v] of Object.entries(vaults)) vs[slug] = await clientFor(v.token, v.name);
        if (before && change.item) {
          const now = await ops.read(vs[change.vault].client, vs[change.vault].vaultId, change.item);
          if (!now || now.meta.title !== before.title) return { ok: false, error: `The item is "${now ? now.meta.title : '?'}" in 1Password now, not "${before.title}": nothing was changed.` };
        }
        return await ops.change(sdk, vs, change, secrets);
      }),
    };
    return true;
    """#
}
