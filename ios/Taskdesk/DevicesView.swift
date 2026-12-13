import CoreImage.CIFilterBuiltins
import SwiftUI

/// Settings › Places, as the web's Settings › Places: the places where tasks run (an admin adds an SSH place, removes
/// one and picks the default, as on the web), and the person's devices on the server's own Taskdesk network
/// (server/mesh.ts, docs/mesh.md): a one-time code to add one, removing one. Android's DevicesScreen is the same page.
/// Like the web's Settings › Taskdesk network: a computer's code is text to paste into the desktop app, a phone's is a
/// QR code the other phone's app scans. Only the person makes a code (the phone is theirs; agents get 403 in mesh.ts).
struct DevicesView: View {
    @EnvironmentObject var store: Store
    @State private var mesh: MeshPage?
    @State private var places: [PlaceItem]?
    @State private var join: (kind: String, code: String, expires: Date?)?
    @State private var removing: MeshDevice?
    @State private var error: String?
    @State private var busy = false
    @State private var copied = false
    @State private var addingPlace = false
    @State private var placeName = ""
    @State private var placeSSH = ""
    @State private var removingPlace: PlaceItem?
    @State private var checking = false
    private var admin: Bool { !store.multiplayer || store.me?.admin == true }
    private let timer = Timer.publish(every: 4, on: .main, in: .common).autoconnect()

    var body: some View {
        // The code (or an error) shows at the top, while Add a computer / Add a phone sit below Places: scroll up to
        // it, or the tap looks like it did nothing.
        ScrollViewReader { proxy in
            List {
                if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) }.id("top-error") }
                if let join { joinSection(join).id("top-join") }
                placesSection
                devicesSection
            }
            .onChange(of: join?.code) { _, code in if code != nil { withAnimation { proxy.scrollTo("top-join", anchor: .top) } } }
            .onChange(of: error) { _, e in if e != nil { withAnimation { proxy.scrollTo("top-error", anchor: .top) } } }
        }
        .navigationTitle(tr("Places"))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        // A new device shows up here once it joined.
        .onReceive(timer) { _ in if join != nil { Task { await loadMesh() } } }
        .confirmationDialog(removing.map { tr("Remove {name}?", ["name": $0.name]) } ?? "", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { d in
            Button(tr("Remove"), role: .destructive) { Task { await remove(d) } }
        } message: { _ in
            Text(tr("It can no longer reach this server until you add it again."))
        }
        .confirmationDialog(removingPlace.map { tr("Remove {name}?", ["name": $0.name]) } ?? "", isPresented: Binding(get: { removingPlace != nil }, set: { if !$0 { removingPlace = nil } }), titleVisibility: .visible, presenting: removingPlace) { p in
            Button(tr("Remove"), role: .destructive) { Task { await removePlace(p) } }
        } message: { _ in
            Text(tr("New tasks no longer run there. Add it again any time."))
        }
        .sheet(isPresented: $addingPlace) { addPlaceSheet }
    }

    @ViewBuilder private var devicesSection: some View {
        Section {
            if let m = mesh {
                if !m.on {
                    Text(tr("The Taskdesk network is off on this server. Devices reach it through Tailscale.")).foregroundStyle(.secondary).font(.subheadline)
                } else {
                    if m.devices.isEmpty { Text(tr("No device yet. Add your computer or a phone.")).foregroundStyle(.secondary) }
                    ForEach(m.devices) { d in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(d.name)
                                if let ip = d.ip { Text(ip).font(.caption.monospaced()).foregroundStyle(.secondary) }
                            }
                            Spacer()
                            Text(state(d)).font(.caption).foregroundStyle(d.online ? Color.green : .secondary)
                        }
                        .swipeActions { Button(tr("Remove"), role: .destructive) { removing = d } }
                        .contextMenu { Button(tr("Remove"), systemImage: "trash", role: .destructive) { removing = d } }
                    }
                    Button { Task { await add("desktop") } } label: { Label(tr("Add a computer"), systemImage: "laptopcomputer") }.disabled(busy)
                    Button { Task { await add("phone") } } label: { Label(tr("Add a phone"), systemImage: "iphone") }.disabled(busy)
                }
            } else {
                ProgressView()
            }
        } header: { Text(tr("Taskdesk network · my devices")) } footer: {
            if mesh?.on == true { Text(tr("Your devices on this server's own network. Each one reaches only this server, never another person's devices. Swipe left to remove one.")) }
        }
    }

    @ViewBuilder private var placesSection: some View {
        Section {
            if let list = places {
                ForEach(list) { p in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(p.name)
                                if p.default { Text(tr("New tasks")).font(.caption2.weight(.semibold)).foregroundStyle(.secondary) }
                            }
                            let sub = [p.subtitle, p.ssh.map { "ssh \($0)" } ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
                            if !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(p.status?.ok == false ? Color.red : .secondary) }
                        }
                        Spacer()
                        if let n = p.tasks, n > 0 { Text(n == 1 ? tr("1 task") : tr("{n} tasks", ["n": n])).font(.caption).foregroundStyle(.secondary) }
                    }
                    .swipeActions {
                        if canRemove(p) { Button(tr("Remove"), role: .destructive) { removingPlace = p } }
                        if canDefault(p) { Button(tr("Default")) { Task { await makeDefault(p) } }.tint(Palette.live) }
                    }
                    .contextMenu {
                        if canDefault(p) { Button(tr("Default for new tasks"), systemImage: "star") { Task { await makeDefault(p) } } }
                        if canRemove(p) { Button(tr("Remove"), systemImage: "trash", role: .destructive) { removingPlace = p } }
                    }
                }
                if admin {
                    Button { placeName = ""; placeSSH = ""; addingPlace = true } label: { Label(tr("Add a machine over SSH"), systemImage: "plus") }
                }
                Button { Task { await checkPlaces() } } label: {
                    HStack { Label(tr("Check again"), systemImage: "arrow.clockwise"); Spacer(); if checking { ProgressView() } }
                }.disabled(checking)
            } else {
                ProgressView()
            }
        } header: { Text(tr("Places")) } footer: {
            Text(tr("Where agents run.") + " " + (admin
                ? tr("Swipe left on a place to make it the default for new tasks, or to remove a machine no task runs on.")
                : tr("An admin of the server adds machines and picks the default.")))
        }
    }

    private func canDefault(_ p: PlaceItem) -> Bool { admin && !p.default && p.mac != true }
    private func canRemove(_ p: PlaceItem) -> Bool { admin && p.ssh != nil && (p.tasks ?? 0) == 0 }

    private var addPlaceSheet: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(tr("Name"), text: $placeName, prompt: Text(tr("Build server"))).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField(tr("SSH host"), text: $placeSSH, prompt: Text(tr("my-server or user@host"))).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                } footer: {
                    Text(tr("A machine the server reaches with SSH (key login, an alias from its ~/.ssh/config or user@host), with an AI CLI installed and signed in. Taskdesk checks it right away."))
                }
                if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            }
            .navigationTitle(tr("Add a place"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { addingPlace = false } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button(tr("Add and check")) { Task { await addPlace() } }
                            .disabled(placeName.trimmingCharacters(in: .whitespaces).isEmpty || placeSSH.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
        }
        .presentationDetents([.medium])
    }

    private func joinSection(_ j: (kind: String, code: String, expires: Date?)) -> some View {
        Section {
            if j.kind == "phone" {
                if let img = qr(j.code) {
                    Image(uiImage: img).interpolation(.none).resizable().scaledToFit().frame(maxWidth: 240).frame(maxWidth: .infinity)
                }
            } else {
                Text(j.code).font(.caption.monospaced()).textSelection(.enabled).lineLimit(4)
                Button(copied ? tr("Copied") : tr("Copy the code"), systemImage: copied ? "checkmark" : "doc.on.doc") {
                    UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: j.code]], options: [.expirationDate: j.expires ?? Date().addingTimeInterval(1800), .localOnly: false])
                    copied = true
                }
                ShareLink(item: j.code) { Label(tr("Send it to the computer"), systemImage: "square.and.arrow.up") }
            }
            Button(tr("Done"), role: .cancel) { join = nil; copied = false }
        } header: {
            Text(j.kind == "phone" ? tr("Scan it with the other phone's Taskdesk app") : tr("Paste it into the desktop app on the computer"))
        } footer: {
            Text(joinFooter(j))
        }
    }

    /// Under the invite link: how long it holds, keep it private, and where it goes on a computer.
    private func joinFooter(_ j: (kind: String, code: String, expires: Date?)) -> String {
        var parts: [String] = []
        if let e = j.expires {
            let time: String = e.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(L10n.shared.locale))
            parts.append(tr("Valid once, until {time}.", ["time": time]))
        } else {
            parts.append(tr("Valid once."))
        }
        parts.append(tr("Keep it private: whoever uses it acts as you."))
        if j.kind != "phone" { parts.append(tr("On the computer: the desktop app's start page, or its menu File › Server › Add Server…")) }
        return parts.joined(separator: " ")
    }

    private func state(_ d: MeshDevice) -> String {
        if d.online { return tr("Online") }
        if let s = d.lastSeen, let at = ISO8601DateFormatter().date(from: s) ?? { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.date(from: s) }() {
            return tr("Seen {when}", ["when": at.formatted(Date.RelativeFormatStyle(presentation: .named, locale: L10n.shared.locale))])
        }
        return tr("Offline")
    }

    private func qr(_ text: String) -> UIImage? { QRImage.make(text) }

    private func load() async {
        async let a: Void = loadMesh()
        async let b: Void = loadPlaces()
        _ = await (a, b)
    }

    private func loadMesh() async {
        guard let api = store.api else { return }
        do { mesh = try await api.mesh(); error = nil } catch { self.error = error.localizedDescription }
    }

    private func loadPlaces() async {
        guard let api = store.api else { return }
        if let p = try? await api.places() { places = p }
    }

    private func checkPlaces() async {
        guard let api = store.api else { return }
        checking = true
        defer { checking = false }
        if let p = try? await api.places(fresh: true) { places = p }
    }

    private func addPlace() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let p = try await api.addPlace(name: placeName.trimmingCharacters(in: .whitespaces), ssh: placeSSH.trimmingCharacters(in: .whitespaces))
            addingPlace = false
            await loadPlaces()
            error = p.status?.ok == false ? "\(p.name): \(p.status?.error ?? tr("not reachable"))" : nil
        } catch { self.error = error.localizedDescription }
    }

    private func removePlace(_ p: PlaceItem) async {
        guard let api = store.api else { return }
        do {
            try await api.removePlace(p.id)
            places?.removeAll { $0.id == p.id }
            error = nil
        } catch { self.error = error.localizedDescription }
        removingPlace = nil
        await loadPlaces()
    }

    private func makeDefault(_ p: PlaceItem) async {
        guard let api = store.api else { return }
        do {
            try await api.defaultPlace(p.id)
            error = nil
        } catch { self.error = error.localizedDescription }
        await loadPlaces()
    }

    private func add(_ kind: String) async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await api.meshJoin(kind)
            let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            join = (kind, r.code, f.date(from: r.expires) ?? ISO8601DateFormatter().date(from: r.expires))
            copied = false
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func remove(_ d: MeshDevice) async {
        guard let api = store.api else { return }
        do {
            try await api.meshRemove(d.id)
            mesh?.devices.removeAll { $0.id == d.id }
            await loadMesh()
        } catch { self.error = error.localizedDescription }
        removing = nil
    }
}

/// A QR code of a text (a join code), sharp at any size (draw it with `.interpolation(.none)`). Also the setup
/// checklist's computer code (OnboardingChecklist.swift).
enum QRImage {
    static func make(_ text: String) -> UIImage? {
        let f = CIFilter.qrCodeGenerator()
        f.message = Data(text.utf8)
        f.correctionLevel = "M"
        guard let out = f.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)), let cg = CIContext().createCGImage(out, from: out.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}
