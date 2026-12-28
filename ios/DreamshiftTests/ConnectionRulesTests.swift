import XCTest
@testable import Dreamshift

/// The phone apps' request rule: every case of web/connection.cases.json (Android's ConnectionRulesTest runs the same).
final class ConnectionRulesTests: XCTestCase {
    struct File: Decodable {
        var budget: Budget
        var cases: [Case]
        struct Budget: Decodable { var read: Int; var send: Int }
    }
    struct Case: Decodable {
        var name: String
        var method: String
        var keyed: Bool
        var failure: String
        var attempt: Int
        var elapsed: Int
        var settling: Bool
        var want: Want
        struct Want: Decodable { var retry: Bool; var wait: Int; var restart: String }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ConnectionRulesTests.self).url(forResource: "connection.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertEqual(file.budget.read, ConnectionRules.readBudget)
        XCTAssertEqual(file.budget.send, ConnectionRules.sendBudget)
        XCTAssertGreaterThan(file.cases.count, 10)
        for c in file.cases {
            let failure = try XCTUnwrap(ConnectionRules.Failure(rawValue: c.failure), c.name)
            let restart = try XCTUnwrap(ConnectionRules.Restart(rawValue: c.want.restart), c.name)
            let got = ConnectionRules.plan(method: c.method, keyed: c.keyed, failure: failure, attempt: c.attempt, elapsed: c.elapsed, settling: c.settling)
            XCTAssertEqual(got, ConnectionRules.Plan(retry: c.want.retry, wait: c.want.wait, restart: restart), c.name)
        }
    }

    func testFailureKinds() {
        XCTAssertEqual(ConnectionRules.failure(of: URLError(.cannotConnectToHost)), .refused)
        XCTAssertEqual(ConnectionRules.failure(of: URLError(.notConnectedToInternet)), .noNetwork)
        XCTAssertEqual(ConnectionRules.failure(of: URLError(.timedOut)), .noAnswer)
        XCTAssertEqual(ConnectionRules.failure(of: URLError(.networkConnectionLost)), .noAnswer)
        XCTAssertEqual(ConnectionRules.failure(of: APIError.mesh("still starting")), .start)
        XCTAssertNil(ConnectionRules.failure(of: APIError.http(404, "")))
        XCTAssertEqual(ConnectionRules.failure(ofProxyAnswer: "unreachable"), .unreachable)
        XCTAssertEqual(ConnectionRules.failure(ofProxyAnswer: "broken"), .noAnswer)
        XCTAssertEqual(ConnectionRules.failure(ofProxyAnswer: nil), .noAnswer)
    }

    /// A request with a longer timeout of its own (an upload) waits that long.
    func testOwnBudget() {
        XCTAssertFalse(ConnectionRules.plan(method: "POST", keyed: true, failure: .noAnswer, attempt: 2, elapsed: 40_000, settling: false).retry)
        XCTAssertTrue(ConnectionRules.plan(method: "POST", keyed: true, failure: .noAnswer, attempt: 2, elapsed: 40_000, settling: false, budget: 120_000).retry)
    }
}

/// The Idempotency-Key of each send (server/idempotency.ts).
final class SendKeysTests: XCTestCase {
    override func setUp() { SendKeys.resetForTests() }
    override func tearDown() { SendKeys.resetForTests() }

    func testAReplyWithoutAnswerKeepsItsKey() {
        let body = Data("{\"text\":\"hi\"}".utf8)
        let a = SendKeys.key("POST", "/api/tasks/t1/reply", body)
        XCTAssertEqual(SendKeys.key("POST", "/api/tasks/t1/reply", body), a, "the same reply sent again carries the same key")
        XCTAssertNotEqual(SendKeys.key("POST", "/api/tasks/t2/reply", body), a, "another task")
        XCTAssertNotEqual(SendKeys.key("POST", "/api/tasks/t1/reply", Data("{\"text\":\"other\"}".utf8)), a, "another text")
        SendKeys.answered("POST", "/api/tasks/t1/reply", body)
        XCTAssertNotEqual(SendKeys.key("POST", "/api/tasks/t1/reply", body), a, "answered: the same text later is a new reply")
    }

    func testAKeptKeyEnds() {
        let body = Data("x".utf8)
        let now = Date()
        let a = SendKeys.key("POST", "/api/tasks/t1/reply", body, now: now)
        XCTAssertNotEqual(SendKeys.key("POST", "/api/tasks/t1/reply", body, now: now.addingTimeInterval(SendKeys.keep + 1)), a)
    }

    func testOtherSendsGetANewKeyEachTime() {
        let a = SendKeys.key("POST", "/api/tasks/t1/action", nil)
        XCTAssertNotEqual(SendKeys.key("POST", "/api/tasks/t1/action", nil), a)
        XCTAssertTrue(a.hasPrefix("ios-"))
    }

    /// The server's own check (server/idempotency.ts validKey): 8 to 128 of letters, digits and _:.-
    func testKeysTheServerTakes() throws {
        let ok = try NSRegularExpression(pattern: "^[A-Za-z0-9_:.-]{8,128}$")
        for k in [SendKeys.key("POST", "/x", nil), API.newKey(), API.newTaskKey("test-1"), "voice:\(UUID().uuidString)"] {
            XCTAssertNotNil(ok.firstMatch(in: k, range: NSRange(k.startIndex..., in: k)), k)
        }
    }
}
