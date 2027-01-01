import XCTest
@testable import Dreamshift

/// The outbox rule of every app: every case of web/outbox.cases.json (web/outbox.test.ts and Android's OutboxRulesTest
/// run the same).
final class OutboxRulesTests: XCTestCase {
    struct File: Decodable {
        var autoResendMs: Double
        var echo: [Echo]
        var settle: [Settle]
        var resend: [Resend]
        var order: [Order]
        var overtaken: [Order]
        var reach: [Reach]
    }
    struct Reach: Decodable { var name: String; var after: Double; var from: Double?; var want: Bool }
    /// The order rule (#7396): my messages in a task by when Send was pressed, and which go or wait.
    struct Order: Decodable {
        var name: String
        var msgs: [M]
        var want: [Int]
        /// `overtaken` only: when the message that went through was pressed.
        var went: Double?
        struct M: Decodable { var pressed: Double; var state: String; var overtaken: Bool? }
    }
    struct Echo: Decodable { var name: String; var msg: OutboxRules.Msg; var event: OutboxRules.Event; var want: Bool }
    struct Settle: Decodable { var name: String; var msgs: [OutboxRules.Msg]; var events: [OutboxRules.Event]; var want: [Int] }
    struct Resend: Decodable {
        var name: String
        var msg: M
        var ctx: C
        var want: Bool
        struct M: Decodable { var at: Double; var state: String }
        struct C: Decodable { var now: Double; var online: Bool; var loadedSince: Bool; var triedSince: Bool }
    }

    private func load() throws -> File {
        let url = try XCTUnwrap(Bundle(for: OutboxRulesTests.self).url(forResource: "outbox.cases", withExtension: "json"))
        return try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
    }

    func testCases() throws {
        let file = try load()
        XCTAssertEqual(file.autoResendMs, OutboxRules.autoResendMs)
        XCTAssertGreaterThan(file.echo.count, 5)
        for c in file.echo { XCTAssertEqual(OutboxRules.isEcho(c.msg, c.event), c.want, c.name) }
        XCTAssertGreaterThan(file.settle.count, 2)
        for c in file.settle { XCTAssertEqual(OutboxRules.stillKept(c.msgs, c.events), c.want, c.name) }
        XCTAssertGreaterThan(file.resend.count, 5)
        for c in file.resend {
            let state = try XCTUnwrap(OutboxRules.State(rawValue: c.msg.state), c.name)
            let ctx = OutboxRules.Ctx(now: c.ctx.now, online: c.ctx.online, loadedSince: c.ctx.loadedSince, triedSince: c.ctx.triedSince)
            XCTAssertEqual(OutboxRules.resendNow(at: c.msg.at, state: state, ctx), c.want, c.name)
        }
        func mine(_ c: Order) throws -> [OutboxRules.Mine] {
            try c.msgs.map { OutboxRules.Mine(pressed: $0.pressed, state: try XCTUnwrap(OutboxRules.State(rawValue: $0.state), c.name), overtaken: $0.overtaken == true) }
        }
        XCTAssertGreaterThan(file.order.count, 3)
        for c in file.order {
            let all = try mine(c)
            XCTAssertEqual(all.indices.filter { all[$0].state == .failed && !OutboxRules.newerWent(all[$0], all) }, c.want, c.name)
        }
        XCTAssertFalse(file.overtaken.isEmpty)
        for c in file.overtaken {
            let all = try mine(c), went = try XCTUnwrap(c.went, c.name)
            XCTAssertEqual(all.indices.filter { OutboxRules.overtakenBy(all[$0], went: went) }, c.want, c.name)
        }
        XCTAssertFalse(file.reach.isEmpty)
        for c in file.reach { XCTAssertEqual(OutboxRules.reachesBack(after: c.after, from: c.from), c.want, c.name) }
    }

    func testNoAnswer() {
        XCTAssertTrue(OutboxRules.noAnswer(APIError.offline("timed out")))
        XCTAssertFalse(OutboxRules.noAnswer(APIError.http(409, "The task is archived")))
        XCTAssertFalse(OutboxRules.noAnswer(APIError.viewOnly))
    }
}

/// The phone's outbox of text replies (MessageOutbox): kept across a restart, settled by the chat's copy, and sent again
/// once per connection.
@MainActor
final class MessageOutboxTests: XCTestCase {
    private var file: URL!

    override func setUp() {
        file = FileManager.default.temporaryDirectory.appendingPathComponent("outbox-\(UUID().uuidString).json")
    }

    override func tearDown() { try? FileManager.default.removeItem(at: file) }

    private func add(_ box: MessageOutbox, _ text: String, task: String = "t1", after: Double = 100, at: Double = 1_000) -> MessageOutbox.Item {
        box.add(taskId: task, text: text, reply: text, mode: "continue", askId: nil, note: nil, after: after, person: nil, sid: nil, now: at)
    }

    /// Kept across an app restart: one on its way becomes "Not sent" (never lost), its key stays the same.
    func testKeptAcrossRestart() throws {
        let box = MessageOutbox(file: file)
        let a = add(box, "Deploy it")
        let b = add(box, "And staging")
        box.failed(b.id)
        let again = MessageOutbox(file: file, now: 2_000)
        XCTAssertEqual(again.items.map(\.id), [a.id, b.id])
        XCTAssertEqual(again.items.map(\.state), [.failed, .failed])
        XCTAssertEqual(again.items.first?.key, a.key)
        XCTAssertTrue(a.key.hasPrefix("ios-"))
        XCTAssertNotEqual(a.key, b.key)
    }

    /// Only a 404 of the chat's read means its task is gone (its kept messages then go once and end refused).
    func testOnlyA404MeansTheChatIsGone() {
        XCTAssertTrue(MessageOutbox.chatGone(APIError.http(404, "Not found")))
        XCTAssertFalse(MessageOutbox.chatGone(APIError.http(403, "Not yours")))
        XCTAssertFalse(MessageOutbox.chatGone(APIError.http(500, "boom")))
        XCTAssertFalse(MessageOutbox.chatGone(APIError.offline("timeout")))
        XCTAssertFalse(MessageOutbox.chatGone(URLError(.networkConnectionLost)))
    }

    /// One kept longer than a week goes when the app starts.
    func testOldOnesGo() {
        let box = MessageOutbox(file: file)
        _ = add(box, "Old", at: 1_000)
        let fresh = add(box, "Fresh", at: 1_000 + MessageOutbox.keepMs)
        XCTAssertEqual(MessageOutbox(file: file, now: 1_001 + MessageOutbox.keepMs).items.map(\.id), [fresh.id])
    }

    /// A refusal of the service is kept with its words and never goes out by itself; Edit takes it out.
    func testRefusedAndEdit() {
        let box = MessageOutbox(file: file)
        let a = add(box, "Deploy it")
        box.failed(a.id, refused: "The task is archived")
        XCTAssertEqual(box.item(a.id)?.auto, false)
        XCTAssertEqual(MessageOutbox.line(box.item(a.id)!), "The task is archived")
        XCTAssertEqual(box.edit(a.id), "Deploy it")
        XCTAssertTrue(box.items.isEmpty)
    }

    /// The chat's copy settles it (newer than `after`, same text); an older message with the same text does not.
    func testSettle() {
        let box = MessageOutbox(file: file)
        let a = add(box, "ok")
        let b = add(box, "ok")
        box.settle(taskId: "t1", events: [ChatEvent(id: "e0", at: 50, kind: "user", text: "ok", by: "person")])
        XCTAssertEqual(box.items.count, 2)
        box.settle(taskId: "t1", events: [ChatEvent(id: "e1", at: 200, kind: "user", text: "ok", by: "person")])
        XCTAssertEqual(box.items.map(\.id), [b.id])
        XCTAssertNil(box.item(a.id))
    }

    /// Sent again only after the connection came back and the chat loaded since, once per connection, at most a day old.
    func testDue() {
        var it = MessageOutbox.Item(id: "a", taskId: "t1", text: "x", reply: "x", mode: "continue", askId: nil, note: nil, key: "k",
                                    at: 1_000, after: -1, person: nil, sid: nil, state: .failed, tried: 1_000, failedAt: 2_000)
        // Not since the app started.
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: true, backAt: nil, loadedAt: 9_000, others: [], from: nil), [])
        // Back at 5000, the chat loaded at 6000: it goes.
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: true, backAt: 5_000, loadedAt: 6_000, others: [], from: nil), ["a"])
        // The chat loaded before the connection came back: it waits (its copy may be there).
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: true, backAt: 5_000, loadedAt: 4_000, others: [], from: nil), [])
        // Offline.
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: false, backAt: 5_000, loadedAt: 6_000, others: [], from: nil), [])
        // It failed on this connection (or a try ran on it): the next reconnect.
        it.failedAt = 7_000
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: true, backAt: 5_000, loadedAt: 8_000, others: [], from: nil), [])
        it.failedAt = 2_000
        it.tried = 5_500
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: true, backAt: 5_000, loadedAt: 8_000, others: [], from: nil), [])
        // Older than a day: only Retry.
        it.tried = 1_000
        XCTAssertEqual(MessageOutbox.due([it], now: 1_000 + OutboxRules.autoResendMs + 1, online: true, backAt: 5_000, loadedAt: 8_000, others: [], from: nil), [])
        // A refusal never goes by itself; one on its way neither.
        it.refused = "no"
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: true, backAt: 5_000, loadedAt: 6_000, others: [], from: nil), [])
        it.refused = nil
        it.state = .sending
        XCTAssertEqual(MessageOutbox.due([it], now: 10_000, online: true, backAt: 5_000, loadedAt: 6_000, others: [], from: nil), [])
    }
}
