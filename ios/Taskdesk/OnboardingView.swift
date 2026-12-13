import SwiftUI

// The welcome tour on the phone (docs/phone-setup.md "The tour and the checklist"): the server's own tour
// (`GET`/`POST /api/onboarding`, server/onboarding.ts) with the phone's screens: name, use, model, GitHub, the cards.
// Finishing starts the setup session, whose chat has the checklist (OnboardingChecklist.swift).

/// `GET /api/onboarding`: the steps and the one to show.
struct TourState: Decodable, Equatable {
    struct Step: Decodable, Equatable { var id: String; var state: String }
    var steps: [Step]
    var current: String?
    var finished: Bool
    /// After `finish` with `then: "agent"`: the setup session's task.
    var task: String?
    /// After `finish`: why no setup session started.
    var note: String?
}

/// `GET /api/github/login/<id>` (server/ghdevice.ts): the sign-in's one-time code and GitHub's device page.
struct GithubDeviceLogin: Decodable, Equatable {
    var code: String?
    var url: String
    var done: Bool
    var ok: Bool
}

/// `GET /api/github/app`: where the person picks the repositories the agents may use.
struct GithubAppInfo: Decodable {
    var installUrl: String?
    var signedIn: Bool?
}

extension API {
    func onboarding() async throws -> TourState {
        try JSONDecoder().decode(TourState.self, from: await send("/api/onboarding"))
    }

    func onboarding(_ body: [String: Any]) async throws -> TourState {
        try JSONDecoder().decode(TourState.self, from: await send("/api/onboarding", method: "POST", body: body, timeout: 60))
    }

    /// Starts the GitHub sign-in by device code (never stars the repository from here); the terminal's id.
    func githubLogin() async throws -> String {
        let o = try JSONSerialization.jsonObject(with: await send("/api/github/login", method: "POST", body: ["star": false])) as? [String: Any]
        guard let id = o?["terminalId"] as? String, !id.isEmpty else { throw APIError.http(500, tr("GitHub did not start the sign-in.")) }
        return id
    }

    func githubLoginState(_ id: String) async throws -> GithubDeviceLogin {
        let safe = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try JSONDecoder().decode(GithubDeviceLogin.self, from: await send("/api/github/login/\(safe)"))
    }

    func githubApp() async throws -> GithubAppInfo {
        try JSONDecoder().decode(GithubAppInfo.self, from: await send("/api/github/app"))
    }
}

/// Shows the tour once per start of the app, over the task list, when the server says it is not finished (a paired
/// server, not the demo).
struct OnboardingGate: ViewModifier {
    let store: Store
    @State private var show = false
    /// The servers whose tour was looked at since the app started.
    @MainActor private static var checked: Set<String> = []

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: $show) { OnboardingView { show = false }.environmentObject(store) }
            .task { await check() }
    }

    @MainActor private func check() async {
        guard let p = store.pairing, !p.isDemo, let api = store.api else { return }
        let key = p.mesh?.control ?? "\(p.host):\(p.port)"
        guard !Self.checked.contains(key), let tour = try? await api.onboarding() else { return }
        Self.checked.insert(key)
        if !tour.finished, tour.current != nil { show = true }
    }
}

@MainActor
struct OnboardingView: View {
    @EnvironmentObject var store: Store
    let close: () -> Void
    static let screens = ["hello", "use", "model", "github", "intro"]

    @State private var tour: TourState?
    @State private var busy = false
    @State private var error: String?
    @State private var name = ""
    @State private var everyday = true
    @State private var dev = true
    @State private var showAccounts = false
    @State private var accountAdded = false
    @State private var gh: GithubDeviceLogin?
    @State private var ghPoll: Task<Void, Never>?
    @State private var ghSignedIn = false
    @State private var installUrl: String?
    @State private var copied = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let tour, let current = tour.current {
                        let n = (tour.steps.firstIndex { $0.id == current } ?? 0) + 1
                        Text(tr("Step {n} of {total}", ["n": n, "total": tour.steps.count]))
                            .font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                        screen(current)
                    } else {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                    }
                    if let error { Text(error).font(.footnote).foregroundStyle(Palette.danger).textSelection(.enabled) }
                }
                .padding(20)
            }
            .background(Palette.bg)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let current = tour?.current {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(tr("Skip")) { Task { await skip(current) } }.disabled(busy)
                    }
                }
            }
        }
        .task { await begin() }
        .onDisappear { ghPoll?.cancel() }
        .sheet(isPresented: $showAccounts, onDismiss: {
            if accountAdded { Task { await done("model") } }
        }) {
            AddAccountsView(onChange: { accountAdded = true }).environmentObject(store)
        }
    }

    // MARK: Screens

    @ViewBuilder private func screen(_ id: String) -> some View {
        switch id {
        case "hello": hello
        case "use": use
        case "model": model
        case "github": github
        default: intro
        }
    }

    private var hello: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(tr("What should Taskdesk call you?"))
            TextField(tr("Your first name"), text: $name)
                .textContentType(.givenName).submitLabel(.continue)
                .onSubmit { Task { await sendName() } }
                .padding(12).overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.line))
            primary(tr("Continue")) { await sendName() }
        }
    }

    private var use: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(tr("How will you use Taskdesk?"))
            VStack(spacing: 0) {
                Toggle(tr("Everyday work"), isOn: $everyday).padding(14)
                Divider()
                Toggle(tr("Coding"), isOn: $dev).padding(14)
            }
            .raisedCard()
            primary(tr("Continue"), disabled: !everyday && !dev) { await done("use", ["everyday": everyday, "dev": dev]) }
        }
    }

    private var model: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(tr("Which model should your agents use?"))
            Button { accountAdded = false; showAccounts = true } label: {
                row(title: "Claude", subtitle: tr("Pro or Max, sign in in the browser"), icon: "chevron.right")
            }
            .buttonStyle(PressableStyle())
            row(title: tr("Other providers"), subtitle: tr("Settings › Accounts on any device"), icon: nil)
            primary(tr("Continue")) { await done("model") }
        }
    }

    private var github: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(tr("Sign in to GitHub"))
            Text(tr("Taskdesk sends bug reports through GitHub, and your agents code in the repositories you pick."))
                .font(.callout).foregroundStyle(Palette.inkMuted)
            if ghSignedIn {
                Label(tr("Signed in to GitHub."), systemImage: "checkmark.circle.fill").foregroundStyle(Palette.live)
                if let s = installUrl, let u = URL(string: s), u.scheme == "https" {
                    Button(tr("Pick repositories")) { UIApplication.shared.open(u) }.font(.subheadline.weight(.semibold))
                }
                primary(tr("Continue")) { await done("github") }
            } else if let g = gh, let code = g.code {
                Text(tr("Type this code on GitHub:")).font(.footnote).foregroundStyle(Palette.inkMuted)
                Text(code).font(.system(.largeTitle, design: .monospaced).weight(.bold)).foregroundStyle(Palette.ink).textSelection(.enabled)
                HStack(spacing: 16) {
                    Button {
                        UIPasteboard.general.string = code
                        copied = true
                    } label: { Label(copied ? tr("Copied") : tr("Copy"), systemImage: copied ? "checkmark" : "doc.on.doc") }
                    if let u = URL(string: g.url), u.host == "github.com" {
                        Button(tr("Open github.com/login/device")) { UIApplication.shared.open(u) }
                    }
                }
                .font(.subheadline.weight(.semibold))
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text(tr("Waiting for GitHub…")).font(.footnote).foregroundStyle(Palette.inkMuted) }
            } else if gh != nil || busy {
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text(tr("Starting…")).font(.footnote).foregroundStyle(Palette.inkMuted) }
            } else {
                primary(tr("Sign in")) { await startGithub() }
            }
        }
    }

    private var intro: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading(tr("How Taskdesk works"))
            card("checklist", tr("Tasks"), tr("Each task is an agent that works until it is done or needs you."))
            card("bell.badge", tr("Cards and Needs you"), tr("When an agent needs you, a card lands in Needs you. Answer it right there."))
            card("iphone", tr("This phone"), tr("Approvals, sign-ins and a push when a task needs you."))
            primary(tr("Start setup")) { await finish(then: "agent") }
        }
    }

    // MARK: Parts

    private func heading(_ text: String) -> some View {
        Text(text).font(.title2.weight(.bold)).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
    }

    private func row(title: String, subtitle: String, icon: String?) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                Text(subtitle).font(.footnote).foregroundStyle(Palette.inkMuted)
            }
            Spacer(minLength: 0)
            if let icon { Image(systemName: icon).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkFaint) }
        }
        .padding(14).raisedCard()
    }

    private func card(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol).font(.title3).foregroundStyle(Palette.ink).frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                Text(text).font(.callout).foregroundStyle(Palette.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(14).raisedCard()
    }

    private func primary(_ title: String, disabled: Bool = false, action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            Text(title).font(.headline).frame(maxWidth: .infinity).frame(height: 48)
                .background(Palette.ink, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .foregroundStyle(Palette.onInk)
        }
        .buttonStyle(PressableStyle())
        .disabled(disabled || busy)
        .opacity(disabled || busy ? 0.5 : 1)
    }

    // MARK: Actions

    /// Registers the phone's screens, then shows the step the server names.
    private func begin() async {
        guard tour == nil else { return }
        await post(["action": "steps", "steps": Self.screens])
        if let t = tour, t.finished || t.current == nil { close() }
    }

    /// One POST; the answer is the tour as it is now. Errors (a 409 with the server's reason) show on the screen.
    @discardableResult
    private func post(_ body: [String: Any]) async -> Bool {
        guard let api = store.api, !busy else { return false }
        busy = true
        defer { busy = false }
        do {
            tour = try await api.onboarding(body)
            error = nil
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    private func done(_ step: String, _ value: Any? = nil) async {
        var body: [String: Any] = ["step": step, "action": "done"]
        if let value { body["value"] = value }
        if await post(body) { await afterStep() }
    }

    private func skip(_ step: String) async {
        ghPoll?.cancel()
        if await post(["step": step, "action": "skip"]) { await afterStep() }
    }

    /// Every step done or skipped: the tour ends without a setup session (Start setup is on the last screen).
    private func afterStep() async {
        copied = false
        guard let t = tour, !t.finished, t.current == nil else { return }
        await finish(then: "none")
    }

    private func sendName() async {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if n.isEmpty { await skip("hello") } else { await done("hello", n) }
    }

    /// Finish: with `then: "agent"` the server starts the setup session, which opens here.
    private func finish(then: String) async {
        guard await post(["action": "finish", "then": then]) else { return }
        let task = tour?.task
        let note = tour?.note
        close()
        if let note, !note.isEmpty { store.show(note) }
        guard let task else { return }
        _ = await store.refresh()
        Push.shared.openTask = task
    }

    private func startGithub() async {
        guard let api = store.api else { return }
        error = nil
        busy = true
        defer { busy = false }
        do {
            let id = try await api.githubLogin()
            gh = GithubDeviceLogin(code: nil, url: "", done: false, ok: false)
            ghPoll?.cancel()
            ghPoll = Task { await pollGithub(api, id) }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The sign-in's state every 2 s until it ends.
    private func pollGithub(_ api: API, _ id: String) async {
        while !Task.isCancelled {
            if let s = try? await api.githubLoginState(id) {
                gh = s
                if s.done {
                    if s.ok {
                        ghSignedIn = true
                        installUrl = (try? await api.githubApp())?.installUrl
                    } else {
                        gh = nil
                        error = tr("The sign-in did not finish. Try again.")
                    }
                    return
                }
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }
}
