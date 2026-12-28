import XCTest
@testable import Dreamshift

/// WhatsApp's number rule (web/WhatsApp.tsx waNumber): the own-number check of the guided steps compares these.
final class WhatsAppNumberTests: XCTestCase {
    func testNumbers() {
        XCTAssertEqual(WhatsAppWords.number("+1 555 0100"), "15550100")
        XCTAssertEqual(WhatsAppWords.number("001 555 0100"), "15550100")
        XCTAssertEqual(WhatsAppWords.number("(+1) 555-0100"), "15550100")
        XCTAssertNil(WhatsAppWords.number("0555 0100"))
        XCTAssertNil(WhatsAppWords.number("12345"))
        XCTAssertNil(WhatsAppWords.number(""))
    }
}
