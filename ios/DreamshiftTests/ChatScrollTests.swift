import XCTest
@testable import Dreamshift

/// The chat holds still while the person reads: every case of web/chatscroll.cases.json, the same cases
/// web/chatscroll.test.ts and the Android app's ChatScrollTest run.
final class ChatScrollTests: XCTestCase {
    struct Cases: Decodable {
        var atBottom: [AtBottom]
        var newSince: [NewSince]
        var cardTop: [CardTop]
        var showsJumpDown: [JumpDown]
        struct JumpDown: Decodable { var name: String; var atEnd: Bool; var newCount: Int; var want: Bool }
        struct AtBottom: Decodable { var name: String; var scrollHeight: Double; var scrollTop: Double; var clientHeight: Double; var want: Bool }
        struct Ev: Decodable { var kind: String; var hidden: String? }
        struct NewSince: Decodable { var name: String; var seen: Int?; var events: [Ev]; var want: Int }
        struct CardTop: Decodable { var name: String; var offsetTop: Double; var height: Double; var clientHeight: Double; var want: Double? }
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: ChatScrollTests.self).url(forResource: "chatscroll.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testAtBottom() throws {
        for c in try cases().atBottom {
            XCTAssertEqual(ChatScroll.atBottom(scrollHeight: c.scrollHeight, scrollTop: c.scrollTop, clientHeight: c.clientHeight), c.want, c.name)
        }
    }

    func testNewSince() throws {
        for c in try cases().newSince {
            // The phone listener leaves rewound rows out before they reach the app.
            let kinds = c.events.filter { $0.hidden == nil }.map(\.kind)
            let seen = c.seen.map { s in c.events.prefix(s).filter { $0.hidden == nil }.count }
            XCTAssertEqual(ChatScroll.newSince(kinds, seen: seen), c.want, c.name)
        }
    }

    func testShowsJumpDown() throws {
        for c in try cases().showsJumpDown {
            XCTAssertEqual(ChatScroll.showsJumpDown(atEnd: c.atEnd, newCount: c.newCount), c.want, c.name)
        }
    }

    func testCardTop() throws {
        for c in try cases().cardTop {
            XCTAssertEqual(ChatScroll.cardTop(offsetTop: c.offsetTop, height: c.height, clientHeight: c.clientHeight).map { Double($0) }, c.want, c.name)
        }
    }

    /// iPhone only (the web keeps the first row in view in place, the card included; Android's list keeps its first
    /// visible item): reading the open card at the chat's end holds the bottom still.
    func testReadingCard() {
        XCTAssertTrue(ChatScroll.readingCard(cardTop: -400, sightLine: 700), "the card's top scrolled past: reading it")
        XCTAssertTrue(ChatScroll.readingCard(cardTop: 120, sightLine: 700), "the card fills most of the chat")
        XCTAssertFalse(ChatScroll.readingCard(cardTop: 500, sightLine: 700), "the card only peeks in: reading the messages above")
    }

    func testCardShift() {
        XCTAssertEqual(ChatScroll.cardShift(old: ("c", 900), new: ("c", 960), reading: true, atEnd: false), 60, "a row came in above the card")
        XCTAssertEqual(ChatScroll.cardShift(old: ("c", 900), new: ("c", 860), reading: true, atEnd: false), -40, "a row above it got shorter")
        XCTAssertNil(ChatScroll.cardShift(old: ("c", 900), new: ("d", 960), reading: true, atEnd: false), "another card")
        XCTAssertNil(ChatScroll.cardShift(old: ("c", 900), new: ("c", 960), reading: false, atEnd: false), "reading the messages above")
        XCTAssertNil(ChatScroll.cardShift(old: ("c", 900), new: ("c", 960), reading: true, atEnd: true), "at the bottom: it follows")
        XCTAssertNil(ChatScroll.cardShift(old: nil, new: ("c", 960), reading: true, atEnd: false), "a card that just opened")
    }

    func testBottomChange() {
        XCTAssertEqual(ChatScroll.bottomChange(wasAt: false, isAt: true, oldY: 100, newY: 400), true, "scrolled to the bottom")
        XCTAssertEqual(ChatScroll.bottomChange(wasAt: true, isAt: false, oldY: 400, newY: 300), false, "scrolled up")
        XCTAssertNil(ChatScroll.bottomChange(wasAt: true, isAt: false, oldY: 400, newY: 400), "a new row made the content taller: still following")
        XCTAssertNil(ChatScroll.bottomChange(wasAt: true, isAt: false, oldY: 400, newY: 430), "the chat moving down towards the new row")
        XCTAssertNil(ChatScroll.bottomChange(wasAt: true, isAt: true, oldY: 400, newY: 460), "still at the bottom")
        XCTAssertNil(ChatScroll.bottomChange(wasAt: true, isAt: false, oldY: 400, newY: 370, byPerson: false), "the app settled the chat a little higher while opening: still following")
        XCTAssertEqual(ChatScroll.bottomChange(wasAt: false, isAt: true, oldY: 370, newY: 400, byPerson: false), true, "the app scrolled it to the bottom")
    }
}
