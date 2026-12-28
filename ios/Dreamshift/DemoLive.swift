import UIKit

/// The demo's server browser ("Try the demo", Demo.swift): two sample tabs with pictures from the app
/// (`demo-live-*.jpg`, the same as Android's DemoLive.kt, made from the pages in android/demo-live), so the live view
/// can be tried and reviewed without a Dreamshift. Tabs, the address bar, Back and Reload answer as on a real one; taps
/// on the sign-in page's fields bring up the keyboard. Nothing leaves the phone.
@MainActor
final class DemoLive {
    struct Page { var url: String; var title: String; var picture: String }
    private final class Tab { let id: String; var history: [Page]; init(_ id: String, _ p: Page) { self.id = id; history = [p] }; var page: Page { history.last! } }

    static let signIn = "https://stats.example.com"
    static let docs = "https://docs.example.com/guides/getting-started"
    /// The pictures are 412 × 700 CSS pixels.
    static let size = CGSize(width: 412, height: 700)

    private var tabs = [Tab("d1", DemoLive.page(DemoLive.signIn)), Tab("d2", DemoLive.page(DemoLive.docs))]
    private var active = "d1"
    private var paused = false
    private var n = 2
    private let onState: (LiveState) -> Void
    private let onFrame: (UIImage) -> Void
    private let onFocus: (LiveFocus) -> Void

    init(startURL: String?, onState: @escaping (LiveState) -> Void, onFrame: @escaping (UIImage) -> Void, onFocus: @escaping (LiveFocus) -> Void) {
        self.onState = onState
        self.onFrame = onFrame
        self.onFocus = onFocus
        // Like web/tabpick.ts: a tab already on that address is shown, else a new one opens.
        if let startURL {
            let p = Self.page(startURL)
            if let open = tabs.first(where: { $0.page.url == p.url }) { active = open.id } else { n += 1; tabs.append(Tab("d\(n)", p)); active = "d\(n)" }
        }
    }

    func show() {
        guard let t = tabs.first(where: { $0.id == active }) else { return }
        onState(LiveState(running: true, tabs: tabs.map { LiveTab(id: $0.id, url: $0.page.url, title: $0.page.title) }, active: active,
                          url: t.page.url, title: t.page.title, agent: false, paused: paused, manualPause: paused, fileChooser: nil))
        if let img = UIImage(named: "demo-live-\(t.page.picture).jpg") { onFrame(img) }
    }

    func input(_ m: [String: Any]) {
        guard let tab = tabs.first(where: { $0.id == active }) else { return }
        switch m["t"] as? String {
        case "nav": tab.history.append(Self.page(m["url"] as? String ?? "")); show()
        case "back": if tab.history.count > 1 { tab.history.removeLast() }; show()
        case "reload", "viewport", "size", "fit": show()
        case "tab": if let id = m["id"] as? String, tabs.contains(where: { $0.id == id }) { active = id }; show()
        case "newtab": n += 1; tabs.append(Tab("d\(n)", Self.page(m["url"] as? String ?? "about:blank"))); active = "d\(n)"; show()
        case "closetab":
            if tabs.count > 1 {
                tabs.removeAll { $0.id == m["id"] as? String }
                if !tabs.contains(where: { $0.id == active }) { active = tabs.last!.id }
            }
            show()
        case "pause": paused = m["on"] as? Bool ?? false; show()
        case "touch":
            guard m["type"] as? String == "touchStart" else { return }
            let y = ((m["points"] as? [[String: Any]])?.first?["y"] as? Double) ?? 0
            // The sign-in picture's two fields lie between 225 and 355 CSS px from the top.
            onFocus(LiveFocus(editable: tab.page.picture == "signin" && (225...355).contains(y), kind: y < 290 ? "email" : "password", frame: false))
        default: break
        }
    }

    static func page(_ url: String) -> Page {
        if url.contains("stats.example.com") { return Page(url: url, title: "Sign in · Analytics", picture: "signin") } // i18n-ignore: a sample page's title
        if url.contains("docs.example.com") { return Page(url: url, title: "Getting started · Docs", picture: "docs") } // i18n-ignore: a sample page's title
        if url.contains("bank.example") { return Page(url: url, title: "Verify your ID · Northbank", picture: "identity") } // i18n-ignore: a sample page's title
        if url.isEmpty || url == "about:blank" { return Page(url: "about:blank", title: "New tab", picture: "blank") } // i18n-ignore: a sample page's title
        let full = url.contains("://") ? url : "https://" + url
        return Page(url: full, title: String(full.split(separator: "/").dropFirst().first ?? Substring(full)), picture: "blank")
    }
}
