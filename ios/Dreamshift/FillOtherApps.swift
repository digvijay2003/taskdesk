import AuthenticationServices
import SwiftUI
import UIKit

/// Settings › Passwords and keys › Fill in other apps (web/settings.cases.json; Android's `FillServiceRow`): Dreamshift's
/// own vaults as the phone's AutoFill provider (ios/DreamshiftAutoFill: logins, passkeys, verification codes). Only iOS
/// turns a provider on, so the block shows whether it is on (ASCredentialIdentityStore's `isEnabled`, read again each
/// time the app comes back), the steps in iOS Settings, and buttons: from iOS 18 "Use for AutoFill" asks right here
/// (ASSettingsHelper.requestToTurnOnCredentialProviderExtension); "Open AutoFill settings" opens iOS's AutoFill page
/// (ASSettingsHelper.openCredentialProviderAppSettings), or the app's own settings page when iOS refuses that.
struct FillOtherAppsSection: View {
    @Environment(\.scenePhase) private var scenePhase
    /// Dreamshift is on as an AutoFill provider; nil until read.
    @State private var on: Bool?
    /// This phone has the key the vaults open with (set up with website logins).
    @State private var hasKey = true
    @State private var asking = false

    var body: some View {
        Section {
            Text(status).font(.footnote).foregroundStyle(.secondary)
            if hasKey {
                if on == false {
                    Text(steps).font(.footnote).foregroundStyle(.secondary)
                    if #available(iOS 18.0, *) {
                        Button(tr("Use for AutoFill")) { Task { await turnOn() } }.disabled(asking)
                    }
                }
                Button(tr("Open AutoFill settings")) { Task { await FillOtherApps.openSettings() } }
            }
        } header: {
            Text(tr(SettingsTree.Passwords.fillOtherApps))
        }
        .task { await refresh() }
        .onChange(of: scenePhase) { _, p in if p == .active { Task { await refresh() } } }
    }

    private var status: String {
        if !hasKey { return tr("Set up website logins above first: the vaults open with this phone's own key.") }
        switch on {
        case true?: return tr("On. Apps and Safari suggest your Dreamshift logins, passkeys and codes; each fill asks for {biometry}.", ["biometry": Biometry.name])
        default: return tr("Apps and Safari can fill logins, passkeys and codes from your Dreamshift vaults. Each fill asks for {biometry}.", ["biometry": Biometry.name])
        }
    }

    /// Where iOS keeps the switch (it moved in iOS 18).
    private var steps: String {
        if #available(iOS 18.0, *) { return tr("In iOS Settings: General › AutoFill & Passwords, then turn on Dreamshift.") }
        return tr("In iOS Settings: Passwords › Password Options, then turn on Dreamshift.")
    }

    private func refresh() async {
        hasKey = LoginsKey.existing() != nil
        on = await FillOtherApps.isOn()
    }

    @available(iOS 18.0, *)
    private func turnOn() async {
        asking = true
        defer { asking = false }
        _ = await ASSettingsHelper.requestToTurnOnCredentialProviderExtension()
        await refresh()
    }
}

enum FillOtherApps {
    /// Whether iOS has Dreamshift on as an AutoFill provider.
    static func isOn() async -> Bool {
        await withCheckedContinuation { c in ASCredentialIdentityStore.shared.getState { c.resume(returning: $0.isEnabled) } }
    }

    /// iOS's AutoFill page for credential providers; the app's own settings page when iOS refuses it.
    @MainActor static func openSettings() async {
        do { try await ASSettingsHelper.openCredentialProviderAppSettings() } catch {
            if let u = URL(string: UIApplication.openSettingsURLString) { _ = await UIApplication.shared.open(u) }
        }
    }
}
