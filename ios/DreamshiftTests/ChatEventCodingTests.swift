import XCTest
@testable import Dreamshift

/// ChatEvent's decode and encode are written out (ChatEventCoding.swift, the card's fields sit in one box): every field
/// has its key, the card's fields and a fold row's times read and write as before, and two events compare by value.
final class ChatEventCodingTests: XCTestCase {
    func testEveryFieldHasItsKey() {
        // The compiler holds both switches to every key; this holds every stored field to a key (a field without one
        // would never be read).
        let stored = Mirror(reflecting: ChatEvent(id: "a", at: 1, kind: "user")).children.compactMap(\.label)
            .map { $0.hasPrefix("_") ? String($0.dropFirst()) : $0 }
        let card = Mirror(reflecting: ChatEvent.CardFields()).children.compactMap(\.label)
        XCTAssertEqual(card.sorted(), ["approval", "cardQ", "proposal", "tick"])
        XCTAssertEqual(Set(stored.filter { $0 != "card" } + card), Set(ChatEvent.CodingKeys.allCases.map(\.stringValue)))
        XCTAssertEqual(stored.count + card.count - 1, ChatEvent.CodingKeys.allCases.count)
    }

    private let cardJSON = #"""
    {"id":"c1","at":5,"kind":"ask","question":"Report it?","action":{"key":"x"},
     "proposal":{"kind":"split","title":"A","brief":"B","report":"r1","to":"bob","from":"alice"},
     "approval":{"url":"https://example.com/ok","label":"Release","expires":99},
     "cardQ":{"card":"c0","q":"why?"},
     "tick":{"label":"Report to Dreamshift","on":true,"hint":"h"},
     "start":1,"end":2}
    """#

    func testACardsFieldsReadAndWriteAsBefore() throws {
        let e = try JSONDecoder().decode(ChatEvent.self, from: Data(cardJSON.utf8))
        XCTAssertEqual(e.proposal?.splitText, "A\n\nB")
        XCTAssertEqual(e.proposal?.report, "r1")
        XCTAssertEqual(e.approval?.expires, 99)
        XCTAssertEqual(e.cardQ?.q, "why?")
        XCTAssertEqual(e.tick?.on, true)
        XCTAssertNil(e.action, "an action that is not a text reads as none")
        XCTAssertNil(e.start, "only a fold row has times")
        // ChatCache writes and reads the chat so.
        let enc = JSONEncoder()
        enc.outputFormatting = .sortedKeys
        XCTAssertEqual(try JSONDecoder().decode(ChatEvent.self, from: enc.encode(e)), e)
        let keys = try XCTUnwrap(JSONSerialization.jsonObject(with: enc.encode(e)) as? [String: Any]).keys.sorted()
        XCTAssertEqual(keys, ["action", "approval", "at", "cardQ", "id", "kind", "proposal", "question", "tick"])
    }

    func testEventsCompareByValueNotByBox() throws {
        let e = try JSONDecoder().decode(ChatEvent.self, from: Data(cardJSON.utf8))
        XCTAssertEqual(e, try JSONDecoder().decode(ChatEvent.self, from: Data(cardJSON.utf8)))
        var copy = e
        copy.tick?.on = false
        XCTAssertNotEqual(copy, e)
        XCTAssertEqual(e.tick?.on, true, "a change to a copy leaves the original")
        copy.tick?.on = true
        XCTAssertEqual(copy, e)
        // A row without a card keeps no box, also after a card field was set and cleared.
        var row = ChatEvent(id: "u", at: 1, kind: "user", text: "hi", by: "person")
        let plain = row
        XCTAssertNil(row.card)
        row.proposal = .init(kind: "merge")
        XCTAssertNotNil(row.card)
        row.proposal = nil
        XCTAssertNil(row.card)
        XCTAssertEqual(row, plain)
    }

    func testAFoldRowKeepsItsTimes() throws {
        let fold = try JSONDecoder().decode(ChatEvent.self, from: Data(#"{"id":"fold-f","at":3,"kind":"fold","from":"f","start":3,"end":6}"#.utf8))
        XCTAssertEqual([fold.start, fold.end], [3, 6])
        XCTAssertNil(fold.card)
        let back = try JSONDecoder().decode(ChatEvent.self, from: JSONEncoder().encode(fold))
        XCTAssertEqual([back.start, back.end], [3, 6], "a cached page keeps them")
        // A broken time reads as none and never fails the chat.
        let odd = try JSONDecoder().decode(ChatEvent.self, from: Data(#"{"id":"fold-g","at":3,"kind":"fold","start":"x","end":6}"#.utf8))
        XCTAssertNil(odd.start)
        XCTAssertEqual(odd.end, 6)
        // A page's decode keeps them for the poll's deltas.
        let page = try API.chatPage(Data(#"{"events":[{"id":"fold-g","at":3,"kind":"fold","from":"g","start":2,"end":7}],"older":0}"#.utf8))
        XCTAssertEqual([page.events.first?.start, page.events.first?.end], [2, 7])
    }
}
