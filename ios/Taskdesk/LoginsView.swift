import AuthenticationServices
import SwiftUI

/// Connectors (multiplayer; server/logins.ts): everything your agents use on the server, grouped by how it signs in,
/// so whatever broke can be fixed from the phone. Every row has the same menu (⋯) with what fits it: "Sign in again"
/// opens the provider's page in an in-app browser (ASWebAuthenticationSession; the server finishes the sign-in and
/// sends the browser to taskdesk://logins, which closes it); "Replace key" sends a new value straight into the key
/// store on the server. Values never show here. Protected connectors live only on their own page (Settings › Protected), not in this list.
struct LoginsView: View {
    @EnvironmentObject var store: Store
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var page: LoginsPage?
    @State private var error: String?
    @State private var note: (ok: Bool, text: String)?
    @State private var busy: String?
    @State private var replacing: LoginSecret?
    @State private var value = ""

    /// The groups in their order, with a title and one line of what they are.
    struct LoginGroup: Identifiable { let id: String; let title: String; let about: String }
    static let groups: [LoginGroup] = [
        LoginGroup(id: "login", title: "Browser logins", about: "You signed in once in the browser; the server renews the login by itself. When one breaks: Sign in again."), // i18n-ignore: translated where shown
        LoginGroup(id: "key", title: "API keys", about: "Sign in with a key you made at the service. When it expires or was revoked: Replace key, with a new one from the service."), // i18n-ignore: translated where shown
        LoginGroup(id: "account", title: "Google and Microsoft accounts", about: "The connector keeps the account's sign-in on the server. When it runs out, an agent signs in again and sends you the link."), // i18n-ignore: translated where shown
        LoginGroup(id: "server", title: "Without sign-in", about: "Run on the server and need no login."), // i18n-ignore: translated where shown
    ]

    var body: some View {
        List {
            if let note {
                Section { Label(note.text, systemImage: note.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill").foregroundStyle(note.ok ? Color.green : Color.red).font(.subheadline) }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red).font(.subheadline) }
            }
            if let page, !page.available {
                Section { Text(tr("Connectors are per person on a shared server. This Taskdesk uses the computer's own sign-ins.")).foregroundStyle(.secondary) }
            } else if let page {
                statusSection(page)
                if let catalog = page.catalog, !catalog.isEmpty { connectSection(catalog) }
                ForEach(Self.groups) { g in
                    let rows = page.connectors.filter { $0.how == g.id }
                    if !rows.isEmpty {
                        Section {
                            ForEach(rows) { c in connectorRow(c, page) }
                        } header: { Text(tr(g.title)) } footer: { Text(tr(g.about)) }
                    }
                }
                let other = otherKeys(page)
                if !other.isEmpty {
                    Section {
                        ForEach(other) { s in secretRow(s, page) }
                    } header: { Text(tr("Other keys")) } footer: {
                        Text(tr("Keys your agents use in scripts and deploys, not through a connector. Only names show; a new value goes straight into your key store on the server."))
                    }
                }
            } else {
                Section { ProgressView() }
            }
        }
        .navigationTitle(tr("Connectors"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: $replacing) { s in replaceSheet(s) }
    }

    // MARK: - Sections

    @ViewBuilder private func statusSection(_ page: LoginsPage) -> some View {
        Section {
            if page.broken.isEmpty {
                Label(tr("Everything works"), systemImage: "checkmark.seal").foregroundStyle(.green)
            } else {
                ForEach(page.broken, id: \.id) { b in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(b.name).font(.subheadline.weight(.semibold))
                            Text(b.reason).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        fixButton(b, page)
                    }
                }
            }
        } header: { Text(page.broken.isEmpty ? tr("Status") : tr("Needs you")) } footer: {
            Text(tr("Connectors give your agents access to services: mail, payments, code, files. Each signs in one of the ways below."))
        }
    }

    /// Connect a service (the same words as the web's Connectors page): a Taskdesk task connects it with you and opens.
    @ViewBuilder private func connectSection(_ catalog: [LoginCatalogItem]) -> some View {
        Section {
            ForEach(catalog) { e in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(e.title).font(.subheadline.weight(.medium))
                        Text(tr(e.about)).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if e.connected != nil {
                        Text(tr("Connected")).font(.caption).foregroundStyle(.green)
                    } else if busy == "connect:\(e.id)" {
                        ProgressView()
                    } else {
                        Button(tr("Connect")) { Task { await connect(e) } }
                            .buttonStyle(InkButtonStyle(small: true))
                            .disabled(busy != nil)
                    }
                }
            }
        } header: { Text(tr("Connect a service")) } footer: {
            Text(tr("A Taskdesk task connects it with you and opens right away. Every other service: Settings › Connectors on the web or in the desktop app."))
        }
    }

    /// The one button that fixes a broken item, right in "Needs you".
    @ViewBuilder private func fixButton(_ b: LoginBroken, _ page: LoginsPage) -> some View {
        if busy == b.id || busy == b.name {
            ProgressView()
        } else if b.kind == "secret", let s = page.secrets.first(where: { "secret:\($0.id)" == b.id }) {
            Button(tr("Replace")) { value = ""; replacing = s }.buttonStyle(InkButtonStyle(small: true))
        } else if let c = page.connectors.first(where: { "connector:\($0.name)" == b.id }) {
            if c.canLogin {
                Button(tr("Sign in again")) { Task { await loginAgain(c.name) } }.buttonStyle(InkButtonStyle(small: true))
            } else if let k = keysOf(c, page).first(where: { stored($0, page) == nil }) {
                Button(tr("Add key")) { value = ""; replacing = missingSecret(k) }.buttonStyle(InkButtonStyle(small: true))
            } else if let s = keysOf(c, page).compactMap({ stored($0, page) }).first {
                Button(tr("Replace")) { value = ""; replacing = s }.buttonStyle(InkButtonStyle(small: true))
            }
        }
    }

    @ViewBuilder private func connectorRow(_ c: LoginConnector, _ page: LoginsPage) -> some View {
        let bad = !c.ok || page.broken.contains { $0.id == "connector:\(c.name)" } || keysOf(c, page).contains { stored($0, page)?.check?.ok == false }
        HStack(spacing: 10) {
            Dot(tone: bad ? .bad : .ok)
            VStack(alignment: .leading, spacing: 2) {
                Text(c.name).font(.subheadline.weight(.medium))
                Text(sub(c, page)).font(.caption).foregroundStyle(bad ? Color.red : Color.secondary).lineLimit(2)
            }
            Spacer()
            if busy == c.name {
                ProgressView()
            } else if c.canLogin || (c.how == "key" && !keysOf(c, page).isEmpty) {
                let keys = c.how == "key" ? keysOf(c, page) : []
                // One action: the button itself, no menu with one row. "Sign in again" on a broken connector signs in
                // on the first tap; its other actions (keys) are a long press away.
                if keys.isEmpty {
                    Button(tr("Sign in again")) { Task { await loginAgain(c.name) } }
                        .font(.caption.weight(.semibold)).buttonStyle(.borderless).tint(bad ? .accentColor : .secondary)
                } else if !c.canLogin && keys.count == 1 {
                    Button(tr("Replace key")) { value = ""; replacing = stored(keys[0], page) ?? missingSecret(keys[0]) }
                        .font(.caption.weight(.semibold)).buttonStyle(.borderless).tint(bad ? .accentColor : .secondary)
                } else if bad && c.canLogin {
                    Menu { keyButtons(keys, page) } label: { Text(tr("Sign in again")).font(.caption.weight(.semibold)) } primaryAction: {
                        Task { await loginAgain(c.name) }
                    }
                    .buttonStyle(.borderless).tint(.accentColor)
                } else {
                    Menu {
                        if c.canLogin { Button(tr("Sign in again"), systemImage: "person.badge.key") { Task { await loginAgain(c.name) } } }
                        keyButtons(keys, page)
                    } label: { Image(systemName: "ellipsis.circle").font(.title3) }
                    .buttonStyle(.borderless).tint(.secondary)
                }
            }
        }
    }

    @ViewBuilder private func keyButtons(_ keys: [String], _ page: LoginsPage) -> some View {
        ForEach(keys, id: \.self) { k in
            Button(keys.count > 1 ? tr("Replace {name}", ["name": keyName(k)]) : tr("Replace key"), systemImage: "key") {
                value = ""
                replacing = stored(k, page) ?? missingSecret(k)
            }
        }
    }

    @ViewBuilder private func secretRow(_ s: LoginSecret, _ page: LoginsPage) -> some View {
        let bad = page.broken.contains { $0.id == "secret:\(s.id)" }
        let gateway = s.service == "taskdesk" && s.name == "TASKDESK_KIT_GATEWAY_TOKEN"
        HStack(spacing: 10) {
            Dot(tone: bad ? .bad : s.check?.ok == true ? .ok : .muted)
            VStack(alignment: .leading, spacing: 2) {
                Text(s.label).font(.footnote.monospaced())
                Text(gateway ? tr("Taskdesk's own key to your connectors") : sub(s)).font(.caption).foregroundStyle(bad ? Color.red : Color.secondary).lineLimit(2)
            }
            Spacer()
            if busy == s.id {
                ProgressView()
            } else if !gateway {
                // One action: the button itself, not a menu with one row.
                Button(tr("Replace key")) { value = ""; replacing = s }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.borderless)
            }
        }
    }

    private func replaceSheet(_ s: LoginSecret) -> some View {
        NavigationStack {
            Form {
                Section {
                    SecureField(tr("New value"), text: $value).textInputAutocapitalization(.never).autocorrectionDisabled()
                } header: { Text(s.label) } footer: {
                    Text(tr("Paste the new key from the service. It is stored on the server and checked; it never shows again. Agents use it from their next step."))
                }
            }
            .navigationTitle(s.updatedAt == nil && s.check == nil ? tr("Add key") : tr("Replace key"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { replacing = nil } }
                ToolbarItem(placement: .confirmationAction) { Button(tr("Save")) { Task { await replace(s) } }.disabled(value.isEmpty) }
            }
        }
        .presentationDetents([.medium])
    }

    // MARK: - Data

    /// The keys a connector uses (secret ids).
    private func keysOf(_ c: LoginConnector, _ page: LoginsPage) -> [String] { c.keys ?? [] }
    private func stored(_ id: String, _ page: LoginsPage) -> LoginSecret? { page.secrets.first { $0.id == id } }
    private func keyName(_ id: String) -> String { id.hasPrefix("taskdesk/") ? String(id.dropFirst("taskdesk/".count)) : id }
    /// A key the connector needs that is not stored yet: "Add key" stores it under that name.
    private func missingSecret(_ id: String) -> LoginSecret {
        let parts = id.split(separator: "/", maxSplits: 1).map(String.init)
        return LoginSecret(service: parts.count == 2 ? parts[0] : "taskdesk", name: parts.last ?? id, updatedAt: nil, check: nil)
    }
    /// Keys no "API keys" connector shows already.
    private func otherKeys(_ page: LoginsPage) -> [LoginSecret] {
        let shown = Set(page.connectors.filter { $0.how == "key" }.flatMap { $0.keys ?? [] })
        return page.secrets.filter { !shown.contains($0.id) }
    }

    // MARK: - Text

    private func sub(_ c: LoginConnector, _ page: LoginsPage) -> String {
        if let b = page.broken.first(where: { $0.id == "connector:\(c.name)" }), c.ok { return b.reason }
        switch c.state {
        case "error": return tr("Sign-in broken: {error}", ["error": c.error.map { $0.replacingOccurrences(of: #"^[^:]*: "#, with: "", options: .regularExpression) } ?? tr("the last renewal failed")])
        case "expired": return tr("Sign-in expired")
        case "needs-login": return tr("Not signed in on the server")
        default: break
        }
        switch c.how {
        case "login": return c.refreshedAt.map { tr("Renews itself · renewed {when}", ["when": ago($0)]) } ?? tr("Logged in · renews itself")
        case "key":
            let keys = keysOf(c, page)
            if keys.isEmpty { return tr("Uses a key") }
            return keys.map { k in
                guard let s = stored(k, page) else { return "\(keyName(k)): " + tr("missing") }
                guard let ch = s.check, let ok = ch.ok else { return keyName(k) }
                return "\(keyName(k)) · " + (ok ? tr("works {when}", ["when": ago(ch.at)]) : tr("failed {when}", ["when": ago(ch.at)]))
            }.joined(separator: ", ")
        case "account": return c.email ?? tr("Account on the server")
        default: return tr("Runs on the server")
        }
    }

    private func sub(_ s: LoginSecret) -> String {
        let stored = s.updatedAt.map { tr("Stored {when}", ["when": ago($0)]) } ?? tr("Stored")
        guard let c = s.check else { return stored }
        let r = c.ok == true ? tr("works") : c.ok == false ? tr("failed") + (c.detail.map { " (\($0))" } ?? "") : tr("not checked")
        return "\(stored) · " + tr("checked {when}: {result}", ["when": ago(c.at), "result": r])
    }

    private func ago(_ iso: String) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
        let rf = RelativeDateTimeFormatter()
        rf.locale = L10n.shared.locale
        return rf.localizedString(for: d, relativeTo: Date())
    }

    // MARK: - Actions

    private func load() async {
        guard let api = store.api else { return }
        do {
            let p = try await api.logins()
            page = p
            store.brokenLogins = p.broken.count
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    /// Starts the same task as the web's Connect and opens it (the task list closes Settings, like a tapped notification).
    private func connect(_ e: LoginCatalogItem) async {
        guard let api = store.api else { return }
        busy = "connect:\(e.id)"
        defer { busy = nil }
        do {
            let t = try await api.newTask(prompt: try await api.connectPrompt(e.id), cwd: "~")
            store.add(t)
            Push.shared.openTask = t.id
        } catch {
            note = (false, "\(e.title): \(error.localizedDescription)")
        }
    }

    private func loginAgain(_ name: String) async {
        guard let api = store.api else { return }
        busy = name
        defer { busy = nil }
        do {
            let start = try await api.loginAgain(name)
            guard let url = URL(string: start.url) else { throw APIError.http(0, tr("No sign-in address")) }
            let back = try await webAuth.authenticate(using: url, callbackURLScheme: start.callbackScheme ?? "taskdesk", preferredBrowserSession: .shared)
            let q = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
            if q.first(where: { $0.name == "ok" })?.value == "1" {
                note = (true, "\(name): " + tr("signed in again. Your sessions use it from their next turn."))
            } else {
                note = (false, "\(name): \(q.first(where: { $0.name == "error" })?.value ?? tr("the sign-in did not finish"))")
            }
        } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
            return
        } catch {
            note = (false, "\(name): \(error.localizedDescription)")
        }
        await load()
    }

    private func replace(_ s: LoginSecret) async {
        guard let api = store.api, !value.isEmpty else { return }
        let v = value
        replacing = nil
        value = ""
        busy = s.id
        defer { busy = nil }
        do {
            let (r, p) = try await api.replaceSecret(service: s.service, name: s.name, value: v)
            page = p
            store.brokenLogins = p.broken.count
            note = (r?.ok != false, r?.ok == true ? tr("{name} replaced and checked: works.", ["name": s.label]) : r?.ok == false ? tr("{name} replaced, but the check failed: {error}", ["name": s.label, "error": r?.detail ?? ""]) : tr("{name} replaced.", ["name": s.label]))
        } catch { note = (false, "\(s.label): \(error.localizedDescription)") }
    }
}
