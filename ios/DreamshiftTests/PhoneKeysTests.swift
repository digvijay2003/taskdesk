import SwiftUI
import XCTest
@testable import Dreamshift

/// PhoneKeys.swift against web/phonekeys.cases.json: the same keys as the web's keymap and Android's PhoneKeys.kt, the
/// same rule for a key press while typing, J/K through the list and the shortcut hints (web/keyhints.ts).
final class PhoneKeysTests: XCTestCase {
    struct Cases: Decodable {
        struct Key: Decodable { var id: String; var label: String; var keys: [String] }
        struct Press: Decodable { var press: String; var typing: Bool; var expect: String? }
        struct Step: Decodable { var list: [String]; var open: String?; var by: Int; var expect: String? }
        struct HintStep: Decodable { var tap: String?; var key: String?; var at: Double?; var shows: Bool? }
        struct Hint: Decodable { var name: String; var off: Bool?; var steps: [HintStep] }
        var keys: [Key]
        var press: [Press]
        var step: [Step]
        var hints: [Hint]
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: PhoneKeysTests.self).url(forResource: "phonekeys.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testKeys() throws {
        let want = try cases().keys.map { "\($0.id)|\($0.label)|\($0.keys.joined(separator: " "))" }
        XCTAssertEqual(PhoneKeys.all.map { "\($0.id)|\($0.label)|\($0.keys.joined(separator: " "))" }, want)
    }

    func testPress() throws {
        for c in try cases().press {
            XCTAssertEqual(PhoneKeys.match(c.press, typing: c.typing), c.expect, "\(c.press) typing=\(c.typing)")
        }
    }

    func testStep() throws {
        for c in try cases().step {
            XCTAssertEqual(PhoneKeys.step(c.list, open: c.open, by: c.by), c.expect, "\(c.list) \(c.open ?? "-") \(c.by)")
        }
    }

    func testShortcuts() {
        XCTAssertEqual(PhoneKeys.shortcut("⌘N").modifiers, .command)
        XCTAssertEqual(PhoneKeys.shortcut("E").modifiers, [])
        XCTAssertEqual(PhoneKeys.shortcut("↵").key.character, KeyEquivalent.return.character)
        XCTAssertEqual(PhoneKeys.shortcut("⌘,").key.character, ",")
        XCTAssertEqual(PhoneKeys.shortcut("E").key.character, "e")
    }

    func testHints() throws {
        for c in try cases().hints {
            var st = KeyHints.State()
            for s in c.steps {
                if let k = s.key { KeyHints.key(&st, k); continue }
                let id = try XCTUnwrap(s.tap)
                XCTAssertNotNil(KeyHints.hints[id], id)
                // Off: the switch stops them before the rule (HardwareKeyboard.tapped).
                let shown = c.off == true ? false : KeyHints.tap(&st, id, now: s.at ?? 0)
                XCTAssertEqual(shown, s.shows, "\(c.name): \(id) at \(s.at ?? 0)")
            }
        }
    }
}
