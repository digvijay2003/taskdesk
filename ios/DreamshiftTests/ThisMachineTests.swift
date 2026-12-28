import XCTest
@testable import Dreamshift

/// Whether a host is this device (ThisMachine.swift): every `thisMachine` case of web/localaddr.cases.json, the same
/// cases kit/test/localaddr.test.mjs and Android's ThisMachineTest run.
final class ThisMachineTests: XCTestCase {
    struct Cases: Decodable { var thisMachine: [Case] }
    struct Case: Decodable {
        var host: String
        var `is`: Bool
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ThisMachineTests.self).url(forResource: "localaddr.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).thisMachine
        XCTAssertGreaterThanOrEqual(cases.count, 20)
        for c in cases { XCTAssertEqual(ThisMachine.host(c.host), c.is, c.host) }
    }
}
