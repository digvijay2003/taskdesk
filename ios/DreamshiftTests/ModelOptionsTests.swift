import XCTest
@testable import Dreamshift

/// A model's options (reasoning, speed, …): every case of web/modeloptions.cases.json, the same cases
/// web/modeloptions.test.ts and the Android app's ModelOptionsTest run.
final class ModelOptionsTests: XCTestCase {
    typealias O = ModelOptions
    struct Cases: Decodable {
        var sets: [String: [O.Descriptor]]
        var current: [Current]
        var valid: [Valid]
        var next: [Next]
        var reasoning: [Reasoning]
        var detail: [Detail]
        struct Current: Decodable { var set: String; var id: String; var traits: O.Traits?; var out: O.Value }
        struct Valid: Decodable { var set: String; var traits: O.Traits?; var out: O.Traits }
        struct Next: Decodable { var set: String; var traits: O.Traits?; var id: String; var value: O.Value; var out: O.Traits }
        struct Reasoning: Decodable { var set: String; var id: String? }
        struct Detail: Decodable { var set: String; var traits: O.Traits?; var out: String }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ModelOptionsTests.self).url(forResource: "modeloptions.cases", withExtension: "json"))
        let c = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(c.current.count, 50)
        for x in c.current {
            let d = try XCTUnwrap(c.sets[x.set]?.first { $0.id == x.id })
            XCTAssertEqual(O.current(d, x.traits), x.out, "\(x.set) \(x.id) \(String(describing: x.traits))")
        }
        for x in c.valid { XCTAssertEqual(O.valid(c.sets[x.set]!, x.traits), x.out, "\(x.set) \(String(describing: x.traits))") }
        for x in c.next { XCTAssertEqual(O.next(c.sets[x.set]!, x.traits, id: x.id, value: x.value), x.out, "\(x.set) \(x.id)=\(x.value)") }
        for x in c.reasoning { XCTAssertEqual(O.reasoning(c.sets[x.set]!)?.id, x.id, x.set) }
        for x in c.detail { XCTAssertEqual(O.detail(c.sets[x.set]!, x.traits), x.out, "\(x.set) \(String(describing: x.traits))") }
    }
}
