import XCTest
@testable import Taskdesk

/// The demo (Demo.swift): every answer decodes as the app's models, and a reply comes back as a done card.
final class DemoTests: XCTestCase {
    override func setUp() { Demo.reset() }

    private func get(_ path: String) throws -> Data { try Demo.handle(path: path, method: "GET", body: nil) }
    private func post(_ path: String, _ body: [String: Any]) throws {
        _ = try Demo.handle(path: path, method: "POST", body: try JSONSerialization.data(withJSONObject: body))
    }

    func testAnswersDecode() throws {
        let tasks = try JSONDecoder().decode([TaskItem].self, from: get("/api/tasks"))
        XCTAssertGreaterThanOrEqual(tasks.count, 8)
        for t in tasks { _ = try JSONDecoder().decode([ChatEvent].self, from: get("/api/tasks/\(t.id)/events")) }
        let me = try JSONDecoder().decode(Me.self, from: get("/api/me"))
        XCTAssertEqual(me.caps?.vault, true)
        _ = try JSONDecoder().decode(TodosPage.self, from: get("/api/todos"))
        _ = try JSONDecoder().decode([Folder].self, from: get("/api/folders"))
        _ = try JSONDecoder().decode([PlaceItem].self, from: get("/api/places"))
        _ = try JSONDecoder().decode(UsageSummary.self, from: get("/api/usage?days=7"))
        _ = try JSONDecoder().decode([AccountUsage].self, from: get("/api/accounts"))
        XCTAssertThrowsError(try get("/api/vault/requests"))
    }

    func testReplyWorksThenNewTask() throws {
        try post("/api/tasks/t1/reply", ["text": "EU", "askId": "a3", "mode": "continue"])
        let t = try JSONDecoder().decode([TaskItem].self, from: get("/api/tasks")).first { $0.id == "t1" }
        XCTAssertEqual(t?.busy, true)
        let events = try JSONDecoder().decode([ChatEvent].self, from: get("/api/tasks/t1/events"))
        XCTAssertEqual(events.first { $0.id == "a3" }?.answered, true)
        XCTAssertEqual(events.last?.text, "EU")

        let made = try JSONDecoder().decode(TaskItem.self, from: Demo.handle(path: "/api/tasks", method: "POST",
            body: JSONSerialization.data(withJSONObject: ["prompt": "Write the changelog", "cwd": "/home/alice/Source/docs"])))
        XCTAssertEqual(made.title, "Write the changelog")
        try post("/api/tasks/\(made.id)/archive", [:])
        let all = try JSONDecoder().decode([TaskItem].self, from: get("/api/tasks"))
        XCTAssertEqual(all.first { $0.id == made.id }?.status, "archived")
    }

    /// `-demoTeam 1` (the shots of Bot settings and the takeover card): a shared server whose Bots decode, a takeover
    /// card shown only to Alice, and Take it over makes the Bot hers.
    func testTeamFlavour() throws {
        UserDefaults.standard.set(true, forKey: "demoTeam")
        defer { UserDefaults.standard.removeObject(forKey: "demoTeam"); Demo.reset() }
        Demo.reset()
        let me = try JSONDecoder().decode(Me.self, from: get("/api/me"))
        XCTAssertTrue(me.multiplayer)
        XCTAssertEqual(try JSONDecoder().decode([PersonItem].self, from: get("/api/people")).count, 3)
        let bots = try JSONDecoder().decode([BotStats].self, from: get("/api/bots"))
        XCTAssertEqual(bots.first { $0.id == "b1" }?.bot.unit, "Engineering / Platform")
        XCTAssertEqual(bots.first { $0.id == "b1" }?.bot.team, ["bob"])
        let b2 = try JSONDecoder().decode([TaskItem].self, from: get("/api/tasks")).first { $0.id == "b2" }
        XCTAssertEqual(b2?.ownerOffer?.to, "demo")
        let card = try JSONDecoder().decode([ChatEvent].self, from: get("/api/tasks/b2/events")).first { $0.proposal?.kind == "takeover" }
        XCTAssertTrue(Takeover.shown(card?.proposal, me: "demo"))
        XCTAssertFalse(Takeover.shown(card?.proposal, me: "bob"))
        try post("/api/tasks/b2/reply", ["text": Takeover.yes, "askId": card?.id ?? "", "mode": "continue"])
        let after = try JSONDecoder().decode([TaskItem].self, from: get("/api/tasks")).first { $0.id == "b2" }
        XCTAssertEqual(after?.owner, "demo")
        XCTAssertNil(after?.ownerOffer)
        XCTAssertEqual(try JSONDecoder().decode([ChatEvent].self, from: get("/api/tasks/b2/events")).first { $0.id == card?.id }?.answered, true)
    }

    /// #1813: the card payment of "Renew the domain" (t12) shows through /api/vault, like Android's demo, and
    /// approving or denying it answers the task like a real card_fill would.
    func testCardPaymentApproval() throws {
        _ = try get("/api/tasks/t12/events") // opening the chat asks, as login_fill/card_fill would
        let logins = try JSONDecoder().decode(LoginsEnvelope.self, from: get("/api/vault")).logins
        let grant = logins?.grants.first { $0.id == "demo-pay" }
        XCTAssertEqual(grant?.taskId, "t12")
        XCTAssertEqual(grant?.state, "pending")
        XCTAssertEqual(grant?.kind, "card")
        XCTAssertEqual(grant?.amount, "$12.00")
        XCTAssertNotNil(grant?.shown, "the signed text decodes (v2, same id and rev)")

        try post("/api/vault/logins/demo-pay/approve", [:])
        let after = try JSONDecoder().decode(LoginsEnvelope.self, from: get("/api/vault")).logins
        XCTAssertEqual(after?.grants.first { $0.id == "demo-pay" }?.state, "active")
        let t = try JSONDecoder().decode([TaskItem].self, from: get("/api/tasks")).first { $0.id == "t12" }
        XCTAssertEqual(t?.pending, "done")
        let events = try JSONDecoder().decode([ChatEvent].self, from: get("/api/tasks/t12/events"))
        XCTAssertTrue(events.contains { $0.text?.contains("Paid $12.00") == true })
    }

    func testRequestsToTheDemoHostStayInTheApp() async throws {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [DemoURLProtocol.self]
        let (data, resp) = try await URLSession(configuration: c).data(for: API(pairing: Demo.pairing).request("/api/tasks")!)
        XCTAssertEqual((resp as? HTTPURLResponse)?.statusCode, 200)
        XCTAssertFalse(try JSONDecoder().decode([TaskItem].self, from: data).isEmpty)
        XCTAssertTrue(Demo.pairing.isDemo)
    }
}
