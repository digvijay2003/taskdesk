import XCTest
@testable import Dreamshift

/// The setup wizard's API key screen (S3): every case of web/keystep.cases.json, the same cases web/keystep.test.ts and
/// the Android app's KeyStepTest run.
final class KeyStepTests: XCTestCase {
    struct View: Decodable { var step: String?; var provider: String?; var busy: String?; var creating: Bool? }
    struct Cases: Decodable {
        var taken: [Taken]
        var start: [Start]
        struct Taken: Decodable { var name: String; var view: View?; var leftPlan: Bool; var taken: Bool }
        struct Start: Decodable { var name: String; var view: View?; var who: String?; var known: Bool; var start: Bool }
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: KeyStepTests.self).url(forResource: "keystep.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testTakenCases() throws {
        let list = try cases().taken
        XCTAssertGreaterThanOrEqual(list.count, 8)
        for c in list {
            XCTAssertEqual(KeyStep.taken(step: c.view?.step, busy: c.view?.busy, creating: c.view?.creating ?? false, leftPlan: c.leftPlan), c.taken, c.name)
        }
    }

    func testStartCases() throws {
        let list = try cases().start
        XCTAssertGreaterThanOrEqual(list.count, 9)
        for c in list {
            XCTAssertEqual(KeyStep.start(step: c.view?.step, provider: c.view?.provider, creating: c.view?.creating ?? false, who: c.who, known: c.known), c.start, c.name)
        }
    }
}
