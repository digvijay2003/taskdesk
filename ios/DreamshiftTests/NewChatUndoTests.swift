import XCTest
@testable import Dreamshift

/// Undo of a chat just made (NewChatUndo.wentOn): every case of web/undo.cases.json, the same cases the web's chatWentOn
/// and Android's NewChatUndoTest run.
final class NewChatUndoTests: XCTestCase {
    struct Line: Decodable { var kind: String; var hidden: String?; var labelKey: String? }
    struct Case: Decodable { var name: String; var chat: [Line]; var wentOn: Bool }
    struct Clip: Decodable { var name: String; var text: String; var max: Int; var out: String }
    struct File: Decodable { var forkedFrom: String; var cases: [Case]; var clip: [Clip] }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: NewChatUndoTests.self).url(forResource: "undo.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertEqual(NewChatUndo.forkedFrom, file.forkedFrom)
        XCTAssertGreaterThan(file.cases.count, 5)
        for c in file.cases {
            let chat = c.chat.map { NewChatUndo.Line(kind: $0.kind, hidden: $0.hidden != nil, labelKey: $0.labelKey) }
            XCTAssertEqual(NewChatUndo.wentOn(chat), c.wentOn, c.name)
        }
        for c in file.clip { XCTAssertEqual(NewChatUndo.clip(c.text, c.max), c.out, c.name) }
    }

    func testQuote() {
        XCTAssertEqual(NewChatUndo.quote("Fix\n the  login"), "“Fix the login”")
        XCTAssertEqual(NewChatUndo.quote(String(repeating: "x", count: 50), max: 10), "“\(String(repeating: "x", count: 9))…”")
    }
}
