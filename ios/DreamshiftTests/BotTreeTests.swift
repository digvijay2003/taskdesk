import XCTest
@testable import Dreamshift

/// The Bots tab's folder tree (BotTree.swift), the same as the desktop's Bots view: projects from `bot.company`
/// (Personal first, A-Z, No project last), subfolders from `bot.unit`, a folder's own Bots above its subfolders.
final class BotTreeTests: XCTestCase {
    private func bot(_ id: String, _ company: String? = nil, unit: String? = nil, assistant: Bool = false) throws -> BotStats {
        var info: [String: Any] = ["name": id, "face": "🤖", "job": "x", "budget": 0, "level": 1]
        if let company { info["company"] = company }
        if let unit { info["unit"] = unit }
        var row: [String: Any] = ["id": id, "title": id, "bot": info, "spent": 0, "budget": 0, "budgetState": "ok", "shipped": 0, "needsYou": false, "working": false]
        if assistant { row["channel"] = "whatsapp" }
        return try JSONDecoder().decode(BotStats.self, from: JSONSerialization.data(withJSONObject: row))
    }

    /// The rows as short strings: "F<depth>:<name>:<count>" for a folder, "B<depth>:<id>" for a Bot.
    private func shape(_ rows: [BotTree.Row]) -> [String] {
        rows.map { r in
            switch r.kind {
            case let .folder(name, _, count, _): return "F\(r.depth):\(name):\(count)"
            case let .bot(b): return "B\(r.depth):\(b.id)"
            }
        }
    }

    func testNoProjectsNoFolders() throws {
        let rows = BotTree.rows([try bot("a"), try bot("b")], folded: [])
        XCTAssertEqual(shape(rows), ["B0:a", "B0:b"])
    }

    func testProjectsAndUnits() throws {
        let bots = [
            try bot("z", "Linedesk"),
            try bot("p", "Acme", unit: "Engineering / Platform"),
            try bot("e", "Acme", unit: "Engineering"),
            try bot("c", " Acme ", unit: "Customers"),
            try bot("x"),
            try bot("pa", assistant: true),
            try bot("in", "personal"),
        ]
        let rows = BotTree.rows(bots, folded: [])
        XCTAssertEqual(shape(rows), [
            "F0:Personal:2", "B1:pa", "B1:in",
            "F0:Acme:3", "F1:Customers:1", "B2:c", "F1:Engineering:2", "B2:e", "F2:Platform:1", "B3:p",
            "F0:Linedesk:1", "B1:z",
            "F0::1", "B1:x",
        ])
    }

    func testFolded() throws {
        let bots = [try bot("p", "Acme", unit: "Engineering / Platform"), try bot("e", "Acme", unit: "Engineering"), try bot("x")]
        XCTAssertEqual(shape(BotTree.rows(bots, folded: ["Acme / Engineering"])), ["F0:Acme:2", "F1:Engineering:2", "F0::1", "B1:x"])
        XCTAssertEqual(shape(BotTree.rows(bots, folded: ["Acme", BotTree.noProjectPath])), ["F0:Acme:2", "F0::1"])
    }

    func testAtMostThreeLevels() throws {
        let rows = BotTree.rows([try bot("d", "Acme", unit: "A / B / C / D")], folded: [])
        XCTAssertEqual(shape(rows), ["F0:Acme:1", "F1:A:1", "F2:B:1", "F3:C:1", "B4:d"])
    }
}
