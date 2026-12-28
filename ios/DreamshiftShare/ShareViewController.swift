import UIKit
import UniformTypeIdentifiers

/// The share sheet's Dreamshift: takes the shared text, links and files, leaves them in the App Group (ShareInbox.swift)
/// and opens the app on "Share to…" with them (taskdesk://share?id=…: New task or one of my tasks, SharePicker.swift). When the system does not let it open the app, the
/// app takes the share the next time it comes to the front.
final class ShareViewController: UIViewController {
    private let label = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        label.text = tr("Adding to Dreamshift…")
        label.textAlignment = .center
        label.numberOfLines = 0
        label.font = .preferredFont(forTextStyle: .body)
        let stack = UIStackView(arrangedSubviews: [spinner, label])
        stack.axis = .vertical
        stack.spacing = 12
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        // Both sides pinned: with only a leading minimum the label's width was free, and while the sheet animated in
        // it could collapse to a few points, one letter per line.
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor, constant: 8),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor, constant: -8),
            label.widthAnchor.constraint(equalTo: stack.widthAnchor),
        ])
        spinner.startAnimating()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { await run() }
    }

    @MainActor private func run() async {
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        var texts: [String] = []
        var files: [URL] = []
        for item in items {
            if let t = item.attributedContentText?.string { texts.append(t) }
            for p in item.attachments ?? [] {
                switch await Self.read(p, into: tmp) {
                case .text(let s): texts.append(s)
                case .file(let u): files.append(u)
                case .none: break
                }
            }
        }
        let text = ShareInbox.text(texts)
        guard !text.isEmpty || !files.isEmpty else { return finish(tr("Nothing to add here.")) }
        let id: String
        do { id = try ShareInbox.put(text: text, files: files) } catch {
            return finish(tr("Dreamshift could not keep this share (this build has no shared folder for it)."))
        }
        if open(URL(string: "taskdesk://share?id=\(id)")!) {
            extensionContext?.completeRequest(returningItems: nil)
        } else {
            finish(tr("Added. Open Dreamshift to pick a chat for it."))
        }
    }

    /// Says how it went for a moment, then closes the sheet.
    private func finish(_ text: String) {
        spinner.stopAnimating()
        spinner.isHidden = true
        label.text = text
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }
    }

    private enum Part { case text(String), file(URL) }

    /// One shared item: a file (an image, a video, a PDF, any document) is copied into `dir`; a web link and plain text
    /// become text.
    private static func read(_ p: NSItemProvider, into dir: URL) async -> Part? {
        let types = p.registeredTypeIdentifiers.compactMap { UTType($0) }
        let isWebLink = { (t: UTType) in t.conforms(to: .url) && !t.conforms(to: .fileURL) }
        let fileType = types.first { !$0.conforms(to: .url) && !$0.conforms(to: .text) && ($0.conforms(to: .data) || $0.conforms(to: .content)) }
        if let fileType, let u = await copy(p, type: fileType, into: dir) { return .file(u) }
        if types.contains(where: { $0.conforms(to: .fileURL) }),
           let u = await load(p, UTType.fileURL) as? URL, let c = copyFile(u, name: u.lastPathComponent, into: dir) { return .file(c) }
        if let t = types.first(where: isWebLink) {
            if let u = await load(p, t) as? URL { return .text(u.absoluteString) }
            if let s = await load(p, t) as? String { return .text(s) }
        }
        if let t = types.first(where: { $0.conforms(to: .text) }) {
            // A text file shared from Files: its contents is text, but keep it as a file when it has a name.
            let v = await load(p, t)
            if let s = v as? String { return .text(s) }
            if let a = v as? NSAttributedString { return .text(a.string) }
            if let d = v as? Data, let s = String(data: d, encoding: .utf8) { return .text(s) }
            if let u = v as? URL, u.isFileURL, let c = copyFile(u, name: u.lastPathComponent, into: dir) { return .file(c) }
        }
        return nil
    }

    private static func load(_ p: NSItemProvider, _ t: UTType) async -> NSSecureCoding? {
        await withCheckedContinuation { c in
            p.loadItem(forTypeIdentifier: t.identifier, options: nil) { v, _ in c.resume(returning: v) }
        }
    }

    /// The item's own file, copied while the handler runs (the system removes it after).
    private static func copy(_ p: NSItemProvider, type t: UTType, into dir: URL) async -> URL? {
        let suggested = p.suggestedName
        return await withCheckedContinuation { c in
            p.loadFileRepresentation(forTypeIdentifier: t.identifier) { url, _ in
                guard let url else { return c.resume(returning: nil) }
                var name = suggested ?? url.deletingPathExtension().lastPathComponent
                if (name as NSString).pathExtension.isEmpty {
                    let ext = url.pathExtension.isEmpty ? (t.preferredFilenameExtension ?? "") : url.pathExtension
                    if !ext.isEmpty { name += "." + ext }
                }
                c.resume(returning: copyFile(url, name: name, into: dir))
            }
        }
    }

    private static func copyFile(_ from: URL, name: String, into dir: URL) -> URL? {
        let scoped = from.startAccessingSecurityScopedResource()
        defer { if scoped { from.stopAccessingSecurityScopedResource() } }
        let taken = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        let to = dir.appendingPathComponent(ShareInbox.unique(name, in: taken))
        do { try FileManager.default.copyItem(at: from, to: to); return to } catch { return nil }
    }

    /// Opens the app. An extension has no UIApplication.shared; the application object in the responder chain still
    /// opens a URL (called by its selector, since the method is marked unavailable in extensions).
    private func open(_ url: URL) -> Bool {
        typealias OpenFn = @convention(c) (NSObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
        let sel = NSSelectorFromString("openURL:options:completionHandler:") // i18n-ignore: a selector
        var r: UIResponder? = self
        while let x = r {
            if let app = x as? UIApplication, app.responds(to: sel) {
                let f = unsafeBitCast(app.method(for: sel), to: OpenFn.self)
                f(app, sel, url as NSURL, NSDictionary(), nil)
                return true
            }
            r = x.next
        }
        return false
    }
}
