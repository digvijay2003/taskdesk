import XCTest
@testable import Dreamshift

/// Every case of web/paircode.cases.json (web/paircode.test.ts and Android's PairCodeTest run them too), and the
/// server's answer to a typed code.
final class PairCodeTests: XCTestCase {
    struct Cases: Decodable {
        var codes: [Code]
        var format: [Format]
        var display: [Display]
        var address: [Addr]
    }
    struct Code: Decodable { var `in`: String; var out: String? }
    struct Format: Decodable { var `in`: String; var out: String }
    struct Display: Decodable { var host: String; var port: Int; var out: String }
    struct Out: Decodable { var host: String; var port: Int }
    struct Addr: Decodable { var `in`: String; var out: Out? }

    private func load() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: PairCodeTests.self).url(forResource: "paircode.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testCodes() throws {
        let cases = try load()
        XCTAssertGreaterThan(cases.codes.count, 5)
        for c in cases.codes { XCTAssertEqual(PairCode.normalize(c.in), c.out, c.in) }
        for c in cases.format { XCTAssertEqual(PairCode.format(c.in), c.out, c.in) }
    }

    func testAddresses() throws {
        let cases = try load()
        for c in cases.display { XCTAssertEqual(PairCode.displayAddress(host: c.host, port: c.port), c.out, "\(c.host) \(c.port)") }
        for c in cases.address {
            XCTAssertEqual(PairCode.parseAddress(c.in), c.out.map { PairCode.Address(host: $0.host, port: $0.port) }, c.in)
        }
        XCTAssertEqual(PairCode.url(PairCode.Address(host: "192.0.2.10.sslip.io", port: 8444), "ABCDEFGHJKMN"),
                       "https://192.0.2.10.sslip.io:8444/pair/ABCDEFGHJKMN")
    }

    func testAnswers() {
        let a = PairCode.Address(host: "192.0.2.10.sslip.io", port: 8444)
        let token = String(repeating: "a", count: 40)
        let link = "taskdesk://join?control=https%3A%2F%2F192.0.2.10.sslip.io&target=taskdesk%3A5272&key=abc123abc123abc123&token=\(token)"
        XCTAssertEqual(PairCode.answer(a, status: 200, body: #"{"link":"\#(link)"}"#), .link(link))
        // A link for another server than the one typed is refused.
        let other = link.replacingOccurrences(of: "192.0.2.10", with: "198.51.100.7")
        XCTAssertNotEqual(PairCode.answer(a, status: 200, body: #"{"link":"\#(other)"}"#), .link(other))
        XCTAssertEqual(PairCode.answer(a, status: 200, body: #"{"link":"not a link"}"#), .problem("The server sent no Dreamshift code."))
        // A wrong code (the server's JSON), a server without typed codes (its plain 404), too many tries.
        XCTAssertEqual(PairCode.answer(a, status: 404, body: #"{"error":"x"}"#), .problem("This code is wrong, used or expired. Make a new one on the computer."))
        XCTAssertEqual(PairCode.answer(a, status: 404, body: "Not found.\n"), .problem("This server cannot take typed codes yet. Scan the QR code or paste the link."))
        XCTAssertEqual(PairCode.answer(a, status: 429, body: #"{"error":"x"}"#), .problem("Too many wrong codes. Wait 10 minutes, then try again."))
        // A redirect is not followed (the session does not) and gives no link.
        if case .link = PairCode.answer(a, status: 302, body: "") { XCTFail("a redirect gave a link") }
    }
}
