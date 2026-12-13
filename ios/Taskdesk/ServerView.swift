import SwiftUI

/// Settings › Server: the Taskdesk this phone is paired with, in one place. How the app reaches it (Tailscale or the
/// Taskdesk network), who is signed in, the version and how far it is behind, the server's updates (Update now, and for
/// an admin automatic updates and the channel), the saved servers (switch, add, remove; Servers.swift) and Disconnect.
/// Android's ServerPage (ui/ServerPage.kt) is the same page; the words come from ServerInfo (web/serverinfo.ts).
struct ServerView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var update: ServerUpdate?
    @State private var version: VersionInfo?
    @State private var track: TrackReport?
    @Environment(\.openURL) private var openURL
    @State private var busy = false
    @State private var note: (ok: Bool, text: String)?
    @State private var confirmDisconnect = false
    @State private var adding = false
    @State private var removing: SavedServer?
    private let timer = Timer.publish(every: 5, on: .main, in: .common).autoconnect()

    var body: some View {
        Form {
            // Transition banner while the pairing is over Tailscale; remove with the Tailscale code (TAS-298).
            if let text = ServerInfo.tailscaleNotice(tailscale: store.pairing?.overTailscale == true) {
                Section { TailscaleNote(text: text) }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            serversSection
            if let note {
                Section { Label(note.text, systemImage: note.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill").foregroundStyle(note.ok ? Color.green : Color.red).font(.subheadline) }
            }
            if let t = track, t.mismatch { trackSection(t) }
            if let p = store.pairing {
                Section {
                    LabeledContent(tr("Address"), value: p.mesh?.controlHost ?? "\(p.host):\(p.port)")
                    LabeledContent(tr("Connected via"), value: ServerInfo.connectionWord(mesh: p.mesh != nil))
                    LabeledContent(tr("Status"), value: store.offline ? tr("Offline (view only)") : tr("Connected"))
                    if let me = store.me, me.multiplayer, let name = me.name {
                        LabeledContent(tr("Signed in as"), value: me.admin == true ? tr("{name} · admin", ["name": name]) : name)
                    }
                } header: { Text(tr("Connection")) } footer: {
                    Text(p.mesh != nil
                        ? (Host.isServer ? tr("The app reaches the server over the Taskdesk network, through its own connection in the app. Nothing else to keep on.") : tr("The app reaches Taskdesk over the Taskdesk network, through its own connection in the app. Nothing else to keep on."))
                        : (Host.isServer ? tr("The app reaches the server over Tailscale. Keep Tailscale on, on this {device} and where Taskdesk runs.", ["device": Device.name]) : tr("The app reaches Taskdesk over Tailscale. Keep Tailscale on, on this {device} and where Taskdesk runs.", ["device": Device.name])))
                }
            }
            if let v = version ?? update?.version, v.commit != nil {
                Section {
                    if let c = v.commit {
                        LabeledContent(tr("Running")) {
                            HStack(spacing: 6) {
                                Text(ServerInfo.serverVersion(v.version, commit: c) ?? String(c.prefix(7))).font(.body.monospaced())
                                if let at = v.at { Text("· \(Date(timeIntervalSince1970: at / 1000), format: .dateTime.day().month())") } // i18n-ignore: a date only
                            }
                        }
                    }
                    if let app = ServerInfo.thisApp { LabeledContent(tr("This app"), value: app) }
                    // When the person can switch the channel in Updates below, don't show a duplicate display-only Channel row here (#1325).
                    if !(Host.isServer && ServerInfo.canSwitchChannel(update)) {
                        LabeledContent(tr("Channel"), value: ServerInfo.channelName(update?.channel ?? v.channel))
                    }
                    LabeledContent(tr("Newest"), value: ServerInfo.behindLabel(v.behind?.commits) ?? tr("Up to date"))
                } header: { Text(tr("Version")) } footer: {
                    if let b = v.behind, b.commits > 0, let latest = b.latest {
                        Text(tr("Compared with the newest Taskdesk of its channel on GitHub ({latest}).", ["latest": latest]))
                    }
                }
            }
            if Host.isServer, let u = update { updates(u) }
            Section {
                Button(role: .destructive) { confirmDisconnect = true } label: {
                    Label(Host.isServer ? tr("Disconnect from the server") : tr("Disconnect from Taskdesk"), systemImage: "rectangle.portrait.and.arrow.right")
                }
            } footer: {
                Text(store.servers.count > 1
                    ? (Host.isServer ? tr("This {device} forgets the server and switches to the next saved one.", ["device": Device.name]) : tr("This {device} forgets this Taskdesk and switches to the next saved server.", ["device": Device.name]))
                    : (Host.isServer ? tr("This {device} forgets the server. Connect it again, or to another server, any time.", ["device": Device.name]) : tr("This {device} forgets Taskdesk. Connect it again, or to another server, any time.", ["device": Device.name])))
            }
        }
        .navigationTitle(Host.isServer ? tr("Server") : "Taskdesk")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(Host.isServer ? tr("Disconnect from the server?") : tr("Disconnect from Taskdesk?"), isPresented: $confirmDisconnect, titleVisibility: .visible) {
            Button(tr("Disconnect"), role: .destructive) {
                // Another saved server takes over and this page shows it; the last one leads to the pairing screen.
                let last = store.servers.count <= 1
                store.unpair()
                if last { dismiss() }
            }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(Host.isServer ? tr("Your tasks stay on the server. Connect this {device} again, or to another server, any time.", ["device": Device.name]) : tr("Your tasks stay in Taskdesk. Connect this {device} again, or to another server, any time.", ["device": Device.name]))
        }
        .sheet(isPresented: $adding) {
            NavigationStack { PairView(onClose: { adding = false }) }.environmentObject(store)
        }
        // Another server became current: what the page shows is read again from it.
        .task(id: store.pairing?.id) {
            update = nil; version = nil; track = nil; note = nil
            await load()
        }
        .refreshable { await load() }
        .onReceive(timer) { _ in
            // Follow an update while it runs; otherwise the page shows what it loaded.
            if update?.pending == true || update?.state == "updating" || update?.state == "waiting" { Task { await load() } }
        }
    }

    /// The saved servers: tap one to switch to it, swipe to remove it, Add server to pair another one. The current one
    /// has the checkmark. The names come from Servers.labels (the host when there is none).
    @ViewBuilder private var serversSection: some View {
        let list = store.servers
        let labels = Servers.labels(list)
        let current = store.pairing?.id
        Section {
            ForEach(Array(list.enumerated()), id: \.element.id) { i, s in
                Button {
                    if s.id != current { Haptics.selection(); store.switchServer(s.id) }
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(labels[i]).foregroundStyle(Palette.ink)
                            Text(ServerInfo.connectionWord(mesh: s.mesh != nil))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if s.id == current { Image(systemName: "checkmark").foregroundStyle(Palette.live).accessibilityLabel(tr("Current server")) }
                    }
                }
                .swipeActions(edge: .trailing) {
                    Button(role: .destructive) { removing = s } label: { Label(tr("Remove"), systemImage: "trash") }
                }
            }
            Button { adding = true } label: { Label(tr("Add server"), systemImage: "plus") }
        } header: { Text(tr("Servers")) } footer: {
            Text(tr("Tap a server to switch to it. Notifications come from every saved server."))
        }
        // On the section, not the page: the page has its own dialog (Disconnect).
        .confirmationDialog(tr("Remove this server?"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { s in
            Button(tr("Remove"), role: .destructive) { store.removeServer(s.id); removing = nil }
            Button(tr("Cancel"), role: .cancel) { removing = nil }
        } message: { s in
            Text(tr("This {device} forgets {server}. Your tasks stay there; add it again any time.", ["device": Device.name, "server": label(of: s)]))
        }
    }

    private func label(of s: SavedServer) -> String {
        guard let i = store.servers.firstIndex(where: { $0.id == s.id }) else { return s.name.isEmpty ? s.host : s.name }
        return Servers.labels(store.servers)[i]
    }

    @ViewBuilder private func updates(_ u: ServerUpdate) -> some View {
        Section {
            if let l = ServerInfo.updateLabel(u) {
                LabeledContent(tr("State")) {
                    Text(l.text).foregroundStyle(l.tone == "warn" ? Color.orange : l.tone == "now" ? Palette.live : .secondary)
                }
            }
            if u.state == "waiting" {
                LabeledContent(tr("Why it waits"), value: waitLine(u))
            }
            if u.state == "failed", let m = u.message, !m.isEmpty {
                Text(m).font(.footnote).foregroundStyle(.secondary)
            }
            if let at = u.checkedAt {
                LabeledContent(tr("Last check")) { Text(Date(timeIntervalSince1970: at / 1000), style: .relative) }
            }
            if u.installed {
                Button {
                    Task { await ask(["now": true], done: tr("Update started. Working tasks resume after the restart.")) }
                } label: {
                    HStack {
                        Text(u.state == "waiting" ? tr("Update now, tasks resume") : tr("Update now"))
                        Spacer()
                        if busy { ProgressView() }
                    }
                }
                .disabled(busy || store.offline || u.pending == true || u.state == "updating")
            }
            if u.admin == true, u.installed {
                Toggle(tr("Update automatically"), isOn: Binding(get: { u.auto != false }, set: { on in
                    Task { await ask(["auto": on], done: on ? tr("Automatic updates on") : tr("Automatic updates paused (Update now still works)")) }
                }))
                .tint(Palette.live)
                .disabled(busy || store.offline)
                Picker(tr("Channel"), selection: Binding(get: { ServerInfo.channelId(u.channel) }, set: { c in
                    if c != ServerInfo.channelId(u.channel) {
                        Task { await ask(["channel": c], done: tr("Channel: {channel}. The server follows it from the next check.", ["channel": ServerInfo.channelName(c)])) }
                    }
                })) {
                    ForEach(ServerInfo.channels, id: \.id) { c in Text(c.label).tag(c.id) }
                }
                .disabled(busy || store.offline)
            } else if u.installed {
                LabeledContent(tr("Updates"), value: "\(u.auto == false ? tr("Paused") : tr("Automatic")) · \(ServerInfo.channelName(u.channel))")
            }
        } header: { Text(tr("Updates")) } footer: {
            if !u.installed {
                Text(tr("Automatic updates are not set up on this server yet. Once as root on the server: sudo /opt/taskdesk-deploy/scripts/update-server.sh. After that every update goes through Taskdesk."))
            } else if u.admin == true {
                Text(tr("Checks every 5 minutes. A new version that restarts the service waits up to 10 minutes for a moment without a working task; tasks resume after it.") + " " + (ServerInfo.channels.first { $0.id == ServerInfo.channelId(u.channel) }?.tip ?? ""))
            } else {
                Text(tr("Everyone of the server can update it now.") + " " + (u.admins?.isEmpty == false ? tr("{admins} can change the channel and automatic updates.", ["admins": u.admins!.joined(separator: ", ")]) : tr("An admin of the server can change the channel and automatic updates.")))
            }
        }
    }

    /// SERVER = DESKTOP = MOBILE: this app is not on the server's channel. Switching moves the server and the desktop app
    /// to this app's channel (an admin; the desktop app follows the server); or move this app: store, beta or the team's test.
    @ViewBuilder private func trackSection(_ t: TrackReport) -> some View {
        Section {
            Label(t.warning ?? "This app is not on the server's channel.", systemImage: "exclamationmark.triangle.fill")
                .foregroundStyle(Color.orange).font(.subheadline)
            ForEach(Array(t.actions.enumerated()), id: \.offset) { _, a in
                if a.kind == "switch", let c = a.channel {
                    Button(a.label) { Task { await ask(["channel": c], done: "Channel: \(ServerInfo.channelName(c)). The server and the desktop app follow it from the next check.") } }
                        .disabled(busy || store.offline || update?.admin != true)
                } else if let u = a.url, let url = URL(string: u) {
                    Button(a.label) { openURL(url) }
                }
            }
        } header: { Text(tr("One track")) } footer: {
            Text(update?.admin == true ? tr("Server, desktop app and phone app belong on the same channel.") : tr("Server, desktop app and phone app belong on the same channel. Only an admin can switch the server and the desktop app."))
        }
    }

    private func waitLine(_ u: ServerUpdate) -> String {
        var s = u.working.map { $0 == 1 ? tr("1 task works") : tr("{n} tasks work", ["n": $0]) } ?? tr("Waits for no task working")
        if let w = u.waitUntil { s += tr(", by {time} at the latest", ["time": Date(timeIntervalSince1970: w / 1000).formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(L10n.shared.locale))]) }
        return s
    }

    private func load() async {
        guard let api = store.api, store.pairing?.isDemo != true else { return }
        if Host.isServer { update = try? await api.serverUpdate() }
        if update?.version == nil { version = try? await api.version() }
        track = try? await api.track()
    }

    private func ask(_ body: [String: Any], done: String) async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            var next = try await api.askServerUpdate(body)
            if let picked = body["channel"] as? String {
                // The server writes the channel request to disk and updates status.json asynchronously: show the picked channel right away.
                next.channel = picked
            }
            update = next
            note = (true, done)
            // The answer has no version: keep the one we have, and read it all again once the request is picked up.
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            await load()
        } catch {
            note = (false, error.localizedDescription)
        }
    }
}
