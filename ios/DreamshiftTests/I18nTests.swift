import XCTest
@testable import Dreamshift

/// The app's translations (I18n.swift): each language from the bundled i18n-<lang>-*.json, English fallback, {marks}, ## contexts.
final class I18nTests: XCTestCase {
    func testTranslate() {
        let de = ["Settings": "Einstellungen", "Hi {name}": "Hallo {name}", "Archive##verb": "Archivieren"]
        XCTAssertEqual(translate(.de, "Settings", german: de), "Einstellungen")
        XCTAssertEqual(translate(.en, "Settings", german: de), "Settings")
        XCTAssertEqual(translate(.de, "Not in the list", german: de), "Not in the list")
        XCTAssertEqual(translate(.de, "Hi {name}", ["name": "Alice"], german: de), "Hallo Alice")
        XCTAssertEqual(translate(.en, "Hi {name}", ["name": "Alice"], german: de), "Hi Alice")
        XCTAssertEqual(translate(.en, "Archive##verb", german: de), "Archive")
        XCTAssertEqual(translate(.de, "Archive##verb", german: de), "Archivieren")
        XCTAssertEqual(translate(.de, "Unknown##x", german: de), "Unknown")
    }

    func testBundleHasGerman() {
        let de = L10n.loadGerman(bundle: Bundle(for: Store.self))
        XCTAssertEqual(de["Settings"], "Einstellungen")
    }

    /// Every language of the bundled shared/i18n/languages.json has its dictionary in the bundle, and its locale.
    func testBundleHasEveryLanguageOfTheList() {
        let others = Lang.allCases.filter { $0 != .en }
        XCTAssertTrue(Lang.allCases.contains(.en) && !others.isEmpty, "the list reads")
        for lang in others {
            let dict = L10n.load(lang, bundle: Bundle(for: Store.self))
            XCTAssertFalse((dict["Settings"] ?? "").isEmpty, lang.rawValue)
            XCTAssertEqual(translate(lang, "Settings", dict: dict), dict["Settings"])
            XCTAssertEqual(Lang(rawValue: lang.rawValue), lang)
        }
        XCTAssertEqual(translate(Lang(rawValue: "es")!, "Archive##verb", dict: L10n.load(Lang(rawValue: "es")!, bundle: Bundle(for: Store.self))), "Archivar")
        XCTAssertEqual(Lang(rawValue: "fr")?.locale.identifier, "fr_FR")
        XCTAssertEqual(Lang.en.locale.identifier, "en_GB")
        XCTAssertNil(Lang(rawValue: "xx"))
    }

    /// A count's text (plural): every case of web/plural.cases.json, the same cases web/i18n.test.ts and Android's
    /// I18nTest run (keys no dictionary has, so any language shows them as they are).
    func testPluralCases() throws {
        struct Cases: Decodable { var cases: [Case] }
        struct Case: Decodable { var name: String; var one: String; var other: String; var n: Int; var vars: [String: String]?; var want: String }
        let url = try XCTUnwrap(Bundle(for: I18nTests.self).url(forResource: "plural.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(cases.count, 5)
        for c in cases {
            XCTAssertEqual(plural(c.one, c.other, c.n, c.vars ?? [:]), c.want, c.name)
        }
    }
}
