import SafariServices
import SwiftUI
import UIKit

/// Where a web link opens (Settings › App › Links › Open links in): the default browser (default, as before), Safari's
/// in-app view (SFSafariViewController) over the app with an X at the top to close it again, the server browser's live
/// view (only where the server has one, like the web's), or Ask each time: a small chooser on every tap, as the web's
/// link popup (web/LinkChoice.tsx). The app sets one `openURL` action at its root (`DreamshiftApp`), so every SwiftUI
/// `Link` and every link in a message follows the setting. A link's long press opens it another way once.
enum LinkOpening {
    /// The setting before Ask each time and the server browser: a Bool, In the app. Still read when `whereKey` is not
    /// set, and still written (true only for In the app), so an older build reads the same choice.
    static let key = "linksInApp"
    static let whereKey = "linksOpenIn"
    enum Where: String, CaseIterable { case browser, app, ask, server }

    /// The stored choice (the old Bool when there is none yet).
    static func stored(_ d: UserDefaults = .standard) -> Where {
        if let raw = d.string(forKey: whereKey), let w = Where(rawValue: raw) { return w }
        return d.bool(forKey: key) ? .app : .browser
    }
    static func set(_ w: Where, _ d: UserDefaults = .standard) {
        d.set(w.rawValue, forKey: whereKey)
        d.set(w == .app, forKey: key)
    }
    /// Whether this server has a browser to open links in (the Browser tab's rule).
    @MainActor static var hasServerBrowser: Bool { Store.live?.hasBrowser == true }
    /// What a tap does now: the server browser only where there is one (else the person is asked or it opens in the
    /// browser, as Ask each time without one offers only the phone's two).
    @MainActor static var current: Where {
        let w = stored()
        return w == .server && !hasServerBrowser ? .browser : w
    }
    @MainActor static var inApp: Bool { current == .app }

    /// Only web pages open in the app; mailto:, tel:, taskdesk:// and the like go to the system as before.
    static func isWeb(_ url: URL) -> Bool {
        guard let s = url.scheme?.lowercased() else { return false }
        return s == "https" || s == "http"
    }

    /// The root's `openURL`: a link only the app can open (a share link, a task's files, on the Dreamshift network a page
    /// of the server; NetLinks) in the app's preview (`NetOpen`); else a web page the way the setting says, else the
    /// system's way.
    @MainActor static func handle(_ url: URL) -> OpenURLAction.Result {
        if NetOpen.open(url.absoluteString) { return .handled }
        guard isWeb(url) else { return .systemAction }
        switch current {
        case .browser: return .systemAction
        case .app: return present(url) ? .handled : .systemAction
        case .server: return presentLive(url) ? .handled : .systemAction
        case .ask: return ask(url) ? .handled : .systemAction
        }
    }

    /// Opens the link one way, whatever the setting says (a link's long-press menu, the chooser).
    @MainActor static func open(_ url: URL, as w: Where) {
        if NetOpen.open(url.absoluteString) { return }
        guard isWeb(url) else { UIApplication.shared.open(url); return }
        switch w {
        case .app where present(url): return
        case .server where presentLive(url): return
        case .ask where ask(url): return
        default: UIApplication.shared.open(url)
        }
    }

    /// Ask each time: an action sheet with the places a link can open (the server browser only where there is one).
    @MainActor @discardableResult
    static func ask(_ url: URL) -> Bool {
        guard let top = topController() else { return false }
        let a = UIAlertController(title: tr("Open link"), message: url.host ?? url.absoluteString, preferredStyle: .actionSheet)
        if hasServerBrowser {
            a.addAction(UIAlertAction(title: tr("Server browser"), style: .default) { _ in open(url, as: .server) })
        }
        a.addAction(UIAlertAction(title: tr("In the app"), style: .default) { _ in open(url, as: .app) })
        a.addAction(UIAlertAction(title: tr("In your browser"), style: .default) { _ in open(url, as: .browser) })
        a.addAction(UIAlertAction(title: tr("Cancel"), style: .cancel))
        if let pop = a.popoverPresentationController { // the iPad shows a sheet as a popover
            pop.sourceView = top.view
            pop.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
            pop.permittedArrowDirections = []
        }
        top.present(a, animated: true)
        return true
    }

    /// The server browser's live view on this page, full screen above whatever is on screen.
    @MainActor @discardableResult
    static func presentLive(_ url: URL) -> Bool {
        guard hasServerBrowser, let api = Store.live?.api, let top = topController() else { return false }
        let host = UIHostingController(rootView: AnyView(EmptyView()))
        host.rootView = AnyView(
            LiveBrowserView(api: api, url: url.absoluteString, onClose: { [weak host] in host?.dismiss(animated: true) })
                .tint(Palette.ink)
                .environment(\.locale, L10n.shared.locale)
        )
        host.modalPresentationStyle = .fullScreen
        top.present(host, animated: true)
        return true
    }

    /// Shows the page in Safari's in-app view above whatever is on screen (also over a sheet such as Settings).
    /// False when there is nothing to present from; the caller then opens the default browser.
    @MainActor @discardableResult
    static func present(_ url: URL) -> Bool {
        guard let top = topController() else { return false }
        let c = SFSafariViewController(url: url)
        c.dismissButtonStyle = .close
        c.modalPresentationStyle = .pageSheet // swipe down closes it too
        top.present(c, animated: true)
        return true
    }

    @MainActor static func topController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
        var top = window?.rootViewController
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }
}

/// The long-press menu of a link: open it another way than the setting, or copy it.
struct LinkMenu: View {
    let url: URL
    @AppStorage(LinkOpening.whereKey) private var stored = ""

    var body: some View {
        // A share link or a page of the server: only the app opens it, never a browser.
        if NetOpen.kind(url.absoluteString) != .web {
            Button { LinkOpening.open(url, as: .app) } label: { Label(tr("Open in the app"), systemImage: "rectangle.on.rectangle") }
        } else if LinkOpening.isWeb(url) {
            let now = LinkOpening.current
            if now != .app { Button { LinkOpening.open(url, as: .app) } label: { Label(tr("Open in the app"), systemImage: "rectangle.on.rectangle") } }
            if now != .browser { Button { LinkOpening.open(url, as: .browser) } label: { Label(tr("Open in browser"), systemImage: "globe") } }
            if now != .server, LinkOpening.hasServerBrowser { Button { LinkOpening.open(url, as: .server) } label: { Label(tr("Open in the server browser"), systemImage: "server.rack") } }
        }
        Button { UIPasteboard.general.url = url } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
    }
}
