import AuthenticationServices
import Combine
import CryptoKit
import LocalAuthentication
import Security
import SwiftUI

/// Connectors that ask you (server/vault.ts): a task asks for one; this screen shows the request, and "Approve" with
/// Face ID lets that task use it. Every tool call is listed, and "End now" stops it at once. Google and Microsoft
/// accounts are signed in on the server now (Taskdesk › Connectors); an account whose sign-in an older version kept on
/// this phone still mints its access here until PHONE_ACCOUNTS_UNTIL in server/vault.ts (2027-06-30), and its row says
/// to sign it in again on the server. Nothing new is added here.
struct VaultView: View {
    @EnvironmentObject var store: Store
    @State private var page: VaultPage?
    /// Website logins from 1Password (WebLogins.swift), when the server has them.
    @State private var logins: WebLoginsPage?
    @State private var error: String?
    @State private var busy: String?
    @State private var note: (ok: Bool, text: String)?
    @State private var confirmRemove: VaultAccount?
    /// A load is under way: the 3-second poll skips its turn instead of piling up requests behind a slow one.
    @State private var loading = false
    /// Reload only while this page is on screen: under Passwords (pushed from here) the 3 s reload kept re-drawing
    /// the navigation stack the person was tapping in.
    @State private var onScreen = false

    var body: some View {
        List {
            if let note {
                Section { Label(note.text, systemImage: note.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill").foregroundStyle(note.ok ? Color.green : Color.red).font(.subheadline) }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red).font(.subheadline) }
            }
            if let page {
                let open = page.grants.filter { $0.state == "pending" }
                if !open.isEmpty {
                    Section(tr("Asks for access")) {
                        ForEach(open) { g in requestRow(g, page) }
                    }
                }
                let active = page.grants.filter { $0.state == "active" }
                if !active.isEmpty {
                    Section(tr("Account access now")) {
                        ForEach(active) { g in activeRow(g, page) }
                    }
                }
                SMSSections(requests: page.sms ?? [], reload: { await load(quiet: true) })
                PasswordVaultsLink()
                if let logins { WebLoginsSections(page: logins, reload: { await load(quiet: true) }) }
                Section {
                    if page.accounts.isEmpty { Text(tr("None yet")).foregroundStyle(.secondary) }
                    ForEach(page.accounts) { a in
                        HStack {
                            let ok = a.isServerConnector || (VaultKeychain.has(a) && a.connector != nil)
                            Image(systemName: ok ? "lock.fill" : "lock.slash").foregroundStyle(ok ? Color.green : Color.red)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(a.connector ?? a.email).font(.subheadline.weight(.medium))
                                Text(accountLine(a)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .swipeActions { if !a.isServerConnector { Button(tr("Remove"), role: .destructive) { confirmRemove = a } } }
                    }
                } header: { Text(tr("Connectors that ask you")) } footer: {
                    Text(tr("Connectors at the level “Asks you”: every task needs your approval here first ({biometry}). Add Google, Microsoft and the others in Taskdesk › Connectors; their sign-in stays on the server.", ["biometry": Biometry.name]))
                }
                let past = page.grants.filter { $0.state != "pending" && $0.state != "active" }.prefix(10)
                if !past.isEmpty {
                    Section(tr("Earlier")) { ForEach(Array(past)) { g in pastRow(g, page) } }
                }
            } else {
                Section { ProgressView() }
            }
        }
        .navigationTitle(tr("Protected"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        // Reads again every 3 s while the page is open: a loop in .task (ends with the page), not a Timer.publish kept in
        // the view, which started over each time the parent drew it again.
        .task {
            await load()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                if onScreen && !loading { await load(quiet: true) }
            }
        }
        .onAppear { onScreen = true }
        .onDisappear { onScreen = false }
        .confirmationDialog(tr("Remove {name}?", ["name": confirmRemove?.email ?? ""]), isPresented: Binding(get: { confirmRemove != nil }, set: { if !$0 { confirmRemove = nil } }), titleVisibility: .visible) {
            Button(tr("Remove"), role: .destructive) { if let a = confirmRemove { Task { await remove(a) } } }
        } message: { Text(tr("The sign-in is deleted from this phone and agents can no longer ask for it. To revoke it at the provider too, remove Taskdesk in the account's app permissions.")) }
    }


    private func accountLine(_ a: VaultAccount) -> String {
        // A connector whose key or sign-in stays on the server: only the approval happens here.
        if a.isServerConnector { return tr("Key or sign-in on the server · asks you here") }
        // Its sign-in on this phone works until 2027-06-30 (server/vault.ts PHONE_ACCOUNTS_UNTIL); then only the server's.
        // One without a connector (from before connector names) has no row in Connectors to move it from.
        return a.connector == nil ? a.email : "\(a.email) · " + tr("sign in again on the server: Taskdesk › Connectors")
    }

    // MARK: - Rows

    private func requestRow(_ g: VaultGrant, _ page: VaultPage) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(page.name(g.account)).font(.subheadline.weight(.semibold))
                Spacer()
                Text(g.mode == "write" ? tr("READ AND WRITE") : tr("read only")).font(.caption2.weight(.bold)).foregroundStyle(g.mode == "write" ? Color.red : Color.secondary)
            }
            Text(g.reason).font(.body)
            Text("\(g.taskTitle) · \(g.minutes) min").font(.caption).foregroundStyle(.secondary) // i18n-ignore
            HStack {
                Button {
                    Task { await approve(g, page) }
                } label: {
                    if busy == g.id { ProgressView().frame(maxWidth: .infinity) } else { Label(tr("Approve"), systemImage: "faceid").frame(maxWidth: .infinity) }
                }
                .buttonStyle(InkButtonStyle())
                Button(tr("Deny"), role: .destructive) { Task { await act(g, "deny") } }.buttonStyle(.bordered)
            }
            .disabled(busy != nil)
        }
        .padding(.vertical, 4)
    }

    private func activeRow(_ g: VaultGrant, _ page: VaultPage) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(page.name(g.account)).font(.subheadline.weight(.semibold))
                if g.mode == "write" { Text(tr("WRITE")).font(.caption2.weight(.bold)).foregroundStyle(.red) }
                Spacer()
                if let until = g.until { Text(Date(timeIntervalSince1970: until / 1000), style: .timer).font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
            }
            Text("\(g.taskTitle): \(g.reason)").font(.caption).foregroundStyle(.secondary)
            calls(g)
            Button(tr("End now"), role: .destructive) { Task { await act(g, "end") } }.buttonStyle(.bordered)
        }
        .padding(.vertical, 4)
    }

    private func pastRow(_ g: VaultGrant, _ page: VaultPage) -> some View {
        DisclosureGroup {
            calls(g)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(page.name(g.account)) · \(stateText(g))").font(.subheadline)
                Text("\(g.taskTitle): \(g.reason)").font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
        }
    }

    @ViewBuilder private func calls(_ g: VaultGrant) -> some View {
        if g.calls.isEmpty {
            Text(tr("No calls yet")).font(.caption).foregroundStyle(.secondary)
        } else {
            ForEach(Array(g.calls.suffix(30).reversed().enumerated()), id: \.offset) { _, c in
                HStack(alignment: .top) {
                    Text(Date(timeIntervalSince1970: c.at / 1000), style: .time).font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                    Text(c.tool).font(.caption2.monospaced()).lineLimit(2)
                    Spacer()
                    Text(c.status).font(.caption2).foregroundStyle(c.status == "ok" ? Color.secondary : Color.red)
                }
            }
        }
    }

    private func stateText(_ g: VaultGrant) -> String {
        switch g.state {
        case "denied": return tr("denied")
        case "expired": return tr("not answered")
        default: return g.calls.isEmpty ? tr("ended, nothing used") : tr("ended · {n} calls", ["n": g.calls.count])
        }
    }

    private func providerName(_ id: String, _ page: VaultPage) -> String { page.providers.first { $0.id == id }?.name ?? id }

    // MARK: - Actions

    private func load(quiet: Bool = false) async {
        guard let api = store.api else { return }
        loading = true
        defer { loading = false }
        do {
            let data = try await api.send("/api/vault", timeout: 20)
            page = try JSONDecoder().decode(VaultPage.self, from: data)
            logins = (try? JSONDecoder().decode(LoginsEnvelope.self, from: data))?.logins
            if let logins { ItemVaults.learn(logins) }
            error = nil
            // A task's "Approve with Face ID" (ApprovalsCard): a protected-account request starts here at once.
            if let id = Push.shared.approveNow, let page, let g = page.grants.first(where: { $0.id == id && $0.state == "pending" }) {
                Push.shared.approveNow = nil
                await approve(g, page)
            }
        } catch { if !quiet { self.error = error.localizedDescription } }
    }


    /// Face ID reads the sign-in; it mints an access token at the provider (ApproveActions.connector).
    private func approve(_ g: VaultGrant, _ page: VaultPage) async {
        guard let api = store.api else { return }
        busy = g.id
        defer { busy = nil }
        guard let n = await ApproveActions.connector(api: api, g, page) else { return }
        Haptics.decided(ok: n.ok)
        note = n
        await load()
    }

    private func act(_ g: VaultGrant, _ action: String) async {
        guard let api = store.api else { return }
        do {
            _ = try await api.send("/api/vault/grants/\(g.id)/\(action)", method: "POST", body: [:], timeout: 20)
        } catch { note = (false, error.localizedDescription) }
        await load()
    }

    private func remove(_ a: VaultAccount) async {
        guard let api = store.api else { return }
        VaultKeychain.delete(a)
        do {
            _ = try await api.send("/api/vault/accounts/remove", method: "POST", body: ["id": a.id], timeout: 20)
        } catch { note = (false, error.localizedDescription) }
        confirmRemove = nil
        await load()
    }
}

// MARK: - Data

struct VaultProvider: Codable, Identifiable {
    var id: String
    var name: String
    var clientId: String
    /// Sent by the server, never used: the app's own endpoints are in VaultOAuth.endpoints.
    var authorizeUrl: String?
    var tokenUrl: String?
    var redirectUri: String
    var signInScope: String
    var accessScope: [String: String]
    var signIn: [String: String]?
    var access: [String: String]?
    var authorizeExtra: [String: String]
}

struct VaultAccount: Codable, Identifiable {
    var id: String
    var provider: String
    var email: String
    var connector: String?
    var write: Bool?
    /// Level "Never for agents" (set in Taskdesk › Connectors): no task gets it.
    var off: Bool?
    /// "connector": a connector at "Asks you" whose key or sign-in stays on the server; approving needs no sign-in here.
    var kind: String?
    var isServerConnector: Bool { kind == "connector" }
}

struct VaultCall: Codable {
    var at: Double
    var tool: String
    var status: String

    /// Lenient: an older server sends a path and an HTTP status number; one odd call never breaks the whole screen.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        at = (try? c.decode(Double.self, forKey: .at)) ?? 0
        tool = (try? c.decode(String.self, forKey: .tool)) ?? (try? c.decode(String.self, forKey: .path)) ?? "?"
        if let s = try? c.decode(String.self, forKey: .status) { status = s }
        else if let n = try? c.decode(Int.self, forKey: .status) { status = (200 ..< 300).contains(n) ? "ok" : "error" }
        else { status = "ok" }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(at, forKey: .at)
        try c.encode(tool, forKey: .tool)
        try c.encode(status, forKey: .status)
    }
    private enum Keys: String, CodingKey { case at, tool, path, status }
}

struct VaultGrant: Codable, Identifiable {
    var id: String
    var taskId: String
    var taskTitle: String
    var account: String
    var reason: String
    var minutes: Int
    var mode: String?
    var state: String
    var until: Double?
    var calls: [VaultCall]
}

struct VaultPage: Codable {
    var providers: [VaultProvider]
    var accounts: [VaultAccount]
    var grants: [VaultGrant]
    var mac: VaultMac?
    /// SMS code requests (SMSCodes.swift); nil from a Taskdesk before them.
    var sms: [SMSRequest]?
    func name(_ account: String) -> String { accounts.first { $0.id == account }.map { $0.connector ?? $0.email } ?? tr("Removed connector") }
}


// MARK: - OAuth

enum VaultOAuth {
    struct Token: Decodable {
        var access_token: String?
        var refresh_token: String?
        var expires_in: Int?
        var scope: String?
        var id_token: String?
        var error: String?
        var error_description: String?
        /// The address from the ID token (email, else Microsoft's preferred_username).
        var email: String? {
            guard let id_token else { return nil }
            let parts = id_token.split(separator: ".")
            guard parts.count > 1 else { return nil }
            var b = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            while b.count % 4 != 0 { b += "=" }
            guard let d = Data(base64Encoded: b), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return nil }
            return (o["email"] as? String) ?? (o["preferred_username"] as? String)
        }
    }

    /// The providers' own endpoints, fixed in the app: the server only names the provider, never where the code or the
    /// refresh token goes.
    static let ENDPOINTS: [String: (authorize: String, token: String)] = [
        "microsoft": ("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize", "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"),
        "google": ("https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token"),
    ]
    static func endpoints(_ id: String) throws -> (authorize: String, token: String) {
        guard let e = ENDPOINTS[id] else { throw APIError.http(0, tr("Unknown provider {id}.", ["id": id])) }
        return e
    }

    /// What a read approval may hold: the app's own read scopes (server/vault.ts SCOPES.read), plus the sign-in's
    /// identity scopes in the provider's answer.
    private static let READ: [String: [String]] = [
        "google": ["gmail", "drive", "calendar", "documents", "spreadsheets", "presentations", "contacts", "tasks"].map { "https://www.googleapis.com/auth/\($0).readonly" },
        "microsoft": ["Mail.Read", "Files.Read", "Calendars.Read", "Contacts.Read", "Tasks.Read", "Notes.Read", "User.Read"].map { "https://graph.microsoft.com/\($0)" },
    ]
    private static let IDENTITY: Set<String> = ["openid", "email", "profile", "offline_access", "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/userinfo.profile"]
    static func readScopes(_ id: String) throws -> [String] {
        guard let r = READ[id] else { throw APIError.http(0, tr("Unknown provider {id}.", ["id": id])) }
        return r
    }
    private static func norm(_ s: String) -> String {
        let l = s.lowercased()
        return l.hasPrefix("https://graph.microsoft.com/") ? String(l.dropFirst("https://graph.microsoft.com/".count)) : l
    }
    /// The token's scopes (the provider's answer) are all read scopes; an answer without scopes counts as more.
    /// Why a read-only sign-in or approval got more: the account once gave this app writing (another phone, an earlier
    /// connector with writing), and the provider puts every scope the account granted into each token.
    static func moreThanRead(_ p: VaultProvider) -> String {
        let name = p.name.components(separatedBy: " (").first ?? p.name
        let where_ = p.id == "microsoft" ? " (" + tr("account.live.com/consent/Manage, or myapps.microsoft.com for a work account") + ")" : p.id == "google" ? " (myaccount.google.com/connections)" : ""
        return tr("{name} gave more than read access: this account once allowed Taskdesk to write (an earlier connection with writing, maybe on another phone), and {name} now puts that into every sign-in. Nothing was sent. Add it with writing, or first remove Taskdesk's access in your {name} account{where} and add it again.", ["name": name, "where": where_])
    }
    static func onlyReads(_ id: String, _ granted: String?) -> Bool {
        guard let read = READ[id], let granted else { return false }
        let ok = Set((read + IDENTITY).map(norm))
        let got = granted.split(separator: " ").map(String.init).filter { !$0.isEmpty }
        return !got.isEmpty && got.allSatisfy { ok.contains(norm($0)) }
    }

    static func verifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return b64url(Data(bytes))
    }

    static func challenge(_ verifier: String) -> String { b64url(Data(SHA256.hash(data: Data(verifier.utf8)))) }

    private static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// One call to the provider's token endpoint (form encoded, no secret: a public client).
    static func token(_ p: VaultProvider, _ fields: [String: String]) async throws -> Token {
        var r = URLRequest(url: URL(string: try endpoints(p.id).token)!)
        r.httpMethod = "POST"
        r.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "content-type")
        var all = fields
        all["client_id"] = p.clientId
        let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let enc = { (v: String) in v.addingPercentEncoding(withAllowedCharacters: safe) ?? v }
        r.httpBody = all.filter { !$0.value.isEmpty }.map { "\(enc($0.key))=\(enc($0.value))" }.joined(separator: "&").data(using: .utf8)
        let (data, _) = try await URLSession.shared.data(for: r)
        let t = try JSONDecoder().decode(Token.self, from: data)
        if let e = t.error { throw APIError.http(0, t.error_description ?? e) }
        return t
    }
}

// MARK: - Keychain

/// The refresh tokens: this device only, never in a backup or iCloud, and readable only after Face ID (or the passcode).
enum VaultKeychain {
    enum Failure: LocalizedError {
        case cancelled, missing, status(OSStatus)
        var errorDescription: String? {
            switch self {
            case .cancelled: return tr("Cancelled.")
            case .missing: return tr("The sign-in is not on this phone. Remove the account and add it again.")
            case let .status(s): return tr("Keychain error {status}.", ["status": s])
            }
        }
    }

    private static let service = KeychainNames.vault
    private static func key(_ a: VaultAccount) -> String { "\(a.provider):\(a.email)" }

    static func save(_ token: String, for a: VaultAccount) throws {
        delete(a)
        var err: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, &err) else { throw Failure.status(-1) }
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key(a),
            kSecAttrAccessControl as String: access,
            kSecValueData as String: Data(token.utf8),
        ]
        let s = SecItemAdd(q as CFDictionary, nil)
        guard s == errSecSuccess else { throw Failure.status(s) }
    }

    static func read(_ a: VaultAccount, reason: String) async throws -> String {
        let ctx = LAContext()
        ctx.localizedReason = reason
        return try await withCheckedThrowingContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                // The current name first, then the old one (KeychainNames): one Face ID, the same context for both.
                var out: CFTypeRef?
                var s = errSecItemNotFound
                for name in KeychainNames.names(service) where s == errSecItemNotFound {
                    let q: [String: Any] = [
                        kSecClass as String: kSecClassGenericPassword,
                        kSecAttrService as String: name,
                        kSecAttrAccount as String: key(a),
                        kSecReturnData as String: true,
                        kSecUseAuthenticationContext as String: ctx,
                    ]
                    s = SecItemCopyMatching(q as CFDictionary, &out)
                }
                switch s {
                case errSecSuccess:
                    if let d = out as? Data, let t = String(data: d, encoding: .utf8) { cont.resume(returning: t) } else { cont.resume(throwing: Failure.missing) }
                case errSecUserCanceled, errSecAuthFailed: cont.resume(throwing: Failure.cancelled)
                case errSecItemNotFound: cont.resume(throwing: Failure.missing)
                default: cont.resume(throwing: Failure.status(s))
                }
            }
        }
    }

    /// Is there a sign-in for this account (without Face ID: only asks whether the item exists).
    static func has(_ a: VaultAccount) -> Bool {
        let ctx = LAContext()
        ctx.interactionNotAllowed = true
        return KeychainNames.names(service).contains { name in
            let q: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: name,
                kSecAttrAccount as String: key(a),
                kSecUseAuthenticationContext as String: ctx,
            ]
            let s = SecItemCopyMatching(q as CFDictionary, nil)
            return s == errSecSuccess || s == errSecInteractionNotAllowed
        }
    }

    static func delete(_ a: VaultAccount) {
        KeychainNames.delete(service, account: key(a))
    }
}
