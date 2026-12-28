import CryptoKit
import Foundation
import Security

/// One saved server of this phone (Settings › Environments › Connection › Your servers, the quick switch in the task list). `id` is the phone's
/// own key of it: "net:<control host>" for one on the Dreamshift network, `serverKey("phone://host:port")` for the demo
/// (and an older build's pairing straight to a host, which no longer loads: `Pairing.isOld`). `host` is the network's
/// control host: what the switcher shows when there is no name. The token and the Dreamshift network's join key live
/// in the Keychain under the same id (`Pairing.writeToken`, `MeshNet.saveKey`).
struct SavedServer: Codable, Equatable, Identifiable {
    var id: String
    var name: String
    var host: String
    var port: Int = 5272
    var mesh: MeshServer? = nil
}

/// The saved servers: one list in the order they were added, one current entry. The rules (`key`, `upsert`, `remove`,
/// `labels`) are web/servers.ts's, with the same cases (web/servers.cases.json, ServersTests); the desktop app and
/// Android run them too. Kept in UserDefaults ("servers", "currentServer"); the current one is also written to the
/// older keys "host", "port" and "mesh", which NetLinks and MeshNet read.
enum Servers {
    static let listKey = "servers"
    static let currentKey = "currentServer"

    // MARK: Rules (web/servers.ts)

    private static let defaultPort = ["https:": "443", "http:": "80"]

    /// A server's key from its address: lowercase, no path, no default port; an address without a scheme is https.
    static func key(_ address: String) -> String {
        var s = address.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*://"#, options: .regularExpression) == nil { s = "https://" + s }
        guard let m = s.firstMatch(of: #/^([a-zA-Z][a-zA-Z0-9+.\-]*:)\/\/([^\/?#]*)/#) else { return s.lowercased() }
        let scheme = String(m.1).lowercased()
        var host = String(m.2).lowercased()
        if let p = host.firstMatch(of: #/:(\d+)$/#), defaultPort[scheme] == String(p.1) {
            host = String(host.dropLast(p.1.count + 1))
        }
        return "\(scheme)//\(host)"
    }

    /// Adds a server at the end, or updates a known one in its place (an empty name keeps the old name).
    static func upsert(_ list: [SavedServer], _ add: SavedServer) -> [SavedServer] {
        guard let i = list.firstIndex(where: { $0.id == add.id }) else { return list + [add] }
        var next = list
        var s = add
        if s.name.isEmpty { s.name = list[i].name }
        next[i] = s
        return next
    }

    /// Removes a server; when it was the current one, the next becomes current (or the one before, or none).
    static func remove(_ ids: [String], current: String?, id: String) -> (list: [String], current: String?) {
        guard let i = ids.firstIndex(of: id) else { return (ids, current) }
        var next = ids
        next.remove(at: i)
        if current != id { return (next, current) }
        let pick: String? = i < next.count ? next[i] : i > 0 ? next[i - 1] : nil
        return (next, pick)
    }

    /// What the switcher shows: the name, the host when there is none, and the host after a name two servers share.
    static func labels(_ list: [SavedServer]) -> [String] {
        var count: [String: Int] = [:]
        for s in list where !s.name.isEmpty { count[s.name, default: 0] += 1 }
        return list.map { s in s.name.isEmpty ? s.host : (count[s.name] ?? 0) > 1 ? "\(s.name) (\(s.host))" : s.name }
    }

    // MARK: Storage

    static var all: [SavedServer] {
        UserDefaults.standard.data(forKey: listKey).flatMap { try? JSONDecoder().decode([SavedServer].self, from: $0) } ?? []
    }

    static var currentId: String? { UserDefaults.standard.string(forKey: currentKey) }

    static var current: SavedServer? {
        guard let id = currentId else { return nil }
        return all.first { $0.id == id }
    }

    static func save(_ list: [SavedServer]) {
        if let data = try? JSONEncoder().encode(list) { UserDefaults.standard.set(data, forKey: listKey) }
        PushBadges.setKnown(list.map(\.id))  // the notification extension drops pushes of other servers
    }

    /// Makes `id` the current server (nil: none) and writes it to the older keys the rest of the app reads.
    static func setCurrent(_ id: String?) {
        let d = UserDefaults.standard
        guard let id, let s = all.first(where: { $0.id == id }) else {
            d.removeObject(forKey: currentKey)
            d.removeObject(forKey: "host")
            d.removeObject(forKey: "port")
            d.removeObject(forKey: "mesh")
            return
        }
        d.set(id, forKey: currentKey)
        d.set(s.mesh?.targetHost ?? s.host, forKey: "host")
        d.set(s.mesh?.targetPort ?? s.port, forKey: "port")
        if let m = s.mesh, let data = try? JSONEncoder().encode(m) { d.set(data, forKey: "mesh") } else { d.removeObject(forKey: "mesh") }
    }

    /// Names a saved server with the name the server gives itself (GET /api/me `hub`), so the switcher shows
    /// "Janik's server" instead of its host. Returns whether the list changed.
    @discardableResult
    static func rename(_ id: String, to name: String) -> Bool {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        var list = all
        guard !name.isEmpty, let i = list.firstIndex(where: { $0.id == id }), list[i].name != name, list[i].name != "Demo" else { return false }
        list[i].name = name
        save(list)
        return true
    }

    /// Takes the server out of the list with its token and join key, and moves "current" by `remove`'s rule.
    /// Returns the new current id (nil: none left, or none was current).
    @discardableResult
    static func drop(_ id: String) -> String? {
        let list = all
        let r = remove(list.map(\.id), current: currentId, id: id)
        save(list.filter { $0.id != id })
        Pairing.deleteToken(account: id)
        setCurrent(r.current)
        return r.current
    }

    /// Once: the single pairing of older builds ("host", "port", "mesh" and one Keychain item without an account)
    /// becomes the first saved server, its token and join key moved to the account = its id, so nobody has to pair again.
    static func migrate() {
        let d = UserDefaults.standard
        guard d.object(forKey: listKey) == nil else { return }
        guard let host = d.string(forKey: "host"), !host.isEmpty else { save([]); return }
        let port = d.integer(forKey: "port") == 0 ? 5272 : d.integer(forKey: "port")
        let mesh = d.data(forKey: "mesh").flatMap { try? JSONDecoder().decode(MeshServer.self, from: $0) }
        let p = Pairing(host: host, port: port, token: "", mesh: mesh)
        Pairing.adoptLegacyToken(account: p.id)
        // The token cannot be read now (the Keychain before the first unlock): everything stays as it is and the next
        // start tries again, so nobody has to pair again.
        guard Pairing.readToken(account: p.id) != nil else { return }
        if let mesh { MeshNet.adoptLegacyKey(for: mesh) }
        save([p.entry(name: "")])
        d.set(p.id, forKey: currentKey)
    }
}

/// What the app keeps per server on this iPhone, the same parts as Android's ServerFiles: reply drafts and quotes, card
/// drafts, to-do and Bot folds, previews seen, the Mac guard's settings, Protected's item-vault and known-list files and
/// its protected sign-ins (VaultKeychain). Only the current server's are in their usual place: a switch moves them into
/// Application Support/servers/<hash> (the sign-ins into a Keychain service of that server) and brings the next server's
/// back, so nothing of one server shows on another; removing a server deletes them. The chats and the list are not kept
/// per server (they go at every switch: ChatCache, ListCache); outbox items and waiting password saves carry their
/// server (`sid`) and go by it (Store.removeServer).
enum ServerFiles {
    static let keys: Set<String> = ["todoFoldedBuckets", "todoGroupBy", "botFoldedFolders", "botRunningOpen", "previewSeenSince", "macGuardLoginsKey", "macGuardWindow"]
    static let prefixes = ["draft.", "quote.", "carddraft.", "botFolders:", "botOrder:", "previewSeen."]
    static let files = ["item-vaults.json", "logins-known.json"]

    private static var support: URL { FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0] }
    private static var root: URL { support.appendingPathComponent("servers", isDirectory: true) }
    private static func hash(_ id: String) -> String { String(SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined().prefix(32)) }
    private static func dir(_ id: String) -> URL { root.appendingPathComponent(hash(id), isDirectory: true) }
    private static func vaultService(_ id: String) -> String { KeychainNames.vault + "." + hash(id) }
    private static func mine(_ key: String) -> Bool { keys.contains(key) || prefixes.contains { key.hasPrefix($0) } }

    private static let liveKey = "serverFilesLive"
    /// Whose state is in the usual place now, kept across starts (before the first switch after this update: the current
    /// server's); nil after the last server went. A late write for another server (a reply that failed after a switch)
    /// goes into that server's kept state, never the live one (`keep`).
    static var live: String? {
        get { UserDefaults.standard.string(forKey: liveKey).map { $0.isEmpty ? nil : $0 } ?? Servers.currentId }
        set { UserDefaults.standard.set(newValue ?? "", forKey: liveKey) }
    }

    /// At start (Store.init): the current server changed without the app's switch (a notification's open while no app
    /// ran, Push.switchTo), so the state in place is the one before's: it goes aside and the current one's comes back.
    static func started(on p: Pairing?) {
        // The first start after this update: the state in place is the current server's (written down before anything
        // changes the current server).
        if UserDefaults.standard.object(forKey: liveKey) == nil { live = Servers.currentId }
        guard let p, let l = live, l != p.id else { return }
        let moved = stash(l)
        if !p.isDemo { restore(p.id, vault: moved) }
        live = p.id
    }

    /// The current server's state goes into its own folder (a switch away from it). False when its protected sign-ins
    /// could not move (a locked phone): the next server's then stay in their own place (`restore`), so none mix.
    @discardableResult
    static func stash(_ id: String) -> Bool {
        let fm = FileManager.default, d = dir(id), defaults = UserDefaults.standard
        try? fm.removeItem(at: d)
        try? fm.createDirectory(at: d, withIntermediateDirectories: true)
        var noBackup = URLResourceValues()
        noBackup.isExcludedFromBackup = true
        var folder = root
        try? folder.setResourceValues(noBackup)
        let kept = defaults.dictionaryRepresentation().filter { mine($0.key) }
        // The settings leave their place only once they are written down.
        if write(kept, id) { for k in kept.keys { defaults.removeObject(forKey: k) } }
        for f in files { move(support.appendingPathComponent(f), to: d.appendingPathComponent(f)) }
        let moved = KeychainNames.rename(from: KeychainNames.vault, to: vaultService(id))
        live = nil
        return moved
    }

    /// The server's state comes back (none kept: it starts empty).
    static func restore(_ id: String, vault: Bool = true) {
        // Nothing of the server before stays in the usual place (as Android's restore), also when this one kept nothing.
        clearLive(vault: false)
        let d = dir(id)
        guard let kept = read(id) else { return }
        for (k, v) in kept { UserDefaults.standard.set(v, forKey: k) }
        for f in files { move(d.appendingPathComponent(f), to: support.appendingPathComponent(f)) }
        // Sign-ins that could not move back (a locked phone) keep their folder, so drop and dropAll still find them.
        if vault && KeychainNames.rename(from: vaultService(id), to: KeychainNames.vault) { try? FileManager.default.removeItem(at: d) }
        else { try? FileManager.default.removeItem(at: d.appendingPathComponent("defaults.plist")) }
    }

    /// The app moves from `old` to `next` (Store.connect): the demo's state is not kept.
    static func switched(from old: Pairing?, to next: Pairing) {
        // The demo keeps no sign-ins: leaving it clears its settings and files, never the Keychain (after an update the
        // real servers' sign-ins are still there).
        var moved = true
        if let old { if old.isDemo { clearLive(vault: false) } else { moved = stash(old.id) } }
        // No server loaded (its sign-in was unreadable at start), but a server's state still in place: the same one stays,
        // another one's goes aside first.
        else if let l = live { if l == next.id { return }; moved = stash(l) }
        if !next.isDemo { restore(next.id, vault: moved) }
        live = next.id
    }

    /// What the current server left in the usual places goes (the demo's, or the last server's).
    static func clearLive(vault: Bool = true) {
        let defaults = UserDefaults.standard
        for k in defaults.dictionaryRepresentation().keys where mine(k) { defaults.removeObject(forKey: k) }
        for f in files { try? FileManager.default.removeItem(at: support.appendingPathComponent(f)) }
        if vault { for name in KeychainNames.names(KeychainNames.vault) { deleteVault(name) }; live = nil }
    }

    /// A kept setting of server `id` (nil: none, or the server is not kept).
    static func kept(_ id: String, _ key: String) -> Any? { read(id)?[key] }

    /// Sets a kept setting of server `id` (nil removes it); nothing when the server is no longer kept (it was removed).
    static func keep(_ id: String, _ key: String, _ value: Any?) {
        guard var all = read(id) else { return }
        all[key] = value
        write(all, id)
    }

    private static func read(_ id: String) -> [String: Any]? {
        guard FileManager.default.fileExists(atPath: dir(id).path) else { return nil }
        guard let data = try? Data(contentsOf: dir(id).appendingPathComponent("defaults.plist")) else { return [:] }
        return (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] ?? [:]
    }

    @discardableResult
    private static func write(_ all: [String: Any], _ id: String) -> Bool {
        guard let data = try? PropertyListSerialization.data(fromPropertyList: all, format: .binary, options: 0) else { return false }
        return (try? data.write(to: dir(id).appendingPathComponent("defaults.plist"))) != nil
    }

    /// A removed server's kept state.
    static func drop(_ id: String) {
        try? FileManager.default.removeItem(at: dir(id))
        deleteVault(vaultService(id))
    }

    /// Every server's kept state (the last server went).
    static func dropAll() {
        for d in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] { deleteVault(KeychainNames.vault + "." + d) }
        try? FileManager.default.removeItem(at: root)
    }

    private static func move(_ from: URL, to: URL) {
        let fm = FileManager.default
        guard fm.fileExists(atPath: from.path) else { return }
        try? fm.removeItem(at: to)
        try? fm.moveItem(at: from, to: to)
    }

    private static func deleteVault(_ service: String) {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service] as CFDictionary)
    }
}

extension MeshServer {
    /// The phone's key of a server on the Dreamshift network (web/servers.cases.json: "net:<control host>").
    var serverId: String { "net:\(controlHost)" }
}

extension Pairing {
    /// This pairing's key in the saved list.
    var id: String {
        if let mesh { return mesh.serverId }
        return Servers.key("phone://\(host):\(port)")
    }

    /// Its entry for the list. `host`: the network's control host (its address there is in `mesh`), or the demo's.
    func entry(name: String) -> SavedServer {
        SavedServer(id: id, name: isDemo ? "Demo" : name, host: mesh?.controlHost ?? host, port: port, mesh: mesh)
    }
}
