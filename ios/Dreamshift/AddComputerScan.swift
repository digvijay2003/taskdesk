import SwiftUI

/// "Connect from my phone": a computer's code (Pairing.addComputer), scanned here (AddComputerScanView) only: a link
/// opened from outside (a message, a web page) is not taken, so nobody can phish a join with one. The phone asks first, then the server sends
/// the computer an invite to the person's Dreamshift network, sealed to that computer; the computer confirms it itself.
struct AddComputerCode: Identifiable, Equatable {
    var claim: String
    /// The computer's X25519 public key (`k`): the server seals the invite to it.
    var key: String
    var name: String
    var id: String { claim }

    init?(url: URL) {
        guard let c = Pairing.addComputer(url: url) else { return nil }
        claim = c.claim
        key = c.key
        name = c.name
    }

    /// A scanned text (the QR code's content).
    init?(text: String) {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)) else { return nil }
        self.init(url: url)
    }

    /// The question before the invite goes out.
    var question: String {
        name.isEmpty ? tr("Add this computer to your Dreamshift network?") : tr("Add “{name}” to your Dreamshift network?", ["name": name])
    }

    /// The line under the question.
    static var note: String { tr("Whoever uses that computer gets full access to your Dreamshift. Add only a computer in front of you, never a code someone sent you.") }

    /// Sends the invite (POST /api/mesh/join with the claim and the key): nil when it went out, else the sentence to show (the
    /// server's own, e.g. a code that ran out).
    @MainActor func send(_ store: Store) async -> String? {
        guard let api = store.api, store.pairing?.isDemo != true else { return AddComputerCode.notPaired }
        do {
            let r = try await api.meshJoinClaim(claim, key: key)
            return r.sent == true ? nil : tr("The server did not send the invite. Try again.")
        } catch {
            return error.localizedDescription
        }
    }

    /// The phone is not connected to a Dreamshift (or shows the demo): there is no network to add the computer to.
    static var notPaired: String { tr("Connect this phone to your Dreamshift first, then scan the computer's code again.") }
}

/// Settings › Environments › Add › Add computer › Scan code from the computer: the camera reads the QR code the desktop
/// app shows under "Connect from my phone" (web/ServerWizard.tsx), asks, and sends the invite. The same camera states
/// as the pairing screen (PairView): asked on first show, denied → Open Settings, no camera → the pasted code instead.
/// A wrong code shows a short note and scanning goes on. `onSent`: the invite went out (the caller closes the sheet
/// and says to confirm on the computer). `onPaste`: Get a code to paste instead (the caller closes the sheet and makes
/// the desktop paste code, the older way).
struct AddComputerScanView: View {
    @EnvironmentObject var store: Store
    @Environment(\.scenePhase) private var phase
    var onClose: () -> Void
    var onSent: () -> Void
    var onPaste: () -> Void
    @State private var camera = CameraAccess.current
    /// The last code in the picture was not a computer's code.
    @State private var wrongCode = false
    /// A computer's code, waiting for the person's Add.
    @State private var pending: AddComputerCode?
    @State private var sending = false
    /// Why the last invite did not go out.
    @State private var error: String?
    /// The code that is asking, and the one the person cancelled (not asked again while it stays in the picture).
    @State private var round = ScanRound()

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(tr("Point the camera at the QR code under “Connect using phone” in the desktop app on the computer."))
                        .font(.callout)
                    cameraView
                        .listRowInsets(EdgeInsets())
                    if let error {
                        Text(tr("Could not add the computer: {error}", ["error": error]))
                            .font(.footnote).foregroundStyle(Palette.danger)
                    }
                }
                Section {
                    Button(tr("Get a code to paste instead")) { onPaste() }
                        .disabled(sending)
                }
            }
            .navigationTitle(tr("Scan code from the computer"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { onClose() } }
            }
            .task { camera = await CameraAccess.request() }
            // Back from Settings with the camera allowed: scan at once.
            .onChange(of: phase) { _, p in if p == .active { camera = CameraAccess.current } }
            .alert(pending?.question ?? "", isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } }), presenting: pending) { code in
                Button(tr("Add")) { add(code) }
                Button(tr("Cancel"), role: .cancel) { round.cancel() }
            } message: { _ in
                Text(AddComputerCode.note)
            }
        }
    }

    /// The camera stays in place while the invite goes out (a new scanner would read the same code again at once).
    @ViewBuilder private var cameraView: some View {
        switch camera {
        case .granted:
            QRScanner(onCode: { text in scanned(text) }, onSeen: { text in round.seen(text) })
                .aspectRatio(1, contentMode: .fit)
                .overlay(alignment: .bottom) {
                    if sending {
                        note(tr("Sending the invite…")).shimmer()
                    } else if wrongCode {
                        note(tr("Not a Dreamshift computer code"))
                    }
                }
                .accessibilityLabel(tr("Camera, scanning for the computer's QR code"))
        case .unknown:
            Color.black.aspectRatio(1, contentMode: .fit)
        case .denied:
            VStack(alignment: .leading, spacing: 8) {
                Text(tr("Dreamshift may not use the camera, so it cannot scan the code. Allow it in Settings, or get a code to paste below."))
                    .font(.callout).foregroundStyle(Palette.inkMuted)
                Button(tr("Open Settings")) {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
            }
            .padding()
        case .unavailable:
            Text(tr("This {device} has no camera to scan with. Get a code to paste below.", ["device": Device.name]))
                .font(.callout).foregroundStyle(Palette.inkMuted)
                .padding()
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .padding(.horizontal, 12).padding(.vertical, 6)
            .background(.regularMaterial, in: Capsule())
            .padding(12)
    }

    /// A computer's code asks first; anything else shows the note and scanning goes on.
    private func scanned(_ text: String) {
        guard pending == nil, !sending, !round.skips(text) else { return }
        guard let code = AddComputerCode(text: text) else {
            wrongCode = true
            return
        }
        wrongCode = false
        error = nil
        Haptics.success()
        round.current = text
        pending = code
    }

    private func add(_ code: AddComputerCode) {
        sending = true
        error = nil
        Task {
            let failed = await code.send(store)
            sending = false
            if let failed {
                error = failed
                Haptics.error()
            } else {
                Haptics.success()
                onSent()
            }
        }
    }
}

/// After Cancel on the question, the same code would be read again at once (the scanner reports a code again after a
/// frame without it) and the question would come back. So the cancelled code's text is ignored while it stays in the
/// picture and until it was out of it for 2 s; another code ends that at once (Android's scanRound). A class, so a
/// camera frame does not draw the view again.
private final class ScanRound {
    static let gap: TimeInterval = 2
    /// The text of the code the question is about.
    var current: String?
    private var ignored: String?
    private var lastSeen = Date.distantPast

    func cancel() {
        ignored = current
        current = nil
        lastSeen = Date()
    }

    /// Every camera frame (after `skips` for a code that came into the picture).
    func seen(_ text: String?) {
        guard let ignored, text == ignored else { return }
        if Date().timeIntervalSince(lastSeen) < ScanRound.gap { lastSeen = Date() } else { self.ignored = nil }
    }

    /// Whether `text` is the cancelled code, still in the picture or back within the gap.
    func skips(_ text: String) -> Bool {
        guard let ignored else { return false }
        if text == ignored, Date().timeIntervalSince(lastSeen) < ScanRound.gap {
            lastSeen = Date()
            return true
        }
        self.ignored = nil
        return false
    }
}
