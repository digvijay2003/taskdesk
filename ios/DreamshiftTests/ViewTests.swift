import XCTest
@testable import Dreamshift

/// The list a task shows in: every case of web/view.cases.json, the same cases web/view.test.ts runs for the web,
/// the Mac app and the server's push. A schedule never hides an agent at work.
final class ViewTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable {
        var name: String
        var task: T
        var view: String
        struct T: Decodable {
            var status: String
            var busy: Bool
            var pending: String?
            var asking: Bool?
            var remindIn: Double?
            var workflow: Bool?
            var bot: Bool?
        }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ViewTests.self).url(forResource: "view.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(cases.count, 10)
        let now = 1_800_000_000_000.0
        for c in cases {
            let t = TaskItem(
                id: "t", title: c.name, cwd: "/tmp", status: c.task.status, busy: c.task.busy, pending: c.task.pending,
                updatedAt: now, remindAt: c.task.remindIn.map { now + $0 * 1000 },
                workflow: c.task.workflow == true ? .init(jobs: [.init(cron: "0 9 5 12 *")]) : nil,
                bot: c.task.bot == true ? BotRef() : nil, asking: c.task.asking)
            // "bots": a Bot between its runs, in no list (only in the Bots section).
            if c.view == "bots" {
                XCTAssertTrue(t.botAway(now: now, botsOn: true), c.name)
                XCTAssertEqual(t.view(now: now), .workflows, c.name)
                XCTAssertFalse(t.botAway(now: now, botsOn: false), "\(c.name), Bots off")
            } else {
                XCTAssertFalse(t.botAway(now: now, botsOn: true), c.name)
                XCTAssertEqual(t.view(now: now), Section4(view: c.view), c.name)
            }
        }
    }
}

private extension Section4 {
    /// The names of web/view.ts.
    init(view: String) {
        switch view {
        case "input": self = .input
        case "working": self = .working
        case "workflows": self = .workflows
        case "reminders": self = .reminders
        default: self = .archived
        }
    }
}
