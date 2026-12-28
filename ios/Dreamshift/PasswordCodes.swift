import SwiftUI

/// Verification codes (docs/passwords.md "Verification codes"): Dreamshift as the phone's app for them. iOS hands it an
/// otpauth://totp/… link: a site's "set up an authenticator" QR code scanned with the camera, a link tapped in Safari,
/// or iOS Settings › General › AutoFill & Passwords › Set Up Verification Codes Using › Dreamshift. The sheet opens the
/// vaults with Face ID, offers the login the code belongs to (issuer and account, PwOtpLink.ranks) or a new login,
/// and saves the link as that login's `otp` field, sealed here to the vault's key like every other field (PwSession.save).
/// AutoFill then fills the code (DreamshiftAutoFill, `ProvidesOneTimeCodes`).
struct AddCodeSheet: View {
    let link: PwOtpLink
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @StateObject private var s = PwSession()
    @State private var target = ""  // "<vault>/<item>", or "new:<vault>"
    @State private var title = ""
    @State private var done = false

    private var all: [(vault: PwVault, item: PwItem, user: String?)] {
        (s.page?.vaults ?? []).filter { s.opened[$0.slug] != nil }.flatMap { v in
            v.items.filter { !$0.archived && $0.kind == "login" }.map { (v, $0, s.value(v, $0, "username")) }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent(tr("Site"), value: link.issuer.isEmpty ? tr("Unknown") : link.issuer)
                    if !link.account.isEmpty { LabeledContent(tr("Account"), value: link.account) }
                    TimelineView(.periodic(from: .now, by: 1)) { t in
                        LabeledContent(tr("Code now"), value: PwTotp.code(link.spec, at: t.date)).font(.body.monospaced())
                    }
                } footer: { Text(tr("Saved into your vault, sealed on this phone. Dreamshift fills it like a password.")) }
                if let e = s.error { Section { Text(e).foregroundStyle(.red).font(.subheadline) } }
                if s.page == nil, s.error == nil {
                    Section { SkeletonRows(count: 3) }
                } else if !s.unlocked {
                    Section { Button { Task { await s.unlock(); pickFirst() } } label: { Label(tr("Open vaults with {biometry}", ["biometry": Biometry.name]), systemImage: "faceid") } }
                } else {
                    let ranked = link.ranks(all)
                    Section(tr("Add to")) {
                        Picker(tr("Login"), selection: $target) {
                            ForEach(ranked, id: \.item.id) { r in Text(label(r)).tag("\(r.vault.slug)/\(r.item.id)") }
                            ForEach((s.page?.vaults ?? []).filter { s.opened[$0.slug] != nil }) { v in Text(tr("New login in {vault}", ["vault": v.name])).tag("new:\(v.slug)") }
                            ForEach(all.filter { r in !ranked.contains { $0.item.id == r.item.id } }.sorted { $0.item.title.localizedCaseInsensitiveCompare($1.item.title) == .orderedAscending }, id: \.item.id) { r in
                                Text(label(r)).tag("\(r.vault.slug)/\(r.item.id)")
                            }
                        }
                        .pickerStyle(.navigationLink)
                        if target.hasPrefix("new:") { TextField(tr("Title"), text: $title) }
                        if let r = chosen, r.item.fields["otp"] != nil { Text(tr("This login has a code already; it is replaced.")).font(.caption).foregroundStyle(.orange) }
                    }
                }
            }
            .navigationTitle(tr("Verification code"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) { Task { await save() } }.disabled(!s.unlocked || target.isEmpty).busy(s.busy)
                }
            }
            .task { await s.load(store.api); title = link.issuer.isEmpty ? link.account : link.issuer }
        }
    }

    private var chosen: (vault: PwVault, item: PwItem, user: String?)? { all.first { "\($0.vault.slug)/\($0.item.id)" == target } }

    private func label(_ r: (vault: PwVault, item: PwItem, user: String?)) -> String {
        "\(r.item.title)\(r.user.map { $0.isEmpty ? "" : " · \($0)" } ?? "") · \(r.vault.name)"
    }

    private func pickFirst() {
        if let r = link.ranks(all).first { target = "\(r.vault.slug)/\(r.item.id)" }
        else if let v = (s.page?.vaults ?? []).first(where: { s.opened[$0.slug] != nil }) { target = "new:\(v.slug)" }
    }

    private func save() async {
        if target.hasPrefix("new:") {
            guard let v = s.page?.vaults.first(where: { "new:\($0.slug)" == target }) else { return }
            let host = PwShared.hostOf(link.issuer)
            let ok = await s.save(store.api, vault: v, item: nil, title: title.isEmpty ? tr("Verification code") : title, url: host.contains(".") ? "https://\(host)" : "", values: ["username": link.account, "otp": link.uri])
            if ok { dismiss() }
        } else if let r = chosen {
            if await s.save(store.api, vault: r.vault, item: r.item, title: r.item.title, url: r.item.urls.first ?? "", values: ["otp": link.uri]) { dismiss() }
        }
    }
}
