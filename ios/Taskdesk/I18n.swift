import Foundation
import SwiftUI

// The app's language, the same per-person setting the web uses (`language` in /api/me, web/i18n.ts): English or German.
// English text is the key; the German lives in i18n/i18n-de-*.json (one file per area, merged at start).
// Call tr("Settings") for every text a person reads; tr("Hi {name}", ["name": n]) fills {marks}.
// A key may carry a context after "##" when one English word needs two German ones: tr("Archive##verb").
// scripts/i18n-phone-scan.mjs lists text that does not go through tr(); web/i18n-phone.test.ts runs it.

enum Lang: String { case en, de }

final class L10n: ObservableObject {
    static let shared = L10n()
    static let key = "taskdesk-lang"

    @Published private(set) var lang: Lang
    private(set) var german: [String: String] = [:]

    private init() {
        // Unit tests (the app hosts them) check the English words: a language saved on that simulator before (the German
        // screenshots, a team Mac that keeps its simulator between runs) must not turn them German.
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil {
            lang = .en
            german = L10n.loadGerman()
            return
        }
        let shared = L10n.groupDefaults?.string(forKey: L10n.key)
        let own = UserDefaults.standard.string(forKey: L10n.key)
        // Nothing saved (the notification and AutoFill extensions have no App Group, a fresh install before /api/me):
        // the phone's own language.
        lang = Lang(rawValue: shared ?? own ?? "") ?? (Locale.preferredLanguages.first?.hasPrefix("de") == true ? .de : .en)
        // A language saved before the App Group had it (an older build): copy it over, so the extensions see it too.
        if shared == nil, let own { L10n.groupDefaults?.set(own, forKey: L10n.key) }
        german = L10n.loadGerman()
    }

    /// The App Group the app shares with its extensions (`TDShareGroup` in each target's Info.plist, the entitlement
    /// `com.apple.security.application-groups`, as ShareInbox.swift): the language is saved there too, so the share
    /// extension speaks it. The notification and AutoFill extensions have no App Group (their App IDs lack the
    /// capability, and CI signing cannot add it): they follow the phone's language. nil without the App Group.
    static var groupDefaults: UserDefaults? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "TDShareGroup") as? String, !group.isEmpty, !group.contains("$(") else { return nil }
        return UserDefaults(suiteName: group)
    }

    /// Every i18n-de-*.json in the bundle (the app's, or an extension's own copy), merged.
    static func loadGerman(bundle: Bundle = .main) -> [String: String] {
        var out: [String: String] = [:]
        for url in bundle.urls(forResourcesWithExtension: "json", subdirectory: nil) ?? [] where url.lastPathComponent.hasPrefix("i18n-de-") {
            guard let data = try? Data(contentsOf: url), let dict = try? JSONDecoder().decode([String: String].self, from: data) else { continue }
            out.merge(dict) { a, _ in a }
        }
        return out
    }

    /// The language from the server (loadMe) or the person's pick in Settings › Behavior.
    func set(_ next: Lang) {
        UserDefaults.standard.set(next.rawValue, forKey: L10n.key)
        L10n.groupDefaults?.set(next.rawValue, forKey: L10n.key)
        if next != lang { lang = next }
    }

    /// The locale for dates and numbers in the app's language.
    var locale: Locale { lang == .de ? Locale(identifier: "de_DE") : Locale(identifier: "en_GB") }
}

/// The English part of a key ("Archive##verb" → "Archive").
func englishOf(_ key: String) -> String {
    guard let r = key.range(of: "##") else { return key }
    return String(key[..<r.lowerBound])
}

/// The text of `key` in the app's language, with its {marks} filled.
func tr(_ key: String, _ vars: [String: Any] = [:]) -> String {
    translate(L10n.shared.lang, key, vars, german: L10n.shared.german)
}

/// Pure: the text of `key` in `lang` (tested in TaskdeskTests).
func translate(_ lang: Lang, _ key: String, _ vars: [String: Any] = [:], german: [String: String]) -> String {
    var text = lang == .de ? (german[key] ?? englishOf(key)) : englishOf(key)
    for (k, v) in vars { text = text.replacingOccurrences(of: "{\(k)}", with: "\(v)") }
    return text
}
