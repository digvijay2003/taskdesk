import SafariServices
import SwiftUI
import UIKit

/// Where a web link opens (Settings › Behavior › Open links): the default browser (default, as before) or Safari's in-app view
/// (SFSafariViewController) over the app, with an X at the top to close it again, as in social media apps.
/// The app sets one `openURL` action at its root (`TaskdeskApp`), so every SwiftUI `Link` and every link in a
/// message follows the setting. A link chip's long press opens it the other way once.
enum LinkOpening {
    static let key = "linksInApp"
    static var inApp: Bool { UserDefaults.standard.bool(forKey: key) }

    /// Only web pages open in the app; mailto:, tel:, taskdesk:// and the like go to the system as before.
    static func isWeb(_ url: URL) -> Bool {
        guard let s = url.scheme?.lowercased() else { return false }
        return s == "https" || s == "http"
    }

    /// The root's `openURL`: a link only the app can open (a share link, a task's files, on the Taskdesk network a page
    /// of the server; NetLinks) in the app's preview (`NetOpen`); else in the app when that is set and the link is a web
    /// page, else the system's way.
    @MainActor static func handle(_ url: URL) -> OpenURLAction.Result {
        if NetOpen.open(url.absoluteString) { return .handled }
        guard inApp, isWeb(url), present(url) else { return .systemAction }
        return .handled
    }

    /// Opens the link one way, whatever the setting says (a link chip's menu).
    @MainActor static func open(_ url: URL, inApp: Bool) {
        if NetOpen.open(url.absoluteString) { return }
        if inApp, isWeb(url), present(url) { return }
        UIApplication.shared.open(url)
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

/// The long-press menu of a link: open it the other way than the setting, or copy it.
struct LinkMenu: View {
    let url: URL
    @AppStorage(LinkOpening.key) private var inApp = false

    var body: some View {
        // A share link or a page of the server: only the app opens it, never a browser.
        if NetOpen.kind(url.absoluteString) != .web {
            Button { LinkOpening.open(url, inApp: true) } label: { Label(tr("Open in the app"), systemImage: "rectangle.on.rectangle") }
        } else if LinkOpening.isWeb(url) {
            if inApp {
                Button { LinkOpening.open(url, inApp: false) } label: { Label(tr("Open in browser"), systemImage: "globe") }
                Button { LinkOpening.open(url, inApp: true) } label: { Label(tr("Open in the app"), systemImage: "rectangle.on.rectangle") }
            } else {
                Button { LinkOpening.open(url, inApp: true) } label: { Label(tr("Open in the app"), systemImage: "rectangle.on.rectangle") }
                Button { LinkOpening.open(url, inApp: false) } label: { Label(tr("Open in browser"), systemImage: "globe") }
            }
        }
        Button { UIPasteboard.general.url = url } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
    }
}
