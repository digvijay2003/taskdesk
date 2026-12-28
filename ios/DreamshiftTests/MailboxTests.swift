import XCTest
@testable import Dreamshift

final class MailboxTests: XCTestCase {
    func testReplyNamesTheNewestMessageFromSomeoneElse() {
        let ann = Mailbox.Message(id: "a", from: "Ann", at: 1, text: "Just between us?", fromMe: nil, reply: nil)
        let mine = Mailbox.Message(id: "m", from: "Me", at: 2, text: "Sure", fromMe: true, reply: nil)
        let sub = Mailbox.Message(id: "s", from: "Ann", at: 3, text: "in a thread", fromMe: nil, reply: "a")
        XCTAssertEqual(Mailbox.answered([ann, mine], slackDm: false), "a")
        XCTAssertEqual(Mailbox.answered([ann, mine, sub], slackDm: Mailbox.isSlackDm(channel: "slack", ext: "D123")), "a")
        XCTAssertEqual(Mailbox.answered([ann, mine, sub], slackDm: Mailbox.isSlackDm(channel: "slack", ext: "C123:1")), "s")
        XCTAssertEqual(Mailbox.answered([mine], slackDm: false), "m")
        XCTAssertEqual(Mailbox.answered([mine], slackDm: true), "m")
    }
}
