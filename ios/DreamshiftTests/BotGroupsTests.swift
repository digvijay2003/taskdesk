import XCTest
@testable import Dreamshift

/// The Bots list groups by company like the web (web/Bots.tsx sideGroups): no headings while no Bot has a company,
/// else Personal (the assistant), the companies A-Z, then Other.
final class BotGroupsTests: XCTestCase {
    private func bot(_ id: String, _ company: String? = nil, assistant: Bool = false) throws -> BotStats {
        var info: [String: Any] = ["name": id, "face": "🤖", "job": "x", "budget": 0, "level": 1]
        if let company { info["company"] = company }
        var row: [String: Any] = ["id": id, "title": id, "bot": info, "spent": 0, "budget": 0, "budgetState": "ok", "shipped": 0, "needsYou": false, "working": false]
        if assistant { row["channel"] = "whatsapp" }
        return try JSONDecoder().decode(BotStats.self, from: JSONSerialization.data(withJSONObject: row))
    }

    func testNoCompanyOneGroup() throws {
        let g = TaskListView.botGroups([try bot("a"), try bot("pa", assistant: true)])
        XCTAssertEqual(g.map(\.name), [""])
        XCTAssertEqual(g[0].bots.count, 2)
    }

    func testByCompany() throws {
        let g = TaskListView.botGroups([try bot("a", "Linedesk"), try bot("b"), try bot("c", "Acme"), try bot("d", " Linedesk "), try bot("pa", assistant: true)])
        XCTAssertEqual(g.map(\.name), ["Personal", "Acme", "Linedesk", "Other"])
        XCTAssertEqual(g[2].bots.map(\.id), ["a", "d"])
        XCTAssertEqual(g[3].bots.map(\.id), ["b"])
    }

    func testPersonalJoinsTheAssistant() throws {
        let g = TaskListView.botGroups([try bot("a", "Linedesk"), try bot("in", "Personal"), try bot("pa", assistant: true)])
        XCTAssertEqual(g.map(\.name), ["Personal", "Linedesk"])
        XCTAssertEqual(g[0].bots.map(\.id), ["pa", "in"])
    }

    func testEmpty() {
        XCTAssertTrue(TaskListView.botGroups([]).isEmpty)
    }
}
