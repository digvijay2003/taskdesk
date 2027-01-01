import Foundation

/// The local browser's pages load from loopback listeners of the app's node (mesh/meshclient/preview.go, started with
/// `MeshNet.previewFiles` / `previewShare`): the web view asks `http://127.0.0.1:<port>/…` with its own network stack
/// (cache, `Range` for video, WebSockets, form posts) and the listener adds the bearer token and the node's secret that
/// a web view cannot send. This file is the pure part: the addresses of those listeners, the mapping between them and
/// the app's own links (the address bar and Copy link never show a loopback address), and what a listener's error
/// answer says. Tested in PreviewListenersTests.
enum PreviewListeners {
    static let host = "127.0.0.1"
    /// A share listener's first request (preview.go `previewOpenPath`): sets its cookie, then goes on to the page.
    static let openPath = "/__td/open/"

    /// What a listener serves.
    enum Owner: Equatable {
        /// The task's files (`/local-browser/<token>/…`, legacy `/preview/…`).
        case files
        /// One share's page.
        case share(String)
    }

    /// The listeners a web view has asked for so far: their ports. Only these ports load in the preview.
    struct Ports: Equatable {
        var files: Int?
        var shares: [String: Int] = [:]

        var isEmpty: Bool { files == nil && shares.isEmpty }

        /// The listener a loopback address belongs to; nil for anything else (another page, another port).
        func owner(of url: URL) -> Owner? {
            guard url.scheme?.lowercased() == "http", url.host == PreviewListeners.host, let port = url.port else { return nil }
            if port == files { return .files }
            return shares.first { $0.value == port }.map { .share($0.key) }
        }
    }

    /// The path part (before any `?` or `#`) is something the listeners would serve: it starts with one `/`, has no
    /// backslash or control character, and no `.` or `..` segment (also percent-encoded) or encoded slash.
    static func safePath(_ path: String) -> Bool {
        guard path.hasPrefix("/"), !path.hasPrefix("//") else { return false }
        for u in path.unicodeScalars where u.value < 0x20 || u.value == 0x7f || u == "\\" { return false }
        for seg in path.split(separator: "/", omittingEmptySubsequences: false) {
            guard let d = String(seg).removingPercentEncoding else { return false }
            if d == "." || d == ".." || d.contains("/") || d.contains("\\") { return false }
            if d.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) { return false }
        }
        return true
    }

    /// `path` (as the app keeps a link: path, query, fragment) in its three parts.
    static func split(_ link: String) -> (path: String, query: String?, fragment: String?) {
        var rest = Substring(link)
        var fragment: String?
        var query: String?
        if let i = rest.firstIndex(of: "#") { fragment = String(rest[rest.index(after: i)...]); rest = rest[..<i] }
        if let i = rest.firstIndex(of: "?") { query = String(rest[rest.index(after: i)...]); rest = rest[..<i] }
        return (String(rest), query, fragment)
    }

    private static let pathAllowed = CharacterSet.urlPathAllowed.union(CharacterSet(charactersIn: "%"))
    private static let queryAllowed = CharacterSet.urlQueryAllowed.union(CharacterSet(charactersIn: "%"))
    /// Everything but the unreserved characters of RFC 3986: a value inside another address's query.
    private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    private static func valid(_ port: Int) -> Bool { (1 ... 65535).contains(port) }

    private static func address(port: Int, path: String, query: String?, fragment: String?) -> URL? {
        guard valid(port), safePath(path) else { return nil }
        var s = "http://\(host):\(port)" + (path.addingPercentEncoding(withAllowedCharacters: pathAllowed) ?? path)
        if let query { s += "?" + (query.addingPercentEncoding(withAllowedCharacters: queryAllowed) ?? query) }
        if let fragment { s += "#" + (fragment.addingPercentEncoding(withAllowedCharacters: queryAllowed) ?? fragment) }
        return URL(string: s)
    }

    /// The web view's address of a task's file: `link` is `/local-browser/…` (or `/preview/…`) with its query and
    /// fragment. nil for any other path.
    static func fileURL(port: Int, link: String) -> URL? {
        let p = split(link)
        guard p.path.hasPrefix("/local-browser/") || p.path.hasPrefix("/preview/") else { return nil }
        return address(port: port, path: p.path, query: p.query, fragment: p.fragment)
    }

    /// The app's link of a file's address on the files listener (path and query, as on the server); nil for an
    /// address that is not on this port, or a path the listener would not serve.
    static func filePath(of url: URL, port: Int) -> String? {
        guard url.scheme?.lowercased() == "http", url.host == host, url.port == port,
              let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let path = c.percentEncodedPath
        guard path.hasPrefix("/local-browser/") || path.hasPrefix("/preview/"), safePath(path) else { return nil }
        return path + (c.percentEncodedQuery.map { "?" + $0 } ?? "")
    }

    /// A share listener's token as the listener makes it (hex); anything that is not url-safe is refused.
    static func validToken(_ t: String) -> Bool {
        (8 ... 128).contains(t.count) && t.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }

    /// The first address of a share (`/__td/open/<token>?to=<page>`): the listener sets its cookie and redirects to the
    /// page. `page` is the app's link inside the share (path, query, fragment: `/app?x=1#top`); it must be a path
    /// that starts with one `/` and has no backslash, so it can never name another host or leave the share. The
    /// fragment rides on this address (a redirect keeps it).
    static func openURL(port: Int, token: String, page: String) -> URL? {
        guard valid(port), validToken(token) else { return nil }
        let p = split(page.isEmpty ? "/" : page)
        guard safePath(p.path) else { return nil }
        var to = p.path
        if let q = p.query { to += "?" + q }
        guard let escaped = to.addingPercentEncoding(withAllowedCharacters: unreserved) else { return nil }
        var s = "http://\(host):\(port)\(openPath)\(token)?to=\(escaped)"
        if let f = p.fragment { s += "#" + (f.addingPercentEncoding(withAllowedCharacters: queryAllowed) ?? f) }
        return URL(string: s)
    }

    /// A page of a share on its listener's port (`page`: path, query, fragment), for comparing with where the web view is.
    static func pageURL(port: Int, page: String) -> URL? {
        let p = split(page.isEmpty ? "/" : page)
        return address(port: port, path: p.path, query: p.query, fragment: p.fragment)
    }

    /// The page of a share's address (path and query), or nil when the address is not on this share's port.
    static func sharePage(of url: URL, port: Int) -> String? {
        guard url.scheme?.lowercased() == "http", url.host == host, url.port == port,
              let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let path = c.percentEncodedPath.isEmpty ? "/" : c.percentEncodedPath
        guard !path.hasPrefix(openPath) else { return nil }
        return path + (c.percentEncodedQuery.map { "?" + $0 } ?? "")
    }

    /// What the web view does with a navigation.
    enum Policy: Equatable {
        /// One of the listeners, or a page that has nothing to do with the phone's loopback.
        case allow
        /// The phone's own loopback on another port (or another loopback name): nothing of the app is there, and the
        /// preview must not become a way to probe the phone's own services.
        case block
    }

    static func policy(for url: URL, ports: Ports) -> Policy {
        if ports.owner(of: url) != nil { return .allow }
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" || scheme == "ws" || scheme == "wss" else { return .allow }
        guard let h = url.host?.lowercased() else { return .allow }
        return ThisMachine.host(h) ? .block : .allow
    }

    /// Why a main-frame answer of a listener is no page: the node answers 502 with `X-Taskdesk-Net-Error`
    /// (meshclient.go `ErrorHeader`) when it is stopped or cannot reach the server, and the server marks a share that is
    /// gone or whose port nothing listens on with `X-Taskdesk-Share-Error`.
    enum Failure: Equatable {
        /// This device left the network (the node says "removed").
        case removed
        /// The node is stopped, or the server cannot be reached: a page that loads again once the node is back.
        case offline
        case shareGone
        case shareDown

        /// Whether it passes once the node is back (the page reloads by itself then).
        var transient: Bool { self == .offline }

        var text: String {
            switch self {
            case .removed: return APIError.meshRemoved.errorDescription ?? ""
            case .offline: return APIError.offline("").errorDescription ?? ""
            case .shareGone: return tr("This preview link is no longer active")
            case .shareDown: return tr("This page's server is not running")
            }
        }
    }

    static func failure(of r: HTTPURLResponse) -> Failure? {
        if let net = r.value(forHTTPHeaderField: "X-Taskdesk-Net-Error") { return net.lowercased() == "removed" ? .removed : .offline }
        switch r.value(forHTTPHeaderField: "X-Taskdesk-Share-Error") {
        case "not_found": return .shareGone
        case "not_listening": return .shareDown
        default: return nil
        }
    }
}

/// What the preview's web view loads, in the app's own terms (never a loopback address).
enum PreviewTarget: Equatable {
    /// A page on the web, loaded as it is.
    case web(URL)
    /// The old /preview/ addresses, which older versions saved in chats, open too (saved data: read with no end date).
    /// A task's file: `/local-browser/<token>/…` (or legacy `/preview/…`) with its query and fragment.
    case files(String)
    /// A share's page: `page` is a path with query and fragment, starting with `/`.
    case share(id: String, page: String)

    /// The address of a page on the web, as it is (nil for the app's own kinds).
    var webURL: URL? {
        if case let .web(u) = self { return u }
        return nil
    }
}
