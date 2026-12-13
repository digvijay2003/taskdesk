import SwiftUI

/// The first screen of an app that is not paired (docs/phone-setup.md "The first screen"), the same question as the
/// desktop app's welcome tour (`web/TourWhere.tsx`): "Do you already have a Taskdesk server?". No › Create my server
/// (CreateServerView), Yes › the code scanner (PairView), Taskdesk Cloud comes later, the demo below.
@MainActor
struct WelcomeView: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var engine = PhoneSetupEngine.shared
    @State private var choice: Choice = .create
    @State private var path: [Route] = []
    @State private var joining = false
    @State private var joinError: String?

    enum Choice { case create, code, cloud }
    enum Route: Hashable { case code, create }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(tr("Welcome")).font(.largeTitle.weight(.bold)).foregroundStyle(Palette.ink)
                        Text(tr("Agents that work for you. Let's start.")).font(.body).foregroundStyle(Palette.inkMuted)
                    }
                    .padding(.top, 24)

                    if engine.hasSetup {
                        Button { path.append(.create) } label: {
                            HStack(spacing: 12) {
                                ProgressView().controlSize(.small)
                                Text(tr("Your server is being set up")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                                Spacer()
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                            }
                            .padding(14).raisedCard()
                        }
                        .buttonStyle(PressableStyle())
                    }

                    Text(tr("Do you already have a Taskdesk server?")).font(.headline).foregroundStyle(Palette.ink)
                    VStack(spacing: 10) {
                        radio(.create, tr("No, set one up for me"), tr("Taskdesk creates it at a provider of your choice"))
                        radio(.code, tr("Yes, I have a code"), tr("Scan the QR code or paste the link"))
                        radio(.cloud, tr("Taskdesk Cloud"), tr("Coming soon"), disabled: true)
                    }

                    Button { go() } label: {
                        Text(tr("Continue")).font(.headline).frame(maxWidth: .infinity).frame(height: 48)
                            .background(Palette.ink, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .foregroundStyle(Palette.onInk)
                    }
                    .buttonStyle(PressableStyle())

                    Button(tr("Try the demo")) { store.startDemo() }
                        .font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                        .frame(maxWidth: .infinity)
                }
                .padding(20)
            }
            .background(Palette.bg)
            .navigationDestination(for: Route.self) { r in
                switch r {
                case .code: PairView()
                case .create: CreateServerView()
                }
            }
        }
        // The new server's join code (the setup watch): join it only on the person's yes, like a link from elsewhere.
        .alert(tr("Connect to your new server?"), isPresented: Binding(get: { engine.join != nil && !joining && joinError == nil }, set: { if !$0 && !joining { engine.join = nil } }), presenting: engine.join) { offer in
            Button(tr("Connect")) { connect(offer) }
            Button(tr("Not now"), role: .cancel) {}
        } message: { offer in
            Text(tr("Taskdesk at {control} ({ip}). Connect only to your own server.", ["control": offer.control, "ip": offer.ip]))
        }
        .alert(tr("Cannot connect"), isPresented: Binding(get: { joinError != nil }, set: { if !$0 { joinError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(joinError ?? "") }
    }

    private func radio(_ c: Choice, _ title: String, _ subtitle: String, disabled: Bool = false) -> some View {
        Button { choice = c } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: choice == c ? "largecircle.fill.circle" : "circle")
                    .font(.title3).foregroundStyle(choice == c ? Palette.ink : Palette.inkFaint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                    Text(subtitle).font(.footnote).foregroundStyle(Palette.inkMuted)
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .raisedCard()
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(choice == c ? Palette.ink : Color.clear, lineWidth: 1.5))
            .opacity(disabled ? 0.5 : 1)
        }
        .buttonStyle(PressableStyle())
        .disabled(disabled)
        .accessibilityAddTraits(choice == c ? .isSelected : [])
    }

    private func go() {
        switch choice {
        case .create: path.append(.create)
        case .code: path.append(.code)
        case .cloud: break
        }
    }

    private func connect(_ offer: PhoneSetupEngine.JoinOffer) {
        guard let url = URL(string: offer.code), let p = Pairing.from(url: url) else {
            engine.join = nil
            joinError = tr("Not a Taskdesk connection code")
            return
        }
        joining = true
        Task {
            do {
                try await store.join(p)
                engine.join = nil
                engine.forget(joined: true)
            } catch {
                joinError = error.localizedDescription
            }
            joining = false
        }
    }
}

/// Create my server (docs/phone-setup.md): draws what the engine's flow says (CreateServer.swift) and sends the
/// person's actions back. The provider, its API token, the plan, Create; then the setup, live, until its join code.
@MainActor
struct CreateServerView: View {
    @ObservedObject private var engine = PhoneSetupEngine.shared
    @Environment(\.dismiss) private var dismiss
    @State private var token = ""
    @State private var canPaste = false
    @State private var copied = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                content
                if let f = engine.failure { Text(f).font(.footnote).foregroundStyle(Palette.danger) }
            }
            .padding(20)
        }
        .background(Palette.bg)
        .navigationTitle(tr("Create my server"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button { back() } label: { Label(tr("Back"), systemImage: "chevron.left") }
                    .disabled(engine.model?.creating == true && engine.watch == nil && engine.ended == nil)
            }
        }
        .onAppear {
            engine.open()
            canPaste = UIPasteboard.general.hasStrings
        }
        .onChange(of: engine.left) { _, _ in dismiss() }
    }

    @ViewBuilder private var content: some View {
        if let end = engine.ended {
            endView(end)
        } else if let w = engine.watch {
            WatchView(watch: w, copied: $copied)
        } else if let m = engine.model {
            switch m.step {
            case "provider": providerStep(m)
            case "token": tokenStep(m)
            case "plan": planStep(m)
            case "done": waiting
            default: busyStep(m)
            }
        } else {
            waiting
        }
    }

    private var waiting: some View {
        HStack(spacing: 10) { ProgressView(); Text(tr("One moment…")).font(.footnote).foregroundStyle(Palette.inkMuted) }
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func back() {
        if engine.ended != nil {
            engine.clearEnded()
            return dismiss()
        }
        if engine.watch != nil { return dismiss() }
        if let m = engine.model, m.step == "token" || m.step == "plan" {
            token = ""
            return engine.act("back")
        }
        if engine.model?.creating != true { engine.act("cancel") }
        dismiss()
    }

    // MARK: Steps

    private func providerStep(_ m: CreateModel) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            providerSection(tr("Taskdesk creates it for you"), m.providers.filter { $0.kind != "setup" }, m)
            providerSection(tr("With steps"), m.providers.filter { $0.kind == "setup" }, m)
            pendingBlock(m)
            errorLine(m)
            primary(tr("Continue")) { engine.act("next") }
        }
    }

    @ViewBuilder private func providerSection(_ title: String, _ list: [CreateModel.Provider], _ m: CreateModel) -> some View {
        if !list.isEmpty {
            Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            ForEach(list) { p in
                Button { engine.act("provider", ["id": p.id]) } label: {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: m.provider == p.id ? "largecircle.fill.circle" : "circle")
                            .font(.title3).foregroundStyle(m.provider == p.id ? Palette.ink : Palette.inkFaint)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.name).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                            if !p.note.isEmpty { Text(tr(p.note)).font(.footnote).foregroundStyle(Palette.inkMuted) }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(14).raisedCard()
                }
                .buttonStyle(PressableStyle())
            }
        }
    }

    private func tokenStep(_ m: CreateModel) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Notice(tone: .info) {
                Text(tr("Taskdesk needs an API token of {provider} once. It stays in this app's memory until the server exists and is never saved.", ["provider": m.providerName]))
            }
            if let u = URL(string: m.tokenUrl), PhoneSetupRules.allowed(u) {
                Button { UIApplication.shared.open(u) } label: {
                    HStack(spacing: 10) {
                        Text("1").font(.caption.weight(.bold)).foregroundStyle(Palette.inkMuted)
                            .frame(width: 20, height: 20).overlay(Circle().strokeBorder(Palette.line))
                        Text(tr("Open the token page")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                        Spacer()
                        Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Palette.inkFaint)
                    }
                    .padding(14).raisedCard()
                }
                .buttonStyle(PressableStyle())
            }
            if !m.tokenHelp.isEmpty { Text(tr(m.tokenHelp)).font(.footnote).foregroundStyle(Palette.inkMuted) }
            HStack(spacing: 8) {
                SecureField(m.tokenMasked.isEmpty ? tr("API token") : m.tokenMasked, text: $token)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .textContentType(.password)
                    .submitLabel(.continue).onSubmit(sendToken)
                    .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                Button { paste() } label: { Image(systemName: "doc.on.clipboard") }
                    .accessibilityLabel(tr("Paste token"))
            }
            if canPaste && token.isEmpty {
                Button(tr("Paste token")) { paste() }.font(.footnote.weight(.semibold))
            }
            busyLine(m)
            errorLine(m)
            primary(tr("Continue"), disabled: token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !m.busy.isEmpty) { sendToken() }
        }
    }

    private func planStep(_ m: CreateModel) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            if m.kind == "setup" {
                if m.vps.isEmpty {
                    Text(tr("No VPS waits for its setup at {provider}.", ["provider": m.providerName])).font(.footnote).foregroundStyle(Palette.inkMuted)
                } else {
                    Text(tr("Pick the VPS to set up")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                }
                ForEach(m.vps) { v in
                    choiceRow(selected: m.vpsId == v.id, title: v.hostname.isEmpty ? v.id : v.hostname,
                              subtitle: [v.plan, v.specShown, v.ip].filter { !$0.isEmpty }.joined(separator: " · ")) { engine.act("vps", ["id": v.id]) }
                }
                Button(tr("Load again")) { engine.act("reload") }.font(.footnote.weight(.semibold))
                if let u = URL(string: m.buyUrl), PhoneSetupRules.allowed(u) {
                    Button(tr("Buy a VPS at {provider}", ["provider": m.providerName])) { UIApplication.shared.open(u) }.font(.footnote.weight(.semibold))
                }
            } else {
                if !m.regions.isEmpty {
                    Picker(tr("Region"), selection: Binding(get: { m.region }, set: { engine.act("region", ["id": $0]) })) {
                        ForEach(m.regions) { r in Text(r.label).tag(r.id) }
                    }
                    .pickerStyle(.menu)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
                }
                Text(tr("Size")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                ForEach(m.tiers) { t in
                    choiceRow(selected: m.tier == t.id, title: t.label, subtitle: t.note.isEmpty ? "" : tr(t.note), trailing: t.available ? t.price : tr("Not sold in this region")) {
                        engine.act("tier", ["id": t.id])
                    }
                    .disabled(!t.available)
                    .opacity(t.available ? 1 : 0.5)
                }
            }
            pendingBlock(m)
            busyLine(m)
            errorLine(m)
            primary(m.kind == "setup" ? tr("Set up this server") : m.price.isEmpty ? tr("Create server") : tr("Create server · {price}", ["price": m.price]), disabled: m.creating || !m.busy.isEmpty) {
                engine.act("create")
            }
            Text(tr("{provider} bills you directly. One server per tap.", ["provider": m.providerName]))
                .font(.caption).foregroundStyle(Palette.inkFaint)
        }
    }

    private func busyStep(_ m: CreateModel) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            busyLine(m)
            errorLine(m)
            if m.step == "failed" {
                primary(tr("Back")) { back() }
            }
        }
    }

    private func endView(_ w: WatchState) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(tr(w.title.isEmpty ? "The setup ended" : w.title)).font(.title3.weight(.semibold)).foregroundStyle(Palette.ink)
            if !w.body.isEmpty { Text(tr(w.body)).font(.callout).foregroundStyle(Palette.inkMuted).textSelection(.enabled) }
            primary(tr("Back")) { back() }
        }
    }

    // MARK: Parts

    @ViewBuilder private func pendingBlock(_ m: CreateModel) -> some View {
        if let p = m.pending {
            VStack(alignment: .leading, spacing: 10) {
                Notice(tone: .warn) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(tr("A server creation at {provider} did not finish.", ["provider": p.providerName]))
                        if !p.serverName.isEmpty { Text(tr("Server: {name}", ["name": p.serverName])) }
                        Text(!p.blocked.isEmpty || !p.same ? tr("Check its console, then forget it here.") : tr("Create finds its server instead of making a second one."))
                    }
                }
                HStack(spacing: 14) {
                    if let u = URL(string: p.consoleUrl), PhoneSetupRules.allowed(u) {
                        Button(tr("Open the console")) { UIApplication.shared.open(u) }
                    }
                    if m.confirmForget {
                        Button(tr("Forget it for good"), role: .destructive) { engine.act("forget", ["sure": "1"]) }
                        Button(tr("Keep it")) { engine.act("unforget") }
                    } else {
                        Button(tr("Forget it")) { engine.act("forget") }
                    }
                }
                .font(.footnote.weight(.semibold))
                if m.confirmForget {
                    Text(tr("Only when no server was made, or you deleted it: Taskdesk then no longer looks for it.")).font(.caption).foregroundStyle(Palette.inkMuted)
                }
            }
        }
    }

    @ViewBuilder private func busyLine(_ m: CreateModel) -> some View {
        if !m.busy.isEmpty {
            HStack(spacing: 10) { ProgressView(); Text(m.busyShown).font(.footnote).foregroundStyle(Palette.inkMuted) }
        }
    }

    @ViewBuilder private func errorLine(_ m: CreateModel) -> some View {
        if !m.error.isEmpty { Text(m.errorShown).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
    }

    private func choiceRow(selected: Bool, title: String, subtitle: String, trailing: String = "", action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: selected ? "largecircle.fill.circle" : "circle")
                    .font(.title3).foregroundStyle(selected ? Palette.ink : Palette.inkFaint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                    if !subtitle.isEmpty { Text(subtitle).font(.footnote).foregroundStyle(Palette.inkMuted) }
                }
                Spacer(minLength: 0)
                if !trailing.isEmpty { Text(trailing).font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink) }
            }
            .padding(14).raisedCard()
        }
        .buttonStyle(PressableStyle())
    }

    private func primary(_ title: String, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.headline).frame(maxWidth: .infinity).frame(height: 48)
                .background(Palette.ink, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .foregroundStyle(Palette.onInk)
        }
        .buttonStyle(PressableStyle())
        .disabled(disabled)
        .opacity(disabled ? 0.5 : 1)
    }

    private func paste() {
        if let s = UIPasteboard.general.string { token = s.trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    /// The token goes to the page once and leaves the field at once (never kept in this view).
    private func sendToken() {
        let t = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        engine.act("token", token: t)
        token = ""
    }
}

/// The setup of the new server, live (setupclaim.cjs `viewOf`): its steps, a firewall fix, and a text for an agent
/// when it stopped.
struct WatchView: View {
    let watch: WatchState
    @Binding var copied: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !watch.steps.isEmpty {
                ProgressView(value: Double(watch.doneSteps), total: Double(max(watch.steps.count, 1))).tint(Palette.ink)
            }
            Text(tr(watch.title)).font(.title3.weight(.semibold)).foregroundStyle(Palette.ink)
            if !watch.body.isEmpty { Text(tr(watch.body)).font(.callout).foregroundStyle(Palette.inkMuted).textSelection(.enabled) }
            VStack(alignment: .leading, spacing: 10) {
                ForEach(watch.steps) { s in
                    HStack(alignment: .top, spacing: 10) {
                        icon(s.status).frame(width: 20, height: 20)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr(s.label)).font(.subheadline).foregroundStyle(s.status == "pending" ? Palette.inkMuted : Palette.ink)
                            if !s.text.isEmpty { Text(s.text).font(.caption).foregroundStyle(s.status == "failed" ? Palette.danger : Palette.inkMuted) }
                        }
                    }
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
            if let fix = watch.fix {
                Notice(tone: .warn) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(tr("Open these ports in {name}'s firewall: {ports}", ["name": fix.name, "ports": fix.ports])).fontWeight(.semibold)
                        Text(tr(fix.text)).font(.caption)
                    }
                }
            }
            if !watch.error.isEmpty { Text(watch.error).font(.footnote).foregroundStyle(Palette.danger) }
            if watch.needsHelp {
                Button {
                    UIPasteboard.general.string = PhoneSetupRules.agentText(watch)
                    copied = true
                } label: {
                    Label(copied ? tr("Copied") : tr("Copy for my agent"), systemImage: copied ? "checkmark" : "doc.on.doc")
                        .font(.subheadline.weight(.semibold))
                }
            }
            Text(tr("This takes about 10 minutes. You can close the app: it goes on when you open it again."))
                .font(.caption).foregroundStyle(Palette.inkFaint)
        }
    }

    @ViewBuilder private func icon(_ status: String) -> some View {
        switch status {
        case "done": Image(systemName: "checkmark.circle.fill").foregroundStyle(Palette.live)
        case "running": ProgressView().controlSize(.small)
        case "failed": Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.danger)
        default: Image(systemName: "circle").font(.caption2).foregroundStyle(Palette.inkFaint)
        }
    }
}
