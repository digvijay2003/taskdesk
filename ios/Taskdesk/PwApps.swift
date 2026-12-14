import SwiftUI

/// The password managers Settings › Passwords and keys › Import offers, the same list as the web's (web/pwapps.data.ts;
/// web/pwapps.test.ts keeps them the same): its logo (Assets.xcassets pw-<id>, Simple Icons, CC0, shown only to name the
/// app; apps without one get a letter), the formats server/pwimport.ts reads from it and how to get the export file.
/// Names and steps stay English here and are translated where they show (tr(app.name), tr(step)).
struct PwApp: Identifiable, Hashable {
    let id: String
    let name: String
    let bg: UInt32
    let fg: UInt32
    let logo: String?
    let mono: String?
    let formats: [String]
    let accept: String
    let steps: [String]
}

enum PwApps {
    static let all: [PwApp] = [
        PwApp(id: "1password", name: "1Password", bg: 0x145FE4, fg: 0xFFFFFF, logo: "pw-1password", mono: nil, formats: ["onepassword-1pux", "onepassword-csv"], accept: ".1pux,.csv", steps: ["Open the 1Password app on your computer.", "File › Export › choose the account.", "Pick 1PUX (keeps cards and notes too; CSV also works) and save the file."]), // i18n-ignore: translated where shown
        PwApp(id: "bitwarden", name: "Bitwarden", bg: 0x175DDC, fg: 0xFFFFFF, logo: "pw-bitwarden", mono: nil, formats: ["bitwarden-json", "bitwarden-csv"], accept: ".json,.csv", steps: ["Open the Bitwarden web vault (or the desktop app).", "Tools › Export vault.", "File format .json, not the encrypted one (CSV also works). Export and save."]), // i18n-ignore: translated where shown
        PwApp(id: "chrome", name: "Chrome", bg: 0x4285F4, fg: 0xFFFFFF, logo: "pw-chrome", mono: nil, formats: ["chrome-csv"], accept: ".csv", steps: ["In Chrome open Google Password Manager: chrome://password-manager.", "Settings › Export passwords.", "Download the file."]), // i18n-ignore: translated where shown
        PwApp(id: "edge", name: "Microsoft Edge", bg: 0x0078D4, fg: 0xFFFFFF, logo: nil, mono: "e", formats: ["chrome-csv"], accept: ".csv", steps: ["In Edge open Settings › Passwords: edge://wallet/passwords.", "The ⋯ menu › Export passwords.", "Save the file."]), // i18n-ignore: translated where shown
        PwApp(id: "brave", name: "Brave", bg: 0xFB542B, fg: 0xFFFFFF, logo: "pw-brave", mono: nil, formats: ["chrome-csv"], accept: ".csv", steps: ["In Brave open the Password Manager: brave://password-manager.", "Settings › Export passwords.", "Download the file."]), // i18n-ignore: translated where shown
        PwApp(id: "firefox", name: "Firefox", bg: 0xFF7139, fg: 0xFFFFFF, logo: "pw-firefox", mono: nil, formats: ["firefox-csv"], accept: ".csv", steps: ["In Firefox open Passwords: about:logins.", "The ⋯ menu › Export passwords.", "Save the file."]), // i18n-ignore: translated where shown
        PwApp(id: "apple", name: "Apple Passwords", bg: 0x1D1D1F, fg: 0xFFFFFF, logo: "pw-apple", mono: nil, formats: ["apple-csv"], accept: ".csv", steps: ["Open the Passwords app on your Mac (older macOS: Safari › Settings › Passwords).", "File › Export All Passwords.", "Save the CSV."]), // i18n-ignore: translated where shown
        PwApp(id: "lastpass", name: "LastPass", bg: 0xD32D27, fg: 0xFFFFFF, logo: "pw-lastpass", mono: nil, formats: ["lastpass-csv"], accept: ".csv", steps: ["Open your LastPass vault.", "Advanced options › Export.", "Save the CSV."]), // i18n-ignore: translated where shown
        PwApp(id: "dashlane", name: "Dashlane", bg: 0x0E353D, fg: 0xFFFFFF, logo: "pw-dashlane", mono: nil, formats: ["dashlane-csv"], accept: ".zip,.csv", steps: ["Open Dashlane › Settings › Export data.", "Choose the CSV export.", "Pick the zip it saves as it is."]), // i18n-ignore: translated where shown
        PwApp(id: "protonpass", name: "Proton Pass", bg: 0x6D4AFF, fg: 0xFFFFFF, logo: "pw-protonpass", mono: nil, formats: ["protonpass-json", "protonpass-csv"], accept: ".zip,.json,.csv", steps: ["Open Proton Pass › Settings › Export.", "Format JSON, without PGP encryption (CSV also works, but leaves cards out).", "Save the file (the zip is fine)."]), // i18n-ignore: translated where shown
        PwApp(id: "nordpass", name: "NordPass", bg: 0x3D3D3D, fg: 0xFFFFFF, logo: nil, mono: "N", formats: ["nordpass-csv"], accept: ".csv", steps: ["Open NordPass › Settings › Export items.", "Save as CSV."]), // i18n-ignore: translated where shown
        PwApp(id: "keeper", name: "Keeper", bg: 0xFFC700, fg: 0x1D1D1F, logo: "pw-keeper", mono: nil, formats: ["keeper-csv"], accept: ".csv", steps: ["Open the Keeper web vault › Settings › Export.", "Format CSV."]), // i18n-ignore: translated where shown
        PwApp(id: "enpass", name: "Enpass", bg: 0x0D47A1, fg: 0xFFFFFF, logo: "pw-enpass", mono: nil, formats: ["enpass-json"], accept: ".json", steps: ["Open Enpass › File › Export.", "Format .json."]), // i18n-ignore: translated where shown
        PwApp(id: "roboform", name: "RoboForm", bg: 0x3D3D3D, fg: 0xFFFFFF, logo: nil, mono: "R", formats: ["roboform-csv"], accept: ".csv", steps: ["Open RoboForm › Options › Account & Data › Export.", "Save as CSV."]), // i18n-ignore: translated where shown
        PwApp(id: "keepass", name: "KeePass", bg: 0x3D3D3D, fg: 0xFFFFFF, logo: nil, mono: "K", formats: ["keepass-xml"], accept: ".xml", steps: ["Open KeePass › File › Export.", "Pick KeePass XML (2.x) and save."]), // i18n-ignore: translated where shown
        PwApp(id: "keepassxc", name: "KeePassXC", bg: 0x6CAC4D, fg: 0xFFFFFF, logo: "pw-keepassxc", mono: nil, formats: ["keepass-xml", "keepassxc-csv"], accept: ".xml,.csv", steps: ["Open KeePassXC › Database › Export.", "XML keeps the most (CSV File also works). Save."]), // i18n-ignore: translated where shown
        PwApp(id: "other", name: "Other (CSV)", bg: 0x6B6B6B, fg: 0xFFFFFF, logo: nil, mono: nil, formats: ["generic-csv"], accept: ".csv", steps: ["Export a CSV file from your password manager.", "Its first row names the columns: url, username and password at least."]), // i18n-ignore: translated where shown
    ]
}

/// The app's logo on its colour, as a small rounded tile (the web's PwAppLogo). "Other" shows a file.
struct PwAppLogo: View {
    let app: PwApp
    var size: CGFloat = 28

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.25, style: .continuous).fill(Color(uiColor: UIColor(hex: app.bg))) // design-lint: allow the app's own brand colour (the web's PwAppLogo)
            if let logo = app.logo {
                Image(logo).resizable().renderingMode(.template).scaledToFit().frame(width: size * 0.6, height: size * 0.6)
            } else if let mono = app.mono {
                Text(mono).font(.system(size: size * 0.55, weight: .semibold))
            } else {
                Image(systemName: "doc.text").font(.system(size: size * 0.5))
            }
        }
        .foregroundStyle(Color(uiColor: UIColor(hex: app.fg))) // design-lint: allow the app's own brand colour (the web's PwAppLogo)
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
