import SwiftUI
import UIKit
import WebKit
import Combine

// The preview on the phone: the pages an agent opened "in the preview next to the chat" (`ui` open_artifact). The
// server keeps them on the task (`previews`, newest first; server/store.ts addPreview); the desktop app shows them in
// its pane (web/Artifact.tsx, web/PreviewList.tsx). Here a toolbar button in the chat opens them: on two pages (the
// open iPhone Duo, an iPad) in the right page next to the chat (`PreviewPane`, like the desktop app's pane), else full
// screen (`PreviewsSheet`): the list of the pages and the task's dev servers (`PreviewsList`), a single page at once.
// A page the agent opens while the chat is open shows beside it at once on two pages, else as a banner over the chat
// (TaskDetailView).
//
// Where a page can load from the phone (`PreviewLink.resolve`, tested in PreviewLinkTests):
// - `/local-browser/<token>/…` (legacy `/preview/…`): a task's files. The web view loads them from the app's own
//   loopback listener, `http://127.0.0.1:<port>/local-browser/…` (mesh/meshclient/preview.go, `MeshNet.previewFiles`),
//   with its own network stack: cache, `Range` for video, relative links and assets. The listener adds the bearer token
//   and the node's secret that a web view cannot send; the page's own token in the path is the key.
// - an https page (claude.ai, a public site): straight in the web view.
// - localhost / 127.0.0.1: runs on the person's computer, out of the phone's reach: a note.
// - a share link (`taskdesk://netshare/<id>`, `/s/<id>/…`; NetLinks.swift, the web's netlinks.ts): every share has a
//   loopback listener of its own (`MeshNet.previewShare`), so its page has an origin of its own and its root-relative
//   links and redirects work. The first address is `http://127.0.0.1:<port>/__td/open/<token>?to=<page>`, which sets
//   the listener's cookie. On the Dreamshift network a page of the server on another port is shared first (`POST
//   /api/mesh/shares`), and any other page of the server gets a note: the phone reaches only the server's Dreamshift.
//   `NetOpen` opens these from anywhere (a deep link, a card's or a message's link).
// The pure part (addresses, mapping back to the app's links, what a listener's error says) is PreviewListeners.swift.
// The address bar, Copy link and the capture name the app's own link, never a loopback address.

extension EnvironmentValues {
    /// Set where the screen shows two pages (the open iPhone Duo, an iPad; TaskListView): the open task's previews
    /// show on the right page next to the chat instead of full screen. The value is the page to open (its url; nil:
    /// the only page, or the list of several).
    @Entry var previewBeside: ((String?) -> Void)? = nil
}

struct TaskPreview: Codable, Equatable, Hashable {
    var url: String
    var label: String
    var at: Double
    /// A file preview's file or folder on the server (server/tools.ts `sourcePath`); older servers leave it out.
    var path: String?
    /// The person opened it (a path tapped or clicked in the chat, server/openpath.ts), not the agent: it never counts
    /// as the agent's new page (`PreviewSeen.unseen`, web `pageToOpen`).
    var byPerson: Bool = false

    init(url: String, label: String, at: Double, path: String? = nil, byPerson: Bool = false) { self.url = url; self.label = label; self.at = at; self.path = path; self.byPerson = byPerson }
    private enum CodingKeys: String, CodingKey { case url, label, at, path, byPerson }
    /// Lenient: a row without a label or time still reads (a bad row must never fail the whole task list).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        url = try c.decode(String.self, forKey: .url)
        label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? ""
        at = (try? c.decodeIfPresent(Double.self, forKey: .at)) ?? 0
        path = try? c.decodeIfPresent(String.self, forKey: .path)
        byPerson = (try? c.decodeIfPresent(Bool.self, forKey: .byPerson)) ?? false
    }
}

/// Which of a task's pages the person has not opened yet on this phone (#1413): the agent's newest page, until it is
/// opened (from the chat's "Open preview" row, the Preview button, a link or beside the chat). Kept on this device per
/// task as the time of the newest page opened; pages from before this app version count as seen (`since`), so old
/// tasks do not all light up at once. Pure parts tested in PreviewSeenTests.
enum PreviewSeen {
    /// The newest page when it is newer than the one opened last (and than `since`), else nil.
    static func unseen(_ previews: [TaskPreview], seen: Double?, since: Double) -> TaskPreview? {
        guard let p = newest(previews), p.at > max(seen ?? 0, since) else { return nil }
        return p
    }

    /// The agent's newest page: a page the person opened themselves (`byPerson`) is no news.
    static func newest(_ previews: [TaskPreview]) -> TaskPreview? { previews.first { !$0.byPerson } }

    private static let sinceKey = "previewSeenSince"
    private static func key(_ task: String) -> String { "previewSeen." + task }

    /// When this phone first tracked previews (set once).
    static var since: Double {
        let d = UserDefaults.standard
        // `double`: also a launch argument (`-previewSeenSince 0`, the screenshots: every demo page is new).
        if d.object(forKey: sinceKey) != nil { return d.double(forKey: sinceKey) }
        let now = Date().timeIntervalSince1970 * 1000
        d.set(now, forKey: sinceKey)
        return now
    }

    static func seen(_ task: String) -> Double? {
        let d = UserDefaults.standard
        return d.object(forKey: key(task)) == nil ? nil : d.double(forKey: key(task))
    }

    /// A page of the task was opened: its time counts as seen (never back to an older one).
    static func mark(_ task: String, at: Double) {
        guard at > (seen(task) ?? 0) else { return }
        UserDefaults.standard.set(at, forKey: key(task))
    }
}

/// A link tapped in the chat or on a card (#1413). A path on the server (`/home/…/index.html`, `file://…`, `~/…`) does
/// not open on the phone: when it is one of the task's previews (same path, the folder's index.html, else the same
/// file name) that preview opens, else a short note says so. Anything else goes the usual way. Tested in PreviewSeenTests.
enum PreviewTap: Equatable {
    case open(TaskPreview)
    case serverFile
    case other

    static let note = "This file is on the server; ask the agent to open it in the local browser."

    static func of(_ raw: String, previews: [TaskPreview]) -> PreviewTap {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // The old /preview/ addresses, which older versions saved in chats, open too (saved data: read with no end date).
        // A link to one of the task's own pages (`/local-browser/<token>/…` or legacy `/preview/<token>/…`).
        if s.hasPrefix("/local-browser/") || s.hasPrefix("/preview/") { return previews.first { $0.url == s }.map { .open($0) } ?? .other }
        guard let path = serverPath(s) else { return .other }
        return match(path, previews).map { .open($0) } ?? .serverFile
    }

    /// The path a link names on the server, or nil for anything else (a web page, mailto:, a relative link).
    static func serverPath(_ s: String) -> String? {
        var p: String
        if s.lowercased().hasPrefix("file://") {
            p = String(s.dropFirst("file://".count))
            if p.lowercased().hasPrefix("localhost/") { p = String(p.dropFirst("localhost".count)) }
        } else if s.hasPrefix("~/") || (s.hasPrefix("/") && !s.hasPrefix("//")) {
            p = s
        } else { return nil }
        p = p.removingPercentEncoding ?? p
        return p.count > 1 ? p : nil
    }

    /// The task's page for a server path: the same file, a folder's index.html, else the same file name (newest first).
    static func match(_ path: String, _ previews: [TaskPreview]) -> TaskPreview? {
        func trim(_ s: String) -> String { s.count > 1 && s.hasSuffix("/") ? String(s.dropLast()) : s }
        let want = trim(path)
        // `~/x` from the agent: the same file as `/home/<user>/x` on the server.
        func same(_ a: String, _ b: String) -> Bool { a == b || (b.hasPrefix("~/") && a.hasSuffix(String(b.dropFirst(1)))) }
        if let p = previews.first(where: { $0.path.map { same(trim($0), want) } ?? false }) { return p }
        if let p = previews.first(where: { $0.path.map { same(trim($0) + "/index.html", want) } ?? false }) { return p }
        let name = base(want)
        guard !name.isEmpty else { return nil }
        return previews.first { p in
            if let f = p.path, base(trim(f)) == name { return true }
            if (p.url.hasPrefix("/local-browser/") || p.url.hasPrefix("/preview/")), base(trim(p.url)).removingPercentEncoding == name { return true }
            return p.label.trimmingCharacters(in: .whitespaces) == name
        }
    }

    private static func base(_ s: String) -> String { s.split(separator: "/").last.map(String.init) ?? "" }
}

/// A file path in the chat's inline code (web/chatpath.ts `chatPathOf`; the same cases in web/chatpath.cases.json,
/// ChatPathTests): a tap opens it in the local browser (POST /api/tasks/<id>/open-path, server/openpath.ts). Markdown
/// gives such code a link of `scheme`; TaskDetailView `openLink` asks the server.
enum ChatPath {
    struct Hit: Equatable { var path: String; var line: Int? }
    static let scheme = "dreamshift-path"

    private static func re(_ p: String) -> NSRegularExpression { try! NSRegularExpression(pattern: p) }
    private static func has(_ r: NSRegularExpression, _ s: String) -> Bool { r.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }
    private static let group = re(#"^\([A-Za-z0-9_.-]+\)[A-Za-z0-9_.-]*$"#)
    private static let shellChar = re(#"[<>|"'`*?{}()$;,\\]"#)
    private static let dollarName = re(#"\$(?=[A-Za-z_])"#)
    private static let url = re(#"^[A-Za-z][A-Za-z0-9+.-]*://"#)
    private static let lineTail = re(#"^(.*?)(?::(\d+)(?:-\d+)?)?(?::\d+)?$"#)
    private static let named = re(#"^[^.].*\.[A-Za-z0-9]{1,10}$"#)
    private static let dotName = re(#"^\.[A-Za-z0-9][A-Za-z0-9_.-]*$"#)
    private static let known = re(#"^(Makefile|Dockerfile|LICENSE|README|Procfile|Gemfile)$"#)
    private static let version = re(#"^v?\d+(\.\d+)+$"#)
    private static let single = re(#"^[^.]{2,}.*\.[A-Za-z][A-Za-z0-9]{0,4}$"#)
    private static let domain = re(#"\.(com|org|net|edu|gov|de|io|dev|ai|co|me|eu|id|us|uk|fr|ch|at|nl)$"#)

    /// A path part that is a shell word or a call, not a name (route folders like "(marketing)" stay).
    static func unfit(_ part: String) -> Bool {
        let name = has(group, part) ? part.replacingOccurrences(of: "(", with: "").replacingOccurrences(of: ")", with: "") : part
        let plain = dollarName.stringByReplacingMatches(in: name, range: NSRange(name.startIndex..., in: name), withTemplate: "")
        return has(shellChar, plain)
    }

    static func of(_ text: String) -> Hit? {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty || s.utf16.count > 500 || s.contains(where: { $0.isWhitespace }) { return nil }
        if s.lowercased().hasPrefix("file://") {
            s = String(s.dropFirst("file://".count))
            if s.lowercased().hasPrefix("localhost/") { s = String(s.dropFirst("localhost".count)) }
            guard let d = s.removingPercentEncoding else { return nil }
            s = d
        } else if has(url, s) { return nil }
        let ns = s as NSString
        guard let m = lineTail.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) else { return nil }
        var p = ns.substring(with: m.range(at: 1))
        let line: Int? = m.range(at: 2).location == NSNotFound ? nil : Int(ns.substring(with: m.range(at: 2)))
        if p.hasPrefix("./") { p = String(p.dropFirst(2)) }
        if p.isEmpty || p.contains(":") || p.hasPrefix("//") || p.hasPrefix("$") || (p.hasPrefix("~") && !p.hasPrefix("~/")) { return nil }
        let home = p.hasPrefix("~/")
        let abs = p.hasPrefix("/")
        let body = home ? String(p.dropFirst(2)) : abs ? String(p.dropFirst(1)) : p
        let folder = body.hasSuffix("/")
        let parts = (folder ? String(body.dropLast()) : body).split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        if parts.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." }) || parts.contains(where: unfit) { return nil }
        // A folder: only with its full path ("~/site/", "/tmp/out/").
        if folder { return (abs || home) && line == nil ? Hit(path: p, line: nil) : nil }
        let last = parts[parts.count - 1]
        guard has(named, last) || has(dotName, last) || has(known, last) else { return nil }
        if parts.count == 1 && !abs && !home {
            if has(version, last) { return nil }
            if line == nil && (!has(single, last) || has(domain, last.lowercased())) { return nil }
        }
        return Hit(path: p, line: line)
    }

    /// The link Markdown puts on such inline code (`dreamshift-path:open?p=<path>`), and the path back from it.
    static func link(_ path: String) -> URL? {
        var c = URLComponents()
        c.scheme = scheme
        c.path = "open"
        c.queryItems = [URLQueryItem(name: "p", value: path)]
        return c.url
    }

    static func path(of url: URL) -> String? {
        guard url.scheme == scheme else { return nil }
        return URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "p" }?.value
    }
}

enum PreviewLink: Equatable {
    /// A page on the web: loads in the web view as it is.
    case web(URL)
    /// A task's file (`/local-browser/…`, with query and fragment): loads from the files listener.
    case files(String)
    /// A share's page: loads from the share's own listener.
    case share(id: String, page: String)
    /// Cannot load on the phone: why, in words.
    case note(String)
    /// Dreamshift network: a page of the server on this port; it is shared first (`API.shareMeshPort`), then the share
    /// opens at `path`.
    case port(Int, String)

    /// What the web view loads for this link (nil: a note, or a page of the server that is shared first).
    var target: PreviewTarget? {
        switch self {
        case let .web(u): return .web(u)
        case let .files(p): return .files(p)
        case let .share(id, page): return .share(id: id, page: page)
        case .note, .port: return nil
        }
    }

    static let onComputer = "This page runs on your computer, which the phone cannot reach. Open it there."
    static let unknown = "This page cannot open here. Open it on your computer."
    static let serverPage = "This page runs on the server. Open it in the desktop app, or in a browser on the server's network."

    /// Where `raw` loads from the phone. `paired`: the app has a server (its files and shares come through the
    /// loopback listeners of its node). `net`: the pairing (NetLinks: the Dreamshift network, the server's names).
    static func resolve(_ raw: String, paired: Bool, net: NetCtx = .none) -> PreviewLink {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        switch NetLinks.route(s, net) {
        case let .share(id, path):
            guard paired, NetLinks.isShareId(id), PreviewListeners.safePath(PreviewListeners.split(path).path) else { return .note(unknown) }
            return .share(id: id, page: path)
        case let .localBrowser(path):
            guard paired, PreviewListeners.fileURL(port: 1, link: path) != nil else { return .note(unknown) }
            return .files(path)
        case let .port(port, path):
            return paired ? .port(port, path) : .note(unknown)
        case .server:
            return .note(serverPage)
        case .web:
            break
        }
        guard let u = URL(string: s), let scheme = u.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = u.host?.lowercased(), !host.isEmpty else { return .note(unknown) }
        if ThisMachine.host(host) { return .note(onComputer) }
        return .web(u)
    }

    /// What a row says: the agent's label, else the page's host and path (web/previews.ts previewName).
    static func name(url: String, label: String) -> String {
        let l = label.trimmingCharacters(in: .whitespacesAndNewlines)
        if !l.isEmpty { return l }
        return detail(url)
    }

    /// The second line of a row: the host (first part) and path, or the file's name for a Dreamshift file preview.
    static func detail(_ url: String) -> String {
        if case .share = NetLinks.route(url, .none) { return "Shared page" }
        if url.hasPrefix("/local-browser/") || url.hasPrefix("/preview/") {
            let parts = url.split(separator: "/", omittingEmptySubsequences: true)
            let file = parts.count > 2 ? parts[2...].joined(separator: "/") : ""
            return file.isEmpty ? "Files of this chat" : (file.removingPercentEncoding ?? file)
        }
        guard let u = URLComponents(string: url), let host = u.host else { return url }
        let short = host.split(separator: ".").first.map(String.init) ?? host
        return "\(short)\(u.port.map { ":\($0)" } ?? "")\(u.path == "/" ? "" : u.path)"
    }

    /// How long ago, short: now, 5 min, 2 h, 3 d (web/previews.ts previewAgo).
    static func ago(_ at: Double, now: Double) -> String {
        let m = Int(((now - at) / 60_000).rounded())
        if m < 1 { return "now" }
        if m < 60 { return "\(m) min" }
        let h = Int((Double(m) / 60).rounded())
        return h < 24 ? "\(h) h" : "\(Int((Double(h) / 24).rounded())) d"
    }

    /// `ago` in the app's language (`ago` itself stays English: PicksTests checks it).
    static func agoShown(_ at: Double, now: Double) -> String {
        let m = Int(((now - at) / 60_000).rounded())
        if m < 1 { return tr("now") }
        if m < 60 { return tr("{n} min", ["n": m]) }
        let h = Int((Double(m) / 60).rounded())
        return h < 24 ? tr("{n} h", ["n": h]) : tr("{n} d", ["n": Int((Double(h) / 24).rounded())])
    }

    /// `detail` in the app's language (only its fixed text changes).
    static func detailShown(_ url: String) -> String {
        let d = detail(url)
        if d == "Shared page", case .share = NetLinks.route(url, .none) { return tr("Shared page") }
        return (url.hasPrefix("/local-browser/") || url.hasPrefix("/preview/")) && d == "Files of this chat" ? tr("Files of this chat") : d
    }

    /// A `.note`'s reason in the app's language (the notes stay English: PicksTests compares them).
    static func noteShown(_ why: String) -> String {
        switch why {
        case onComputer: return tr("This page runs on your computer, which the phone cannot reach. Open it there.")
        case unknown: return tr("This page cannot open here. Open it on your computer.")
        case serverPage: return tr("This page runs on the server. Open it in the desktop app, or in a browser on the server's network.")
        default: return why
        }
    }
}

// MARK: - The sheet, the pane beside the chat

/// Full screen (one page: an iPhone, the closed Duo): the list of the task's pages (newest first) and its dev servers,
/// which opens one. A single page (or the page named in `start`) shows at once, with the list one step back.
struct PreviewsSheet: View {
    let previews: [TaskPreview]
    let api: API?
    /// The task, for its dev servers (nil: no Dev servers section).
    var taskId: String? = nil
    /// The page to show at once (its url; the list stays one step back); nil: the only page, or the list.
    var start: String? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var path: [TaskPreview]

    init(previews: [TaskPreview], api: API?, taskId: String? = nil, start: String? = nil) {
        self.previews = previews
        self.api = api
        self.taskId = taskId
        self.start = start
        var first: [TaskPreview] = []
        if let start, let p = previews.first(where: { $0.url == start }) { first = [p] }
        else if previews.count == 1, let p = previews.first { first = [p] }
        #if DEBUG
        // Screenshots: `-demoPreviewPage <n>` opens the n-th page of the list at once.
        if previews.count > 1, let n = Int(UserDefaults.standard.string(forKey: "demoPreviewPage") ?? ""), previews.indices.contains(n) { first = [previews[n]] }
        #endif
        _path = State(initialValue: first)
    }

    var body: some View {
        NavigationStack(path: $path) {
            PreviewsList(previews: previews, api: api, taskId: taskId) { p in path.append(p) }
                .navigationTitle(tr("Local browser"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button { dismiss() } label: { Label(tr("Close"), systemImage: "xmark") }.keyboardShortcut(.cancelAction)
                    }
                }
                .navigationDestination(for: TaskPreview.self) { p in PreviewPage(preview: p, api: api, close: { dismiss() }, taskId: taskId) }
        }
    }
}

/// The list of a task's pages (newest first; the newest 8, then Show more adds 8 at a time) and, below them, its dev
/// servers (web/PreviewList.tsx): each with its state, Start, or Restart and Stop; a running one opens in the preview
/// like a page. The servers load again every 5 s while the list shows. The sheet and the pane beside the chat share it.
struct PreviewsList: View {
    let previews: [TaskPreview]
    let api: API?
    let taskId: String?
    var open: (TaskPreview) -> Void
    @State private var shown = PreviewsList.step
    @State private var servers: [DevServer] = []
    /// The first answer for the dev servers came (or failed): until then the list shimmers, not "No previews".
    @State private var serversLoaded = false
    @State private var busy: [String: String] = [:]
    @State private var failed: [String: String] = [:]
    @Environment(\.scenePhase) private var phase

    static let step = 8

    var body: some View {
        if previews.isEmpty && servers.isEmpty && !serversLoaded && api != nil && taskId != nil {
            List { Section { SkeletonRows(count: 3) } }
                .task(id: taskId) { await poll() }
        } else if previews.isEmpty && servers.isEmpty {
            ContentUnavailableView(tr("No pages yet"), systemImage: "macwindow", description: Text(tr("Pages the agent opens show here.")))
                .task(id: taskId) { await poll() }
        } else {
            List {
                if !previews.isEmpty {
                    Section {
                        ForEach(previews.prefix(shown), id: \.self) { p in
                            Button { open(p) } label: { PreviewRow(preview: p, api: api) }
                                .foregroundStyle(Palette.ink)
                        }
                        if previews.count > shown {
                            Button(tr("Show more")) { shown += PreviewsList.step }
                                .font(.subheadline)
                        }
                    } header: {
                        if !servers.isEmpty { Text(tr("Pages")) }
                    }
                }
                if !servers.isEmpty {
                    Section(tr("Dev servers")) {
                        ForEach(servers) { s in serverRow(s) }
                    }
                }
            }
            .task(id: taskId) { await poll() }
        }
    }

    private func serverRow(_ s: DevServer) -> some View {
        let doing = busy[s.name]
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Dot(tone: s.running ? .ok : .muted, label: s.running ? tr("Running") : tr("Stopped")).frame(width: 24)
                Button {
                    if s.running, let u = s.url { open(TaskPreview(url: u, label: s.name, at: Date().timeIntervalSince1970 * 1000)) }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.name).font(.body).foregroundStyle(Palette.ink).lineLimit(1)
                        Text(s.running ? (s.port.map { ":\($0)" } ?? s.url ?? "") : tr("Stopped")) // i18n-ignore: a port
                            .font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1).truncationMode(.middle).monospacedDigit()
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!s.running || s.url == nil)
                if doing != nil {
                    ShimmerMark()
                } else if s.running {
                    Button(tr("Restart")) { run(s, "restart") }.buttonStyle(.bordered).controlSize(.small)
                    Button(tr("Stop")) { run(s, "stop") }.buttonStyle(.borderless).controlSize(.small)
                } else {
                    Button(tr("Start")) { run(s, "start") }.buttonStyle(.bordered).controlSize(.small).disabled(!s.configured)
                }
            }
            if let e = failed[s.name] {
                Text(e).font(.caption).foregroundStyle(Palette.danger).lineLimit(3)
            }
        }
        .padding(.vertical, 2)
    }

    /// The dev servers now, then again every 5 s while the list shows and the app is in front.
    private func poll() async {
        while !Task.isCancelled {
            if phase == .active { await load() }
            try? await Task.sleep(nanoseconds: 5_000_000_000)
        }
    }

    private func load() async {
        guard let api, let taskId else { return }
        defer { serversLoaded = true }
        guard let list = try? await api.devServers(taskId) else { return }
        servers = list.servers.filter { $0.configured || $0.running }
    }

    private func run(_ s: DevServer, _ action: String) {
        guard let api, let taskId, busy[s.name] == nil else { return }
        busy[s.name] = action
        failed[s.name] = nil
        Task {
            do {
                let r = try await api.devServer(taskId, s.name, action)
                if action != "stop" {
                    if !r.ok { failed[s.name] = r.error ?? tr("The server did not start.") }
                    else if let u = r.url { open(TaskPreview(url: u, label: s.name, at: Date().timeIntervalSince1970 * 1000)) }
                }
            } catch {
                failed[s.name] = error.localizedDescription
            }
            busy[s.name] = nil
            await load()
        }
    }
}

/// Two pages (the open iPhone Duo, an iPad): the right page next to the chat, like the desktop app's pane. Its own
/// head and buttons, no navigation bar (the split view's detail column does not reliably show one; LiveBrowserView
/// does the same). It follows the task's list live: a page the agent opens later shows here at once.
struct PreviewPane: View {
    @EnvironmentObject var store: Store
    let taskId: String
    /// The page to show first (its url); nil: the newest when there is one, else the list.
    let start: String?
    var onClose: () -> Void
    @State private var open: TaskPreview?
    @State private var list = false

    private var previews: [TaskPreview] { store.task(taskId)?.effectiveLocalBrowserPages ?? [] }

    var body: some View {
        Group {
            if !list, let p = open ?? pick(start) {
                PreviewPage(preview: p, api: store.api, close: onClose, taskId: taskId, inline: true, back: { list = true })
                    .id(p)
            } else {
                VStack(spacing: 0) {
                    PreviewHead(title: tr("Local browser"), back: nil, close: onClose) { EmptyView() }
                    Divider()
                    PreviewsList(previews: previews, api: store.api, taskId: taskId) { p in open = p; list = false }
                        .listStyle(.insetGrouped)
                }
            }
        }
        .background(Palette.bg)
        // A new `start` (the agent opened another page): that one.
        .onChange(of: start) { _, s in open = pick(s); list = false }
    }

    /// The page named (else the newest); with no name, the only page (several: the list).
    private func pick(_ url: String?) -> TaskPreview? {
        if let url { return previews.first { $0.url == url } ?? previews.first }
        return previews.count == 1 ? previews.first : nil
    }
}

/// Pinned at the bottom of the chat, right above the cards and the reply box, while the agent's newest page has not
/// been opened on this phone (#1413): it stays until it is opened, also when the person comes to the chat later (a
/// notification, the list, after the background). Open preview shows it full screen (beside the chat on two pages).
struct PreviewPending: View {
    let preview: TaskPreview
    var open: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "macwindow").foregroundStyle(Palette.info)
            VStack(alignment: .leading, spacing: 1) {
                Text(tr("New in the local browser")).font(.caption).foregroundStyle(Palette.inkMuted)
                Text(PreviewLink.name(url: preview.url, label: preview.label)).font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 6)
            Button(action: open) { CapsuleLabel(tr("Open local browser"), primary: true, small: true) }
                .buttonStyle(PressableStyle())
        }
        .padding(.leading, 12).padding(.trailing, 10).padding(.vertical, 8)
        .background(Palette.infoSoft, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line))
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: tr("Open local browser"), open)
    }
}

/// The chat's Preview button, in the topic line under the top bar: always in sight (the system's bar folds its
/// buttons into ⋯ where it has no room, the Duo's side strip). A dot while the agent's newest page waits (#1413).
struct PreviewButton: View {
    let count: Int
    let unseen: Bool
    var open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 5) {
                Image(systemName: "macwindow").font(.caption.weight(.semibold))
                Text(count == 1 ? tr("Local browser") : tr("Local browser ({n})", ["n": count])).font(.caption.weight(.semibold)).lineLimit(1)
            }
            .foregroundStyle(unseen ? Palette.info : Palette.inkMuted)
            .padding(.horizontal, 10).frame(height: 26)
            .background(unseen ? Palette.infoSoft : Palette.surfaceHover, in: Capsule())
            .overlay(alignment: .topTrailing) {
                if unseen {
                    Dot(tone: .info)
                        .overlay(Circle().strokeBorder(Palette.bg, lineWidth: 1.5))
                        .offset(x: 2, y: -2)
                        .accessibilityHidden(true)
                }
            }
            .fixedSize()
        }
        .buttonStyle(.plain)
        .keyboardShortcut("v", modifiers: [.command, .shift])
        .accessibilityLabel(count == 1 ? tr("Local browser") : tr("Local browser ({n})", ["n": count]))
        .accessibilityValue(unseen ? tr("New in the local browser") : "")
    }
}

/// One row of the list: icon, name, where it is, how long ago.
struct PreviewRow: View {
    let preview: TaskPreview
    let api: API?

    var body: some View {
        let now = Date().timeIntervalSince1970 * 1000
        HStack(spacing: 12) {
            Image(systemName: icon).font(.body).foregroundStyle(Palette.inkMuted).frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(PreviewLink.name(url: preview.url, label: preview.label)).font(.body).foregroundStyle(Palette.ink).lineLimit(2)
                Text(PreviewLink.detailShown(preview.url)).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 8)
            Text(PreviewLink.agoShown(preview.at, now: now)).font(.caption).foregroundStyle(Palette.inkFaint).monospacedDigit()
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }

    private var icon: String {
        if case .note = PreviewLink.resolve(preview.url, paired: api != nil, net: NetCtx.current) { return "laptopcomputer" }
        return (preview.url.hasPrefix("/local-browser/") || preview.url.hasPrefix("/preview/")) ? "doc.richtext" : "globe"
    }
}

/// The pane's head (beside the chat): back to the list, the title, extra buttons, Close.
struct PreviewHead<Extra: View>: View {
    let title: String
    var back: (() -> Void)?
    var close: () -> Void
    @ViewBuilder var extra: () -> Extra

    var body: some View {
        HStack(spacing: 14) {
            if let back {
                Button(action: back) { Label(tr("Local browser"), systemImage: "chevron.backward").labelStyle(.iconOnly) }
                    .keyboardShortcut("[", modifiers: .command)
            }
            Text(title).font(.headline).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 8)
            extra()
            Button(action: close) { Label(tr("Close"), systemImage: "xmark").labelStyle(.iconOnly) }
                .keyboardShortcut(.cancelAction)
        }
        .font(.body.weight(.medium))
        .tint(Palette.ink)
        .padding(.horizontal, 16)
        .frame(height: 48)
    }
}

/// One page: the web view with Back, Forward, Reload, the start page, Share and Close; or the note why it cannot load.
/// `inline`: in the pane beside the chat, with its own head and button row instead of the navigation bar's.
struct PreviewPage: View {
    let preview: TaskPreview
    let api: API?
    var close: () -> Void
    var taskId: String? = nil
    var inline = false
    /// Inline with several pages: back to their list.
    var back: (() -> Void)? = nil
    @StateObject private var web = PreviewWeb()
    /// Dreamshift network, a page on another port of the server: its share, once made (or why it could not be).
    @State private var portShare: PreviewTarget?
    @State private var portError: String?
    @State private var address = ""
    @State private var editingAddress = false
    @State private var marking: BrowserMark?
    @State private var draft: BrowserDraft?
    @State private var captureError = false

    private var link: PreviewLink { PreviewLink.resolve(preview.url, paired: api != nil, net: NetCtx.current) }
    private var start: PreviewTarget? {
        if case .port = link { return portShare }
        return link.target
    }
    private var title: String {
        let t = web.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? PreviewLink.name(url: preview.url, label: preview.label) : t
    }

    var body: some View {
        VStack(spacing: 0) {
            if inline {
                PreviewHead(title: title, back: back, close: close) { shareMenu }
                Divider()
            }
            content
            if inline, start != nil {
                Divider()
                HStack { navButtons }.padding(.horizontal, 24).frame(height: 46).tint(Palette.ink)
            }
        }
        .navigationTitle(inline ? "" : title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !inline {
                ToolbarItem(placement: .cancellationAction) {
                    Button { close() } label: { Label(tr("Close"), systemImage: "xmark") }.keyboardShortcut(.cancelAction)
                }
                ToolbarItem(placement: .primaryAction) { shareMenu }
                if start != nil { ToolbarItemGroup(placement: .bottomBar) { navButtons } }
            }
        }
        .alert(tr("Address"), isPresented: $editingAddress) {
            TextField(tr("Search Google or type an address"), text: $address)
                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            Button(tr("Go")) { if let destination { web.attach(api); web.open(destination) } }.disabled(destination == nil)
            Button(tr("Cancel"), role: .cancel) {}
        }
        .alert(tr("Nothing to pick there."), isPresented: $captureError) { Button(tr("OK")) {} }
        .sheet(item: $draft) { item in
            if let api, let taskId { BrowserComment(draft: item, api: api, taskId: taskId) }
        }
    }

    private var destination: PreviewTarget? {
        guard let s = PreviewAddress.parse(address) else { return nil }
        return PreviewLink.resolve(s, paired: api != nil, net: NetCtx.current).target
    }

    /// The address the person sees and copies: the app's own link for a page on a listener, else the web address.
    private var shownAddress: String {
        guard let url = web.url, !web.isListener(url) else { return appLink(web.url) }
        return url.absoluteString
    }

    @ViewBuilder private var content: some View {
        switch link {
        case .web, .files, .share:
            if let t = link.target { webContent(t) }
        case let .port(port, path):
            if let t = portShare {
                webContent(t)
            } else if let e = portError {
                ContentUnavailableView {
                    Label(tr("The page did not load"), systemImage: "exclamationmark.triangle")
                } description: {
                    Text(e)
                } actions: {
                    Button(tr("Try again")) { portError = nil } // the progress view's task asks again
                    if taskId != nil, api?.pairing.isDemo == false {
                        Button(tr("Ask the agent to start it")) {
                            draft = BrowserDraft(url: preview.url, prompt: tr("Please start or fix this preview and open it again.") + " " + preview.url)
                        }
                    }
                }
                .frame(maxHeight: .infinity)
            } else {
                Skeleton(height: 240, radius: 12).padding(16).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .task { await sharePort(port, path) }
            }
        case .note(let why):
            ContentUnavailableView {
                Label(PreviewLink.name(url: preview.url, label: preview.label), systemImage: "laptopcomputer")
            } description: {
                Text(PreviewLink.noteShown(why))
            } actions: {
                Button { UIPasteboard.general.string = preview.url } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
            }
            .frame(maxHeight: .infinity)
        }
    }

    private func webContent(_ t: PreviewTarget) -> some View {
        PreviewWebView(web: web, api: api)
            .overlay { if let e = web.failed { failure(e) } }
            .overlay(alignment: .top) {
                if web.loading { PartProgress(value: web.progress * 100, size: .xs) }
            }
            .overlay {
                BrowserMarkOverlay(mode: $marking) { mode, start, end in
                    Task {
                        do { draft = try await web.capture(mode, from: start, to: end, url: shownAddress) }
                        catch { captureError = true }
                    }
                }
            }
            .onAppear { web.attach(api); web.open(t) }
    }

    /// Dreamshift network: shares the server's port for this phone, then opens the share at `path`.
    private func sharePort(_ port: Int, _ path: String) async {
        guard let api else { portError = PreviewLink.noteShown(PreviewLink.unknown); return }
        do {
            let id = try await api.shareMeshPort(port)
            guard NetLinks.isShareId(id) else { throw URLError(.badServerResponse) }
            portShare = .share(id: id, page: path)
        } catch {
            portError = error.localizedDescription
        }
    }

    /// The link to copy for a page no browser can open: a share's own link (`taskdesk://netshare/<id>`, opens in the
    /// apps), else the link the agent gave.
    private func appLink(_ u: URL?) -> String {
        if let u, case let .share(id)? = web.owner(of: u), NetLinks.isShareId(id) { return NetLinks.shareLink(id) }
        return preview.url
    }

    /// Share, open in the browser, copy: for pages with a web address (a task's files have none outside the app). A
    /// shared page, or a page of the server on the Dreamshift network, opens in no browser: only Copy link.
    @ViewBuilder private var shareMenu: some View {
        Menu {
            if start != nil, api?.pairing.isDemo != true {
                Button(tr("Search Google or type an address"), systemImage: "magnifyingglass") {
                    address = shownAddress
                    editingAddress = true
                }
            }
            if taskId != nil, api?.pairing.isDemo == false {
                if start != nil, web.failed == nil {
                    Button(tr("Pick an element"), systemImage: "scope") { marking = .element }
                    Button(tr("Screenshot of an area"), systemImage: "crop") { marking = .area }
                }
                Button(tr("Ask the agent to start it"), systemImage: "play") {
                    draft = BrowserDraft(url: preview.url, prompt: tr("Please start or fix this preview and open it again.") + " " + preview.url)
                }
                Divider()
            }
            if let u = web.url ?? start?.webURL, !web.isListener(u),
               NetLinks.route(u.absoluteString, NetCtx.current) == .web {
                ShareLink(item: u) { Label(tr("Share"), systemImage: "square.and.arrow.up") }
                Button { UIApplication.shared.open(u) } label: { Label(tr("Open in browser"), systemImage: "safari") }
                Button { UIPasteboard.general.url = u } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
            } else {
                Button { UIPasteboard.general.string = appLink(web.url ?? start?.webURL) } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
            }
        } label: { Label(tr("More"), systemImage: "ellipsis.circle") }
    }

    @ViewBuilder private var navButtons: some View {
        Button { web.view.goBack() } label: { Label(tr("Back"), systemImage: "chevron.backward") }
            .disabled(!web.canGoBack).keyboardShortcut("[", modifiers: [.command, .option])
        Spacer()
        Button { web.view.goForward() } label: { Label(tr("Forward"), systemImage: "chevron.forward") }
            .disabled(!web.canGoForward).keyboardShortcut("]", modifiers: [.command, .option])
        Spacer()
        Button { if web.loading { web.view.stopLoading() } else { web.reload() } } label: {
            Label(web.loading ? tr("Stop") : tr("Reload"), systemImage: web.loading ? "xmark" : "arrow.clockwise")
        }
        .keyboardShortcut("r", modifiers: .command)
        Spacer()
        // The page the agent opened, after the person navigated away from it.
        Button { if let start { web.attach(api); web.open(start, again: true) } } label: { Label(tr("Start page"), systemImage: "house") }
            .disabled(!web.awayFrom(start))
            .keyboardShortcut("h", modifiers: [.command, .shift])
    }

    private func failure(_ e: String) -> some View {
        ContentUnavailableView {
            Label(tr("The page did not load"), systemImage: "exclamationmark.triangle")
        } description: {
            Text(e)
        } actions: {
            Button(tr("Try again")) { web.reload() }
            if taskId != nil, api?.pairing.isDemo == false {
                Button(tr("Ask the agent to start it")) {
                    draft = BrowserDraft(url: preview.url, prompt: tr("Please start or fix this preview and open it again.") + " " + preview.url)
                }
            }
        }
        .background(Palette.bg)
    }
}

/// How many web views show each share: its listener ends with the last one (`MeshNet.previewCloseShare`). Every call
/// is made on the main actor, and the node's calls run in order on its queue, so a share opened again right after
/// the last view closed gets a new listener, never the one that is ending.
@MainActor enum PreviewShares {
    private static var held: [String: Int] = [:]
    static func hold(_ id: String) { held[id, default: 0] += 1 }
    static func release(_ id: String) {
        guard let n = held[id] else { return }
        if n <= 1 { held[id] = nil; MeshNet.previewCloseShare(id) } else { held[id] = n - 1 }
    }
}

/// The shares one web view holds (`PreviewShares`); they are let go when the web view goes.
private final class ShareHolds: @unchecked Sendable {
    private var ids: Set<String> = []
    /// true when this view did not hold `id` yet.
    func add(_ id: String) -> Bool { ids.insert(id).inserted }
    deinit {
        let all = ids
        if !all.isEmpty { Task { @MainActor in for id in all { PreviewShares.release(id) } } }
    }
}

/// Why a page cannot be loaded from the listeners at all.
private struct PreviewLoadError: LocalizedError {
    let errorDescription: String?
}

/// The web view and what the toolbar shows of it (title, address, back/forward, loading). It loads the app's own
/// terms (`PreviewTarget`) from the loopback listeners of the node (PreviewListeners.swift); nothing but those ports
/// loads from the phone's loopback.
@MainActor final class PreviewWeb: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let view: WKWebView
    @Published var title = ""
    @Published var url: URL?
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var loading = false
    @Published var progress = 0.0
    @Published var failed: String?
    private var watches: [NSKeyValueObservation] = []
    private var cancels: [AnyCancellable] = []
    private var opened: PreviewTarget?
    private var api: API?
    /// The listeners this web view asked for (their ports are the only loopback ports that load).
    private var ports = PreviewListeners.Ports()
    private var shareTokens: [String: String] = [:]
    private let holds = ShareHolds()
    /// A pairing without a node (the screenshot harness's test server): the page loads straight from there.
    private var directHost: (host: String, port: Int?)?
    private var loadTask: Task<Void, Never>?
    private var generation = 0
    /// The page failed for a reason that passes once the node is back: it loads again then (`nodeMayBeBack`).
    private var reloadWhenBack = false
    /// Tries left to bring a listener back by itself: the system closes a suspended app's listening sockets, and the
    /// page then only says "could not connect" until the listeners are asked again (they start again on the same port).
    private var connectRetries = 2
    /// A page's <video> or <audio> with sound holds the app's audio session while it plays, so it is heard also with
    /// the silent switch on (the web view plays through the app's session; MediaAudio, #1271).
    private let sound: VideoSound
    /// Which frames of the page play with sound, as their scripts tell it.
    private let media: MediaMessages

    override init() {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        let media = MediaMessages()
        self.media = media
        // In a world of its own: the page cannot see or fake the handler; the DOM and its events are shared.
        c.userContentController.addUserScript(WKUserScript(source: PreviewWeb.mediaScript, injectionTime: .atDocumentStart,
                                                           forMainFrameOnly: false, in: .defaultClient))
        c.userContentController.add(media, contentWorld: .defaultClient, name: "taskdeskMedia")
        c.websiteDataStore = .nonPersistent() // nothing of a page stays on the phone
        view = WKWebView(frame: .zero, configuration: c)
        sound = VideoSound()
        view.allowsBackForwardNavigationGestures = true
        #if DEBUG
        view.isInspectable = true
        #endif
        super.init()
        media.onChange = { [weak self] playing in self?.sound.set(playing) }
        view.navigationDelegate = self
        view.uiDelegate = self
        watches = [
            view.observe(\.title) { [weak self] v, _ in MainActor.assumeIsolated { self?.title = v.title ?? "" } },
            view.observe(\.url) { [weak self] v, _ in MainActor.assumeIsolated { self?.url = v.url } },
            view.observe(\.canGoBack) { [weak self] v, _ in MainActor.assumeIsolated { self?.canGoBack = v.canGoBack } },
            view.observe(\.canGoForward) { [weak self] v, _ in MainActor.assumeIsolated { self?.canGoForward = v.canGoForward } },
            view.observe(\.isLoading) { [weak self] v, _ in MainActor.assumeIsolated { self?.loading = v.isLoading } },
            view.observe(\.estimatedProgress) { [weak self] v, _ in MainActor.assumeIsolated { self?.progress = v.estimatedProgress } },
        ]
        // The node stops in the background and starts with the next request of the app; the web view's own requests to
        // the listeners do not start it. So the app asks for it when it comes back and when the network changed.
        cancels = [
            NotificationCenter.default.publisher(for: MeshNet.changed),
            NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification),
        ].map { $0.receive(on: DispatchQueue.main).sink { [weak self] _ in MainActor.assumeIsolated { self?.nodeMayBeBack() } } }
    }

    /// The connection the page comes through (the bearer token for the listeners, the node).
    func attach(_ api: API?) { self.api = api }

    /// Whether `u` is an address of one of the listeners (not a page the person should see or copy as it is).
    func isListener(_ u: URL) -> Bool { ports.owner(of: u) != nil }

    func owner(of u: URL) -> PreviewListeners.Owner? { ports.owner(of: u) }

    /// Opens `t` once (the view appears again after a push back), or again when asked (the start page button).
    func open(_ t: PreviewTarget, again: Bool = false) {
        if !again, opened == t, view.url != nil, !awayFrom(t) { return }
        connectRetries = 2
        opened = t
        load(t)
    }

    private func load(_ t: PreviewTarget) {
        failed = nil
        reloadWhenBack = false
        generation += 1
        let gen = generation
        loadTask?.cancel()
        loadTask = Task { [weak self] in
            guard let self else { return }
            do {
                let u = try await self.resolve(t)
                guard gen == self.generation, !Task.isCancelled else { return }
                self.view.load(URLRequest(url: u))
            } catch {
                guard gen == self.generation, !Task.isCancelled else { return }
                self.fail(error)
            }
        }
    }

    /// Reload, also after a failure. The listeners are asked again first (a new bearer token, the node back after a
    /// stop, a share listener that ended): when their ports and tokens are the same the page the person is on reloads,
    /// else the start page loads anew.
    func reload() {
        guard let opened else { view.reload(); return }
        failed = nil
        reloadWhenBack = false
        generation += 1
        let gen = generation
        loadTask?.cancel()
        loadTask = Task { [weak self] in
            guard let self else { return }
            let before = (self.ports, self.shareTokens)
            do {
                let start = try await self.resolve(opened)
                guard gen == self.generation, !Task.isCancelled else { return }
                if let now = self.view.url, before.0 == self.ports, before.1 == self.shareTokens, !self.isStale(now) {
                    self.view.reload()
                } else {
                    self.view.load(URLRequest(url: start))
                }
            } catch {
                guard gen == self.generation, !Task.isCancelled else { return }
                self.fail(error)
            }
        }
    }

    /// A page on a loopback port that no listener of this web view has (any more).
    private func isStale(_ u: URL) -> Bool {
        guard let h = u.host?.lowercased(), ThisMachine.host(h) else { return false }
        return ports.owner(of: u) == nil && !isDirect(u)
    }

    private func isDirect(_ u: URL) -> Bool {
        guard let d = directHost else { return false }
        return u.host?.lowercased() == d.host && u.port == d.port
    }

    /// The address the web view loads for `t`: starts the node, asks it for the listener (the bearer token goes to
    /// it, so a changed token reaches it with every load), and records its port.
    private func resolve(_ t: PreviewTarget) async throws -> URL {
        switch t {
        case let .web(u):
            return u
        case let .files(link):
            guard let api else { throw APIError.notPaired }
            guard api.pairing.mesh != nil else {
                // No node: straight to the server (debug builds' test server).
                guard let base = api.pairing.baseURL, let u = URL(string: link, relativeTo: base)?.absoluteURL else { throw URLError(.badURL) }
                directHost = (u.host?.lowercased() ?? "", u.port)
                return u
            }
            try await api.ready()
            let port = try await MeshNet.previewFiles(bearer: api.pairing.token)
            ports.files = port
            guard let u = PreviewListeners.fileURL(port: port, link: link) else { throw URLError(.badURL) }
            return u
        case let .share(id, page):
            guard let api, api.pairing.mesh != nil else { throw PreviewLoadError(errorDescription: PreviewLink.noteShown(PreviewLink.unknown)) }
            try await api.ready()
            if holds.add(id) { PreviewShares.hold(id) }
            let r = try await MeshNet.previewShare(id: id, bearer: api.pairing.token)
            ports.shares[id] = r.port
            shareTokens[id] = r.token
            guard let u = PreviewListeners.openURL(port: r.port, token: r.token, page: page) else { throw URLError(.badURL) }
            return u
        }
    }

    /// The app is in front again or the phone's network changed: start the node (a page of the listeners needs it) and,
    /// when the page failed for that reason, load it again.
    private func nodeMayBeBack() {
        guard opened != nil, let api, api.pairing.mesh != nil, !ports.isEmpty || reloadWhenBack else { return }
        Task { [weak self] in
            do { try await api.ready(within: 20) } catch { return }
            guard let self else { return }
            if self.reloadWhenBack { self.reload() } else { await self.reviveListeners() }
        }
    }

    /// The app is back in front: ask the listeners for their ports again (one the system closed starts again on the
    /// same port, or on another one), so the page's later requests (a video's next range) do not hit a dead socket.
    /// When a port or token is not the same any more, the start page loads anew.
    private func reviveListeners() async {
        guard let opened else { return }
        let before = (ports, shareTokens)
        guard let start = try? await resolve(opened) else { return }
        if before.0 != ports || before.1 != shareTokens { view.load(URLRequest(url: start)) }
    }

    /// The person left the page the agent opened (another page, not only another #anchor).
    func awayFrom(_ t: PreviewTarget?) -> Bool {
        guard let t, let now = url else { return false }
        func plain(_ u: URL) -> String {
            var c = URLComponents(url: u, resolvingAgainstBaseURL: true)
            c?.fragment = nil
            return c?.string ?? u.absoluteString
        }
        switch t {
        case let .web(u):
            return plain(now) != plain(u)
        case let .files(link):
            guard let port = ports.files, let cur = PreviewListeners.filePath(of: now, port: port) else { return true }
            let want = PreviewListeners.fileURL(port: port, link: link).flatMap { PreviewListeners.filePath(of: $0, port: port) }
            return cur != want
        case let .share(id, page):
            guard let port = ports.shares[id], let cur = PreviewListeners.sharePage(of: now, port: port) else { return true }
            let want = PreviewListeners.pageURL(port: port, page: page).flatMap { PreviewListeners.sharePage(of: $0, port: port) }
            return cur != want
        }
    }

    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { fail(e) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { fail(e) }
    func webView(_ w: WKWebView, didCommit n: WKNavigation!) { failed = nil; connectRetries = 2; silence() } // a new page plays nothing yet
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { silence() }

    /// Only the listeners' own ports load from the phone's loopback (another port, or another loopback name, is
    /// nothing of the app's and nothing the page may probe). A tapped link that is one of the app's own kinds (a share
    /// link, a task's file by its server address) opens like such a link anywhere (`NetOpen`).
    func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = action.request.url else { return decisionHandler(.allow) }
        if isDirect(u) { return decisionHandler(.allow) }
        if PreviewListeners.policy(for: u, ports: ports) == .block { return decisionHandler(.cancel) }
        if action.navigationType == .linkActivated, action.targetFrame?.isMainFrame ?? true, ports.owner(of: u) == nil,
           NetLinks.route(u.absoluteString, NetCtx.current) != .web, NetOpen.open(u.absoluteString) {
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    /// A listener's own error answer (the node is stopped or cannot reach the server; a share that is gone) is no page:
    /// the failure view says it, and it loads again once the node is back.
    func webView(_ w: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, let http = response.response as? HTTPURLResponse, let u = http.url, ports.owner(of: u) != nil,
              let why = PreviewListeners.failure(of: http) else { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        reloadWhenBack = why.transient
        failed = why.text
        if why == .removed { ErrorLog.add("Preview: this device was removed from the Dreamshift network") }
    }

    private func silence() {
        media.reset()
        sound.set(false)
    }

    /// Tells the app whether any <video>/<audio> of a frame plays with sound: play, pause, end, mute and volume changes
    /// (media events do not bubble, so on the document in the capture phase). Every frame runs it and tells only its
    /// own state, with an id of its own (`PlayingFrames`). Each element seen also gets listeners of its own: one taken
    /// out of the page pauses, but that pause no longer passes the document.
    static let mediaScript = """
    (() => {
      const frame = Math.random().toString(36).slice(2, 12);
      const kinds = ['play', 'playing', 'pause', 'ended', 'volumechange', 'emptied'];
      const seen = new Set();
      let last = false;
      const tell = () => {
        let now = false;
        for (const m of seen) if (m.isConnected && !m.paused && !m.ended && !m.muted && m.volume > 0) now = true;
        if (now !== last) { last = now; window.webkit.messageHandlers.taskdeskMedia.postMessage({ frame, playing: now }); }
      };
      const on = (e) => {
        const m = e.target;
        if (!(m instanceof HTMLMediaElement)) return;
        if (!seen.has(m)) { seen.add(m); for (const t of kinds) m.addEventListener(t, on); }
        tell();
      };
      for (const t of kinds) document.addEventListener(t, on, true);
      window.addEventListener('pagehide', () => { seen.clear(); tell(); });
    })();
    """

    private func fail(_ e: Error) {
        let ns = e as NSError
        // A stopped load or a page that replaced itself is no failure.
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return } // frame load interrupted (a download, or a listener's error answer)
        // The node or the phone's network is away: the page loads again when they are back.
        if let a = e as? APIError {
            switch a {
            case .offline, .mesh: reloadWhenBack = true
            default: break
            }
        }
        if ns.domain == NSURLErrorDomain, [NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost, NSURLErrorTimedOut,
                                           NSURLErrorNotConnectedToInternet].contains(ns.code), opened != nil, !ports.isEmpty {
            reloadWhenBack = true
            // The listener's socket may be gone (the app was suspended): ask for it again, which starts it again.
            if connectRetries > 0 {
                connectRetries -= 1
                Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 300_000_000)
                    self?.reload()
                }
                return
            }
        }
        failed = e.localizedDescription
    }

    /// target=_blank and window.open: in this same view (a sandboxed page may open popups).
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if a.targetFrame == nil, let u = a.request.url { w.load(URLRequest(url: u)) }
        return nil
    }
}

/// The page's media messages, without the web view's controller keeping PreviewWeb alive (it holds its handlers).
private final class MediaMessages: NSObject, WKScriptMessageHandler {
    var onChange: ((Bool) -> Void)?
    private var frames = PlayingFrames()

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        let body = m.body
        MainActor.assumeIsolated {
            guard frames.take(body) else { return }
            onChange?(frames.any)
        }
    }

    /// A new page or a crashed web process: no frame plays any more.
    func reset() { frames.reset() }
}

/// Which frames of the preview's page play a <video>/<audio> with sound. Each frame's script tells only its own state,
/// so the page plays while any frame does: a frame that stops does not end the sound of another that still plays.
/// Tested in PreviewMediaTests.
struct PlayingFrames {
    private(set) var frames: Set<String> = []
    var any: Bool { !frames.isEmpty }

    /// A frame's message, `{frame: <id>, playing: <bool>}`. false for a message of another shape (nothing changes).
    mutating func take(_ body: Any) -> Bool {
        guard let b = body as? [String: Any], let f = b["frame"] as? String, !f.isEmpty, f.count <= 16,
              let on = b["playing"] as? Bool else { return false }
        if on { frames.insert(f) } else { frames.remove(f) }
        return true
    }

    mutating func reset() { frames = [] }
}

private struct PreviewWebView: UIViewRepresentable {
    @ObservedObject var web: PreviewWeb
    let api: API?
    func makeUIView(context: Context) -> WKWebView { web.attach(api); return web.view }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

// MARK: - Opening a share or a server page from anywhere

/// A link that only the app can open (NetLinks: a share link, a task's files, on the Dreamshift network a page of the
/// server): from a deep link (`taskdesk://netshare/<id>`, DreamshiftApp), a card's or a message's link (LinkOpening,
/// TaskDetailView): the preview full screen over whatever is on screen, or the note for a page only the desktop app
/// or a browser on the server's network opens. Any other link: false, it opens as before.
@MainActor enum NetOpen {
    /// What `raw` is here (NetLinks with this phone's pairing).
    static func kind(_ raw: String) -> NetLink { NetLinks.route(raw, NetCtx.current) }

    @discardableResult
    static func open(_ raw: String) -> Bool {
        let link = kind(raw)
        if link == .web { return false }
        guard let pairing = Pairing.load() else { return false }
        if case .server = link {
            note(PreviewLink.noteShown(PreviewLink.serverPage))
            return true
        }
        var label = ""
        if case .share = link { label = tr("Shared page") }
        present(TaskPreview(url: raw, label: label, at: Date().timeIntervalSince1970 * 1000), api: API(pairing: pairing))
        return true
    }

    private static func present(_ p: TaskPreview, api: API) {
        guard let top = LinkOpening.topController() else { return }
        let host = UIHostingController(rootView: AnyView(EmptyView()))
        host.rootView = AnyView(
            NavigationStack { PreviewPage(preview: p, api: api, close: { [weak host] in host?.dismiss(animated: true) }) }
                .tint(Palette.ink)
                .environment(\.locale, L10n.shared.locale)
        )
        host.modalPresentationStyle = .pageSheet // swipe down closes it too
        top.present(host, animated: true)
    }

    private static func note(_ text: String) {
        guard let top = LinkOpening.topController() else { return }
        let a = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .cancel))
        top.present(a, animated: true)
    }
}

// MARK: - Elements picked in the local browser

/// The block the desktop app's element picker adds to a message (web/picker.ts pickBlock): hidden from the bubble,
/// shown as a short list instead. The same rule as web/picker.ts splitPicks; both run web/picker.cases.json.
enum PickedBlock {
    static let head = "Elements picked in the local browser (each one's screenshot is the image named):"
    /// The head before the preview was renamed "Local browser": messages sent before still carry it.
    static let oldHead = "Elements picked in the preview (each one's screenshot is the image named):"
    private static let attached = "Attached files (open them with the Read tool):"

    /// One picked element: its image number (0: none), its first line, where it is written, selector and page.
    struct Shown: Equatable, Decodable {
        var n: Int
        var what: String
        var source: String
        var selector: String
        var url: String
    }

    /// The lines for one picked element under its image number (0: no screenshot): web/picker.ts pickLines, the
    /// `lines` cases of web/picker.cases.json.
    static func lines(_ p: BrowserPick, n: Int) -> [String] {
        var attrs: [String] = []
        if let id = p.id, !id.isEmpty { attrs.append("id=\"\(id)\"") }
        if !p.classes.isEmpty { attrs.append("class=\"\(p.classes.joined(separator: " "))\"") }
        if let role = p.role, !role.isEmpty { attrs.append("role=\"\(role)\"") }
        let open = "<\(p.tag)\(attrs.isEmpty ? "" : " " + attrs.joined(separator: " "))>"
        let label = p.label ?? ""
        let named = !p.text.isEmpty ? " \"\(one(p.text, 80))\"" : !label.isEmpty ? " \"\(one(label, 80))\"" : ""
        let image = n > 0 ? "[image #\(n)]" : "element"
        let title = p.title.isEmpty ? "" : one(p.title, 80) + " · "
        var lines = ["- \(image): \(open)\(named)", "  page: \(title)\(p.url)", "  selector: \(p.selector)"]
        if let f = p.frame, !f.isEmpty { lines.append("  inside a frame of another site (\(f)): only the frame itself could be picked") }
        if let c = p.component {
            let names = c.chain.filter { $0 != "?" }
            var src = ""
            if let file = c.file, !file.isEmpty {
                src = file
                if let l = c.line, l != 0 {
                    src += ":\(l)"
                    if let col = c.column, col != 0 { src += ":\(col)" }
                }
            }
            let at = src.isEmpty ? "" : (c.compiled ?? "").isEmpty ? " · written at \(src)"
                : " · at \(src) of the served, compiled module (its source map did not say; the source line differs)"
            let who = names.isEmpty ? "component" : names.map { "<\($0)>" }.joined(separator: " in ")
            lines.append("  \(c.framework): \(who)\(at)")
        }
        if let comment = p.comment, !comment.isEmpty { lines.append("  comment: \(one(comment, 600))") }
        if let a = p.area {
            lines.append("  area: the person marked \(num(a.width))×\(num(a.height)) px at \(num(a.x)),\(num(a.y)) (the screenshot shows it; the element is the smallest one around it)")
        }
        lines.append("  path: \(p.path)")
        var box = "  box: \(num(p.rect.width))×\(num(p.rect.height)) px at \(num(p.rect.x)),\(num(p.rect.y)) in a \(num(p.viewport.width))×\(num(p.viewport.height)) viewport"
        if p.dpr != 1 { box += " @\(num(p.dpr))x" }
        if p.visible == nil { box += " (out of view)" }
        lines.append(box)
        let styles = p.styles.filter { $0.count == 2 }
        if !styles.isEmpty { lines.append("  styles: " + styles.map { "\($0[0]): \($0[1])" }.joined(separator: "; ")) }
        if !label.isEmpty && !p.text.isEmpty { lines.append("  label: \(one(label, 120))") }
        lines.append("  html: \(one(p.html, 1500))")
        // Each one line, whatever the page put into a selector or an address.
        return lines.map { String(decoding: squeeze($0.utf16, isBreak, keepEnds: true), as: UTF16.self) }
    }

    private static func isBreak(_ u: UInt16) -> Bool { u == 10 || u == 13 || u == 0x2028 || u == 0x2029 }

    /// JavaScript's \s (web/picker.ts cuts with it).
    private static func jsSpace(_ u: UInt16) -> Bool {
        (9...13).contains(u) || u == 32 || u == 0xA0 || u == 0x1680 || (0x2000...0x200A).contains(u) || u == 0x2028 || u == 0x2029
            || u == 0x202F || u == 0x205F || u == 0x3000 || u == 0xFEFF
    }

    /// Each run of units `gap` takes as one space; without `keepEnds`, none at the start or the end.
    private static func squeeze(_ s: String.UTF16View, _ gap: (UInt16) -> Bool, keepEnds: Bool) -> [UInt16] {
        var out: [UInt16] = []
        var pending = false
        for u in s {
            if gap(u) { pending = true; continue }
            if pending && (keepEnds || !out.isEmpty) { out.append(32) }
            pending = false
            out.append(u)
        }
        if pending && keepEnds { out.append(32) }
        return out
    }

    /// `s` on one line, cut at `max` UTF-16 units with "…", never through an emoji (the web's one(), clipDots).
    private static func one(_ s: String, _ max: Int) -> String {
        let t = String(decoding: squeeze(s.utf16, jsSpace, keepEnds: false), as: UTF16.self)
        guard t.utf16.count > max else { return t }
        var cut = UndoText.clip(t, max - 1)
        while cut.hasSuffix(" ") { cut.removeLast() }
        return cut + "…"
    }

    /// A number as JavaScript writes it in a text: 44, 2.625.
    private static func num(_ d: Double) -> String { d == d.rounded() && abs(d) < 1e15 ? String(Int(d)) : String(d) }

    /// A message's text without its block, and the elements in it.
    static func split(_ text: String) -> (body: String, picks: [Shown]) {
        var found: (at: String.Index, head: String)?
        for h in [head, oldHead] {
            let at: String.Index
            if text.hasPrefix("\(h)\n") { at = text.startIndex }
            else if let r = text.range(of: "\n\(h)\n") { at = text.index(after: r.lowerBound) }
            else { continue }
            if found == nil || at < found!.at { found = (at, h) }
        }
        guard let (at, h) = found else { return (text, []) }
        let rest = String(text[text.index(at, offsetBy: h.count + 1)...])
        let end = rest.range(of: "\n\n\(attached)")
        let block = end.map { String(rest[..<$0.lowerBound]) } ?? rest
        let after = end.map { String(rest[$0.lowerBound...]) } ?? ""
        var picks: [Shown] = []
        for line in block.components(separatedBy: "\n") {
            if let m = line.wholeMatch(of: #/- (?:\[image #(\d+)\]|element): (.*)/#) {
                picks.append(Shown(n: m.1.flatMap { Int($0) } ?? 0, what: String(m.2), source: "", selector: "", url: ""))
                continue
            }
            guard !picks.isEmpty, let kv = line.wholeMatch(of: #/  ([A-Za-z0-9_]+): (.*)/#) else { continue }
            let key = String(kv.1), value = String(kv.2)
            switch key {
            case "selector": picks[picks.count - 1].selector = value
            case "page": picks[picks.count - 1].url = value.components(separatedBy: " · ").last ?? ""
            case "react", "vue", "svelte", "angular":
                picks[picks.count - 1].source = value.firstMatch(of: #/ · (?:written )?at (\S+)/#).map { String($0.1) } ?? ""
            default: break
            }
        }
        var before = String(text[..<at])
        while before.hasSuffix("\n") { before.removeLast() }
        return ((before + after).trimmingCharacters(in: .whitespacesAndNewlines), picks)
    }
}

/// Under the person's text: one row per picked element (its image number, what it is, where it is written), like the
/// web's `PickedList` (web/Chat.tsx).
struct PickedList: View {
    let picks: [PickedBlock.Shown]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(picks.enumerated()), id: \.offset) { _, p in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: "cursorarrow.rays").font(.caption2).foregroundStyle(Palette.inkFaint)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline, spacing: 5) {
                            if p.n > 0 {
                                Badge(tr("image #{n}", ["n": p.n]), size: .sm)
                            }
                            Text(p.what).font(.caption).foregroundStyle(Palette.ink).lineLimit(2).truncationMode(.tail)
                        }
                        if !p.source.isEmpty {
                            Text(p.source).font(.caption2.monospaced()).foregroundStyle(Palette.inkMuted).lineLimit(1).truncationMode(.middle)
                        }
                    }
                }
                .accessibilityElement(children: .combine)
                .contextMenu {
                    if !p.selector.isEmpty { Button { UIPasteboard.general.string = p.selector } label: { Label(tr("Copy selector"), systemImage: "doc.on.doc") } }
                    if !p.source.isEmpty { Button { UIPasteboard.general.string = p.source } label: { Label(tr("Copy source"), systemImage: "chevron.left.forwardslash.chevron.right") } }
                }
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(maxWidth: 320, alignment: .leading)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line))
    }
}
