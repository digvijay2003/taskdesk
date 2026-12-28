import XCTest
@testable import Dreamshift

/// Settings › App › Open links in: the stored choice, and the Bool of the builds before Ask each time still read.
final class LinkOpeningTests: XCTestCase {
    private func defaults() -> UserDefaults {
        let name = "LinkOpeningTests-\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }

    func testOldBoolStillReads() {
        let d = defaults()
        XCTAssertEqual(LinkOpening.stored(d), .browser)
        d.set(true, forKey: LinkOpening.key)
        XCTAssertEqual(LinkOpening.stored(d), .app)
    }

    func testNewChoiceWinsAndKeepsTheBool() {
        let d = defaults()
        LinkOpening.set(.ask, d)
        XCTAssertEqual(LinkOpening.stored(d), .ask)
        XCTAssertFalse(d.bool(forKey: LinkOpening.key))
        LinkOpening.set(.app, d)
        XCTAssertTrue(d.bool(forKey: LinkOpening.key))
        LinkOpening.set(.server, d)
        XCTAssertEqual(LinkOpening.stored(d), .server)
        XCTAssertFalse(d.bool(forKey: LinkOpening.key))
    }
}
