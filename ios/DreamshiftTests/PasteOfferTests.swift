import XCTest
@testable import Dreamshift

/// The reply box's file paste (FilePaste.swift): whether the clipboard offers files is read at a few moments and kept,
/// so UIKit's many paste checks while the person types never read the clipboard of another process.
final class PasteOfferTests: XCTestCase {
    func testReadsOnlyWhenTheClipboardChanged() {
        var offer = PasteOffer()
        var reads = 0
        XCTAssertFalse(offer.offers, "nothing read yet: no files")
        XCTAssertTrue(offer.refresh(changeCount: 3) { reads += 1; return true })
        XCTAssertTrue(offer.refresh(changeCount: 3) { reads += 1; return false }, "same clipboard: the kept answer")
        XCTAssertEqual(reads, 1)
        XCTAssertFalse(offer.refresh(changeCount: 4) { reads += 1; return false }, "a copy since: read again")
        XCTAssertEqual(reads, 2)
        XCTAssertFalse(offer.offers)
    }

    func testForceReadsAgain() {
        var offer = PasteOffer()
        offer.refresh(changeCount: 1) { false }
        XCTAssertTrue(offer.refresh(changeCount: 1, force: true) { true }, "the Paste itself reads now")
        XCTAssertTrue(offer.offers)
        XCTAssertEqual(offer.count, 1)
    }
}
