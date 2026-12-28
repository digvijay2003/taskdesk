import XCTest
@testable import Dreamshift

/// The agent's text on its way (AgentText.swift, server/mobilestream.ts `event: delta`): pieces put together by their
/// UTF-16 offset, split into finished paragraphs and the one being written.
final class AgentTextTests: XCTestCase {
    func testPiecesAddUpAndZeroStartsANewText() {
        var m = DeltaMerge()
        XCTAssertTrue(m.apply(at: 0, piece: "Hello "))
        XCTAssertTrue(m.apply(at: 6, piece: "world"))
        XCTAssertEqual(m.text, "Hello world")
        XCTAssertTrue(m.apply(at: 0, piece: "Again"))
        XCTAssertEqual(m.text, "Again")
        XCTAssertEqual(m.units, 5)
    }

    func testAMissedPieceChangesNothing() {
        var m = DeltaMerge()
        m.apply(at: 0, piece: "abc")
        XCTAssertFalse(m.apply(at: 10, piece: "x"))
        XCTAssertFalse(m.apply(at: 1, piece: "x"))
        XCTAssertEqual(m.text, "abc")
    }

    func testOffsetsCountUTF16LikeTheServer() {
        var m = DeltaMerge()
        m.apply(at: 0, piece: "a\u{1F600}") // 1 + 2 units
        XCTAssertEqual(m.units, 3)
        XCTAssertTrue(m.apply(at: 3, piece: "é"))
        XCTAssertEqual(m.text, "a\u{1F600}é")
    }

    func testEndKeepsTheTextUntilANewOneStarts() {
        var m = DeltaMerge()
        m.end()
        XCTAssertFalse(m.ended, "nothing to end")
        m.apply(at: 0, piece: "done text")
        m.end()
        XCTAssertTrue(m.ended)
        XCTAssertEqual(m.text, "done text")
        XCTAssertFalse(m.apply(at: 9, piece: "more"), "an ended text takes no more")
        m.apply(at: 0, piece: "next")
        XCTAssertFalse(m.ended)
    }

    func testSplitFinishedParagraphsFromTheOneBeingWritten() {
        XCTAssertEqual(DeltaMerge.split("Just one line").done, "")
        XCTAssertEqual(DeltaMerge.split("Just one line").tail, "Just one line")
        let s = DeltaMerge.split("First **para**.\n\nSecond one is be")
        XCTAssertEqual(s.done, "First **para**.")
        XCTAssertEqual(s.tail, "Second one is be")
        let three = DeltaMerge.split("a\n\nb\n\nc")
        XCTAssertEqual(three.done, "a\n\nb")
        XCTAssertEqual(three.tail, "c")
    }

    func testSplitNeverInsideACodeBlock() {
        let s = DeltaMerge.split("Intro\n\n```\nlet a = 1\n\nlet b = 2")
        XCTAssertEqual(s.done, "Intro")
        XCTAssertEqual(s.tail, "```\nlet a = 1\n\nlet b = 2")
        let closed = DeltaMerge.split("```\nx\n\ny\n```\n\nAfter")
        XCTAssertEqual(closed.done, "```\nx\n\ny\n```")
        XCTAssertEqual(closed.tail, "After")
    }

    func testShownWhenTheNewestAgentMessageStartsWithIt() {
        let events = [
            ChatEvent(id: "1", at: 1, kind: "assistant", text: "Older message"),
            ChatEvent(id: "2", at: 2, kind: "tool", text: nil),
            ChatEvent(id: "3", at: 3, kind: "assistant", text: "The whole new message.\n"),
        ]
        XCTAssertTrue(DeltaMerge.shown("The whole new", in: events))
        XCTAssertTrue(DeltaMerge.shown("The whole new message.  ", in: events))
        XCTAssertFalse(DeltaMerge.shown("Older", in: events), "only the newest message counts")
        XCTAssertFalse(DeltaMerge.shown("  ", in: events))
        XCTAssertFalse(DeltaMerge.shown("x", in: []))
    }

    func testDeltaEventData() {
        let d = SSEParser.delta("{\"id\":\"t1\",\"at\":12,\"text\":\"hi \\ud83d\\ude00\"}")
        XCTAssertEqual(d?.id, "t1")
        XCTAssertEqual(d?.at, 12)
        XCTAssertEqual(d?.text, "hi \u{1F600}")
        XCTAssertNil(SSEParser.delta("{\"id\":\"t1\",\"at\":-1,\"text\":\"x\"}"))
        XCTAssertNil(SSEParser.delta("{\"id\":\"t1\",\"text\":\"x\"}"))
        XCTAssertNil(SSEParser.delta("nope"))
    }

    func testDeltaEventsParse() {
        var p = SSEParser()
        let got = "event: delta\ndata: {\"id\":\"t\",\"at\":0,\"text\":\"a\"}\n\nevent: delta-end\ndata: {\"id\":\"t\"}\n\n"
            .components(separatedBy: "\n").compactMap { p.line($0) }
        XCTAssertEqual(got.map(\.event), ["delta", "delta-end"])
        XCTAssertEqual(SSEParser.taskId(got[1].data), "t")
    }
}
