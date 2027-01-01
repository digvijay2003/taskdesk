import Foundation
import SwiftUI

// The app's language, the same per-person setting the web uses (`language` in /api/me, web/i18n.ts): one of the UI
// languages of shared/i18n/languages.json (bundled), the one list every app reads (.claude/rules/ui-languages.md).
// English text is the key; each language lives in i18n/i18n-<lang>-*.json (one file per area, merged at start).
// Call tr("Settings") for every text a person reads; tr("Hi {name}", ["name": n]) fills {marks}.
// A key may carry a context after "##" when one English word needs two translations: tr("Archive##verb").
// scripts/i18n-phone-scan.mjs lists text that does not go through tr(); web/i18n-phone.test.ts runs it.

/// A UI language by its code; what it is (its own name, locale, fallback) comes from the list.
struct Lang: Hashable, RawRepresentable {
    let rawValue: String

    /// A language of the list; nil for any other code.
    init?(rawValue: String) {
        guard Lang.list.contains(where: { $0.code == rawValue }) else { return nil }
        self.rawValue = rawValue
    }

    private init(code: String) { rawValue = code }

    static let en = Lang(code: "en")
    static let de = Lang(code: "de")

    /// One language of shared/i18n/languages.json.
    struct Entry: Decodable {
        let code: String
        let native: String
        let locale: String
        let script: String
        let fallback: String?
    }

    private struct File: Decodable { let languages: [Entry] }

    /// The list from the bundle (the app's, or an extension's own copy), in the order the language picker shows it;
    /// empty when it does not read (the app is then English).
    static let list: [Entry] = {
        guard let url = Bundle.main.url(forResource: "languages", withExtension: "json"), let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(File.self, from: data) else { return [] }
        return file.languages
    }()

    /// Every language of the list.
    static var allCases: [Lang] { list.map { Lang(code: $0.code) } }

    private var entry: Entry? { Lang.list.first { $0.code == rawValue } }

    /// Its own name ("Deutsch"), as the language picker shows it.
    var native: String { entry?.native ?? rawValue }

    /// The locale for its dates and numbers (the list's `locale`, "de-DE" as de_DE).
    var locale: Locale { Locale(identifier: (entry?.locale ?? rawValue).replacingOccurrences(of: "-", with: "_")) }

    /// The language a text it lacks comes from before English (nil: English, the key).
    var fallback: Lang? {
        guard let code = entry?.fallback, let lang = Lang(rawValue: code), lang != .en else { return nil }
        return lang
    }
}

final class L10n: ObservableObject {
    static let shared = L10n()
    static let key = "taskdesk-lang"

    @Published private(set) var lang: Lang
    private(set) var dicts: [Lang: [String: String]] = [:]
    var german: [String: String] { dicts[.de] ?? [:] }

    /// Every language's dictionary but English's (the keys).
    static func loadAll(bundle: Bundle = .main) -> [Lang: [String: String]] {
        Dictionary(Lang.allCases.filter { $0 != .en }.map { ($0, load($0, bundle: bundle)) }, uniquingKeysWith: { a, _ in a })
    }

    private init() {
        // Unit tests (the app hosts them) check the English words: a language saved on that simulator before (the German
        // screenshots, a team Mac that keeps its simulator between runs) must not turn them non-English.
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil {
            lang = .en
            dicts = L10n.loadAll()
            return
        }
        let shared = L10n.groupDefaults?.string(forKey: L10n.key)
        let own = UserDefaults.standard.string(forKey: L10n.key)
        // Nothing saved (the notification and AutoFill extensions have no App Group, a fresh install before /api/me):
        // the phone's own language.
        let preferred = Locale.preferredLanguages.first ?? ""
        let device = Lang.allCases.first { preferred.hasPrefix($0.rawValue) } ?? .en
        lang = Lang(rawValue: shared ?? own ?? "") ?? device
        // A language saved before the App Group had it (an older build): copy it over, so the extensions see it too.
        if shared == nil, let own { L10n.groupDefaults?.set(own, forKey: L10n.key) }
        dicts = L10n.loadAll()
    }

    /// The App Group the app shares with its extensions (`TDShareGroup` in each target's Info.plist, the entitlement
    /// `com.apple.security.application-groups`, as ShareInbox.swift): the language is saved there too, so the share
    /// extension speaks it. The notification and AutoFill extensions have no App Group (their App IDs lack the
    /// capability, and CI signing cannot add it): they follow the phone's language. nil without the App Group.
    static var groupDefaults: UserDefaults? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "TDShareGroup") as? String, !group.isEmpty, !group.contains("$(") else { return nil }
        return UserDefaults(suiteName: group)
    }

    /// Every i18n-<lang>-*.json in the bundle (the app's, or an extension's own copy), merged, over its fallback's.
    static func load(_ lang: Lang, bundle: Bundle = .main, seen: Set<Lang> = []) -> [String: String] {
        guard lang != .en else { return [:] }
        let prefix = "i18n-\(lang.rawValue)-"
        var out: [String: String] = [:]
        for url in bundle.urls(forResourcesWithExtension: "json", subdirectory: nil) ?? [] where url.lastPathComponent.hasPrefix(prefix) {
            guard let data = try? Data(contentsOf: url), let dict = try? JSONDecoder().decode([String: String].self, from: data) else { continue }
            out.merge(dict) { a, _ in a }
        }
        // A text the language lacks comes from its fallback (the list's `fallback`), then English, the key.
        if let fallback = lang.fallback, !seen.contains(fallback) { out.merge(load(fallback, bundle: bundle, seen: seen.union([lang]))) { own, _ in own } }
        return out
    }

    /// Every i18n-de-*.json in the bundle (the app's, or an extension's own copy), merged.
    static func loadGerman(bundle: Bundle = .main) -> [String: String] {
        load(.de, bundle: bundle)
    }

    /// The language from the server (loadMe) or the person's pick in Settings › App.
    func set(_ next: Lang) {
        UserDefaults.standard.set(next.rawValue, forKey: L10n.key)
        L10n.groupDefaults?.set(next.rawValue, forKey: L10n.key)
        if next != lang { lang = next }
    }

    /// The locale for dates and numbers in the app's language.
    var locale: Locale { lang.locale }
}

/// The English part of a key ("Archive##verb" → "Archive").
func englishOf(_ key: String) -> String {
    guard let r = key.range(of: "##") else { return key }
    return String(key[..<r.lowerBound])
}

/// The text of `key` in the app's language, with its {marks} filled.
func tr(_ key: String, _ vars: [String: Any] = [:]) -> String {
    let lang = L10n.shared.lang
    return translate(lang, key, vars, dict: L10n.shared.dicts[lang] ?? [:])
}

/// A count in words: `one` for exactly 1, else `other`, both keys for tr() with {n} filled ("1 login" / "{n} logins").
/// Every count goes through it instead of an `== 1` branch, so no text says "1 logins" (Android: plural() in I18n.kt;
/// scripts/i18n-phone-scan.mjs reads both keys).
func plural<N: BinaryInteger>(_ one: String, _ other: String, _ n: N, _ vars: [String: Any] = [:]) -> String {
    tr(n == 1 ? one : other, vars.merging(["n": n]) { mine, _ in mine })
}

/// Pure: the text of `key` in `lang` (tested in DreamshiftTests).
func translate(_ lang: Lang, _ key: String, _ vars: [String: Any] = [:], dict: [String: String]) -> String {
    var text = lang == .en ? englishOf(key) : (dict[key] ?? englishOf(key))
    for (k, v) in vars { text = text.replacingOccurrences(of: "{\(k)}", with: "\(v)") }
    return text
}

/// Pure: legacy overload kept for existing German tests.
func translate(_ lang: Lang, _ key: String, _ vars: [String: Any] = [:], german: [String: String]) -> String {
    translate(lang, key, vars, dict: lang == .de ? german : [:])
}
