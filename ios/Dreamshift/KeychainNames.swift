import Foundation
import LocalAuthentication
import Security

/// The Keychain service names of this app's own items (keys of the Mac guard and the website logins, protected
/// sign-ins). Older builds kept them under another prefix: `migrate()` renames those items in place once at start
/// (SecItemUpdate changes only the service attribute and never reads a secret, so it needs no Face ID), and
/// `names(_:)` lets a lookup still find an item the rename could not move.
enum KeychainNames {
    static let macGuard = "dev.taskdesk.macguard"
    static let vault = "dev.taskdesk.vault"
    static let webLogins = "dev.taskdesk.weblogins"
    /// Create my server on the phone (CreateServer.swift, docs/phone-setup.md): the records the flow asks the app to
    /// keep (`persist`): accounts "pending", "setup" and "created". Never the provider token.
    static let phoneSetup = "dev.taskdesk.phonesetup"

    /// New name → the name builds before it used.
    private static let legacy: [String: String] = [
        macGuard: "ai.linedesk.taskdesk.macguard",
        vault: "ai.linedesk.taskdesk.vault",
        webLogins: "ai.linedesk.taskdesk.logins",
    ]
    private static let doneKey = "keychainNamesMigrated"

    /// The names to look an item up under: the current one first, then the old one.
    static func names(_ service: String) -> [String] { [service] + (legacy[service].map { [$0] } ?? []) }

    /// Renames the old items once. An item that cannot move now (e.g. a new one of the same name exists) stays
    /// readable through names(_:) and is tried again at the next start.
    static func migrate() {
        guard !UserDefaults.standard.bool(forKey: doneKey) else { return }
        var done = true
        for (new, old) in legacy where !rename(from: old, to: new) { done = false }
        if done { UserDefaults.standard.set(true, forKey: doneKey) }
    }

    /// Moves every item of service `from` to `to` by its service attribute alone (no secret is read, so no Face ID).
    /// True when nothing is left under `from`.
    @discardableResult
    static func rename(from: String, to: String) -> Bool {
        let ctx = LAContext()
        ctx.interactionNotAllowed = true
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: from, kSecUseAuthenticationContext as String: ctx]
        let s = SecItemUpdate(q as CFDictionary, [kSecAttrService as String: to] as CFDictionary)
        return s == errSecSuccess || s == errSecItemNotFound
    }

    /// A plain item's data (no Face ID on the item itself), under the current or the old name.
    static func data(_ service: String, account: String) -> Data? {
        for name in names(service) {
            var out: CFTypeRef?
            let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: name, kSecAttrAccount as String: account, kSecReturnData as String: true]
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data { return d }
        }
        return nil
    }

    /// Writes a plain item (no Face ID), this device only, readable after the first unlock (the setup watch goes on
    /// when the app opens again).
    static func set(_ service: String, account: String, data: Data) {
        delete(service, account: account)
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
                                kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        SecItemAdd(q as CFDictionary, nil)
    }

    /// Deletes the item under every name it may have.
    static func delete(_ service: String, account: String) {
        for name in names(service) {
            SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: name, kSecAttrAccount as String: account] as CFDictionary)
        }
    }
}
