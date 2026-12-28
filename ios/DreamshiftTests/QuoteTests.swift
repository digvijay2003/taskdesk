import XCTest
@testable import Dreamshift

/// Reply to one message: every case of web/quote.cases.json, the same cases web/quote.test.ts and the Android app's
/// QuoteTest run.
final class QuoteTests: XCTestCase {
    struct Cases: Decodable {
        var split: [Split]
        var excerpt: [Excerpt]
        var source: [Source]
        struct Split: Decodable { var name: String; var text: String; var quote: Quote?; var body: String }
        struct Excerpt: Decodable { var name: String; var text: String; var excerpt: String }
        struct Source: Decodable {
            var name: String; var events: [Ev]; var excerpt: String; var reply: String?; var source: String?
            struct Ev: Decodable { var id: String; var text: String }
        }
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: QuoteTests.self).url(forResource: "quote.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testSplitCases() throws {
        let list = try cases().split
        XCTAssertGreaterThanOrEqual(list.count, 8)
        for c in list {
            let r = Quotes.split(c.text)
            XCTAssertEqual(r.quote, c.quote, c.name)
            XCTAssertEqual(r.body, c.body, c.name)
        }
    }

    func testExcerptCases() throws {
        let list = try cases().excerpt
        XCTAssertGreaterThanOrEqual(list.count, 7)
        for c in list {
            let e = Quotes.excerpt(c.text)
            XCTAssertEqual(e, c.excerpt, c.name)
            XCTAssertLessThanOrEqual((e as NSString).length, Quotes.chars + 2, c.name)
        }
    }

    func testSourceCases() throws {
        let list = try cases().source
        XCTAssertGreaterThanOrEqual(list.count, 3)
        for c in list {
            let events = c.events.enumerated().map { i, e in ChatEvent(id: e.id, at: Double(i), kind: "assistant", text: e.text) }
            XCTAssertEqual(Quotes.source(events, Quote(who: "the agent's message", excerpt: c.excerpt), reply: c.reply)?.id, c.source, c.name)
        }
    }

    func testRoundTrip() {
        let q = Quote(who: "the agent's message", excerpt: Quotes.excerpt("Line one\nLine two\n\n- item"))
        let r = Quotes.split(Quotes.with("My answer\n\nwith two paragraphs", q))
        XCTAssertEqual(r.quote, q)
        XCTAssertEqual(r.body, "My answer\n\nwith two paragraphs")
        // An empty text (files only) still carries the quote.
        XCTAssertEqual(Quotes.split(Quotes.with("", Quote(who: "my message", excerpt: "x"))).quote, Quote(who: "my message", excerpt: "x"))
        // No quote or an empty one leaves the text.
        XCTAssertEqual(Quotes.with("hi", nil), "hi")
        XCTAssertEqual(Quotes.with("hi", Quote(who: "my message", excerpt: " ")), "hi")
    }

    func testReplyToReply() {
        let first = Quotes.with("Yes", Quote(who: "the agent's message", excerpt: "Merge?"))
        let r = Quotes.split(Quotes.with("And deploy", Quote(who: "my message", excerpt: Quotes.excerpt(first))))
        XCTAssertEqual(r.quote?.excerpt, "Yes")
        XCTAssertEqual(r.body, "And deploy")
    }

    func testWhoAndLabel() {
        let name = { (id: String) in id == "alice" ? "Alice" : id }
        XCTAssertEqual(Quotes.who(kind: "assistant", by: nil, person: nil, me: "tim", nameOf: name), "the agent's message")
        XCTAssertEqual(Quotes.who(kind: "user", by: "person", person: "tim", me: "tim", nameOf: name), "my message")
        XCTAssertEqual(Quotes.who(kind: "user", by: "person", person: nil, me: "tim", nameOf: name), "my message")
        XCTAssertEqual(Quotes.who(kind: "user", by: "person", person: "alice", me: "tim", nameOf: name), "Alice's message")
        XCTAssertEqual(Quotes.who(kind: "user", by: "coordinator", person: nil, me: "tim", nameOf: name), "the coordinator's message")
        XCTAssertEqual(Quote(who: "the agent's message", excerpt: "x").label, "Agent")
        XCTAssertEqual(Quote(who: "my message", excerpt: "x").label, "You")
        XCTAssertEqual(Quote(who: "Alice's message", excerpt: "x").label, "Alice")
    }
}
