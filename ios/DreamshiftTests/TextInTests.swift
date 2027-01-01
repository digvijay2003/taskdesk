import XCTest
@testable import Dreamshift

/// Every case of web/textin.cases.json, the same cases web/textin.test.ts and Android's TextInTest run.
final class TextInTests: XCTestCase {
    struct Cases: Decodable {
        var plain: [Plain]
        var number: [Number]
        var trigger: [Trigger]
        var slash: [Slash]
        var spaces: [String]
    }
    struct Plain: Decodable { var `in`: String; var out: String; var why: String }
    struct Number: Decodable { var `in`: String; var out: Double? }
    struct Hit: Decodable, Equatable { var start: Int; var query: String }
    struct Trigger: Decodable { var text: String; var sign: String; var max: Int; var out: Hit?; var why: String }
    struct Slash: Decodable { var `in`: String; var out: String? }

    private func load() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: TextInTests.self).url(forResource: "textin.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testCases() throws {
        let cases = try load()
        XCTAssertGreaterThan(cases.plain.count, 10)
        for c in cases.plain { XCTAssertEqual(TextIn.plain(c.in), c.out, "\(c.in) (\(c.why))") }
        for c in cases.number { XCTAssertEqual(TextIn.parseNumber(c.in), c.out, c.in) }
        XCTAssertGreaterThan(cases.trigger.count, 10)
        for c in cases.trigger {
            let got = TextIn.triggerAt(c.text, caret: (c.text as NSString).length, sign: c.sign, max: c.max).map { Hit(start: $0.start, query: $0.query) }
            XCTAssertEqual(got, c.out, "\(c.text) \(c.sign) (\(c.why))")
        }
        for c in cases.slash { XCTAssertEqual(TextIn.slashDraft(c.in), c.out, c.in) }
    }

    /// TextIn.jsSpace holds exactly the code points of JavaScript's \s that the web checked.
    func testSpaces() throws {
        let want = try load().spaces.compactMap { UInt32($0, radix: 16) }
        XCTAssertGreaterThan(want.count, 20)
        let re = try NSRegularExpression(pattern: "[\(TextIn.jsSpace)]")
        var got: [UInt32] = []
        for cp in UInt32(0)...0xFFFF where !(0xD800...0xDFFF).contains(cp) {
            guard let scalar = Unicode.Scalar(cp) else { continue }
            let s = String(scalar)
            if re.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil { got.append(cp) }
        }
        XCTAssertEqual(got, want)
    }
}
