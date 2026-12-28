import LocalAuthentication
import SwiftUI

/// The paired computer as an approver of website logins (docs/logins.md): the one pairing on Settings › Your computer
/// (MacView) also covers the computer's logins key; adding that key here lets the computer approve on-request logins
/// too, with its own check (ComputerCheck: Touch ID on a Mac, Windows Hello or the desktop app's confirmation on
/// Windows, the confirmation on Linux). MacView adds it right after the pairing; Settings › Passwords and keys › Your
/// devices shows it as the Website logins row (ComputerLoginsRows), like the web's (web/Mac.tsx `MacLogins` in
/// web/PasswordVaults.tsx).
enum ComputerLogins {
    /// Face ID once: signs the computer's logins key (the one the pairing's code covered, kept here) with the Mac guard
    /// key, opens this iPhone's copy of each on-request token and seals it to the computer's key right here. Only the new
    /// ciphertexts and the signature leave the phone. False: the person cancelled Face ID.
    static func approve(api: API, page: WebLoginsPage, macKey: String, check: String, code: String?) async throws -> Bool {
        let ctx = LAContext()
        let reason = code.map { tr("Let your computer (code {code}) approve website logins too, with {check}", ["code": $0, "check": check]) } ?? tr("Let your paired computer approve website logins too, with {check}", ["check": check])
        ctx.localizedReason = reason
        do {
            try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
        } catch { return false }
        let text = LoginsKey.macKeyText(macKey)
        let signature = try MacGuardKey.sign(text, context: ctx)
        var sealed: [String: Any] = [:]
        for (slug, box) in page.macSeal ?? [:] {
            guard let box, box.kid == LoginsKey.existing().map(LoginsKey.code) else { continue }
            var token = try LoginsKey.open(box, .release, person: page.person, vault: slug, context: ctx)
            let s = try LoginsKey.seal(token, to: macKey, .release, person: page.person, vault: slug)
            token = ""
            sealed[slug] = ["v": s.v, "epk": s.epk, "box": s.box, "kid": s.kid]
        }
        // Linking: this iPhone's own vaults go to the computer too (its keep copies), so both show the same vaults.
        var keep: [String: Any] = [:]
        for (slug, box) in page.macKeep ?? [:] {
            guard let box, box.kid == LoginsKey.existing().map(LoginsKey.code) else { continue }
            var token = try LoginsKey.open(box, .keep, person: page.person, vault: slug, context: ctx)
            let s = try LoginsKey.seal(token, to: macKey, .keep, person: page.person, vault: slug)
            token = ""
            keep[slug] = ["v": s.v, "epk": s.epk, "box": s.box, "kid": s.kid]
        }
        _ = try await api.send("/api/vault/logins/mac/approve", method: "POST", body: ["publicKey": macKey, "text": text, "signature": signature, "sealed": sealed, "keep": keep], timeout: 20)
        return true
    }

    /// How the computer approves (Touch ID, Windows Hello or the desktop app's confirmation), from the logins page.
    static func check(_ g: VaultMac, logins: WebLoginsPage?) -> String {
        let platform = g.platform ?? "mac"
        let c = logins?.computers?.first { ($0.platform ?? "mac") == platform } ?? ((logins?.mac?.platform ?? "mac") == platform ? logins?.mac : nil)
        return ComputerCheck.name(platform, presence: c?.presence)
    }
}

/// Settings › Passwords and keys › Your devices › Website logins: whether the paired computer approves website logins
/// too, and adding it with one Face ID. Only on the phone that approves the computer's requests (the one it paired
/// with); pairing again happens on Settings › Your computer. Rows only: they sit in PwDevicesSection.
struct ComputerLoginsRows: View {
    @EnvironmentObject var store: Store
    let mac: VaultMac
    let logins: WebLoginsPage?
    let reload: () async -> Void
    @State private var busy = false
    @State private var note: (ok: Bool, text: String)?
    private typealias P = SettingsTree.Passwords

    /// This iPhone is the one the computer trusts (MacView's `pairedHere`).
    static func shows(_ g: VaultMac) -> Bool { g.paired && g.phone != nil && g.phone == MacGuardKey.existingPublicKey() }

    var body: some View {
        let added = mac.loginsMac != nil && mac.loginsMac == MacGuardKey.pairedLoginsKey
        LabeledContent(tr(P.websiteLogins)) {
            Text(added ? tr("On") : tr("Off")).foregroundStyle(added ? Color.green : .secondary)
        }
        if let k = MacGuardKey.pairedLoginsKey, mac.loginsMac != k, logins?.macToAdd != nil {
            // The pairing covered the computer's logins key; adding it here needs only Face ID (no other code).
            Button {
                Task { await add(k) }
            } label: {
                Label(tr("Approve website logins on the computer too"), systemImage: "faceid")
            }
            .busy(busy)
        } else if mac.loginsMac == nil, mac.pair2 == true, logins != nil {
            // Paired before 28.11.2026 (that code did not cover the computer's logins key), or the computer was removed:
            // pairing once more covers it.
            NavigationLink { MacView() } label: { Text(tr("Confirm again for website logins on the computer")) }
        }
        if let note {
            Text(note.text).font(.caption).foregroundStyle(note.ok ? Color.green : Color.red)
        }
    }

    private func add(_ key: String) async {
        guard let api = store.api, let page = logins else { return }
        busy = true
        defer { busy = false }
        let check = ComputerLogins.check(mac, logins: logins)
        do {
            guard try await ComputerLogins.approve(api: api, page: page, macKey: key, check: check, code: nil) else { return }
            note = (true, tr("Website logins on request can now be approved on your computer too, with {check}.", ["check": check]))
        } catch { note = (false, error.localizedDescription) }
        await reload()
    }
}
