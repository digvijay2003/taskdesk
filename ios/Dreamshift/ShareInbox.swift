import Foundation

/// The share target (as Android's share sheet, docs/maintainers/android.md "Attachments"): text, links and files another app shares
/// to Dreamshift go into a new task or one of the person's tasks ("Share to…", SharePicker.swift). The share extension (DreamshiftShare) cannot reach the app's own files, so it
/// leaves each share in a folder of the App Group the two share (`TDShareGroup` in Info.plist, the entitlement
/// `com.apple.security.application-groups`); the app takes it when it opens (taskdesk://share, or the next time it comes
/// to the front) and opens "Share to…" with it. This file is in both targets.
enum ShareInbox {
    struct Manifest: Codable {
        var text: String
        var files: [String]
        var at: Double
    }

    /// The App Group's folder for shares; nil when this build has no App Group (a build without entitlements).
    static var root: URL? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "TDShareGroup") as? String, !group.isEmpty, !group.contains("$("),
              let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
        return base.appendingPathComponent("Shared", isDirectory: true)
    }

    /// A share older than this is dropped instead of opening New task (the person shared it long ago and moved on).
    static let keep: TimeInterval = 24 * 3600

    /// Extension: keeps one share (its text and the files, moved in) and returns its id.
    static func put(text: String, files: [URL], now: Date = Date()) throws -> String {
        guard let root else { throw CocoaError(.fileNoSuchFile) }
        let id = UUID().uuidString
        let dir = root.appendingPathComponent(id, isDirectory: true)
        let fm = FileManager.default
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        var names: [String] = []
        for f in files {
            let name = unique(f.lastPathComponent, in: names)
            try fm.moveItem(at: f, to: dir.appendingPathComponent(name))
            names.append(name)
        }
        let m = Manifest(text: text, files: names, at: now.timeIntervalSince1970 * 1000)
        try JSONEncoder().encode(m).write(to: dir.appendingPathComponent("share.json"), options: .atomic)
        return id
    }

    /// App: the newest share (or the one with this id), its files moved into `into`; every other share, and every one
    /// older than `keep`, is removed. nil when there is none.
    static func take(id: String? = nil, into: URL, now: Date = Date()) -> (text: String, files: [URL])? {
        guard let root else { return nil }
        let fm = FileManager.default
        let dirs = (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        var found: [(dir: URL, m: Manifest)] = []
        for d in dirs {
            if let data = try? Data(contentsOf: d.appendingPathComponent("share.json")), let m = try? JSONDecoder().decode(Manifest.self, from: data),
               now.timeIntervalSince1970 * 1000 - m.at < keep * 1000 {
                found.append((d, m))
            } else if let made = (try? fm.attributesOfItem(atPath: d.path))?[.creationDate] as? Date, now.timeIntervalSince(made) > 600 {
                try? fm.removeItem(at: d)  // half written long ago, or too old
            }
        }
        let pick = found.first { $0.dir.lastPathComponent == id } ?? found.max { $0.m.at < $1.m.at }
        defer { for f in found { try? fm.removeItem(at: f.dir) } }
        guard let pick else { return nil }
        try? fm.createDirectory(at: into, withIntermediateDirectories: true)
        var out: [URL] = []
        for name in pick.m.files {
            let to = into.appendingPathComponent(name)
            try? fm.removeItem(at: to)
            if (try? fm.moveItem(at: pick.dir.appendingPathComponent(name), to: to)) != nil { out.append(to) }
        }
        return (pick.m.text, out)
    }

    /// "photo.jpg", then "photo-2.jpg" when the share already has one of that name.
    static func unique(_ name: String, in taken: [String]) -> String {
        let clean = name.isEmpty ? "file" : name.replacingOccurrences(of: "/", with: "-")
        guard taken.contains(clean) else { return clean }
        let ext = (clean as NSString).pathExtension, stem = (clean as NSString).deletingPathExtension
        var n = 2
        while taken.contains(ext.isEmpty ? "\(stem)-\(n)" : "\(stem)-\(n).\(ext)") { n += 1 }
        return ext.isEmpty ? "\(stem)-\(n)" : "\(stem)-\(n).\(ext)"
    }

    /// What a share puts into the task's text: the shared text and links, one per line, without repeats (Safari shares
    /// a page's link and its title; a link that is already in the text is not added again).
    static func text(_ parts: [String]) -> String {
        var out: [String] = []
        for p in parts.map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }) where !p.isEmpty {
            if out.contains(where: { $0.contains(p) }) { continue }
            out.removeAll { p.contains($0) }
            out.append(p)
        }
        return out.joined(separator: "\n")
    }
}
