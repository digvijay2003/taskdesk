import XCTest
@testable import Dreamshift

/// "Share to…": every case of web/sharetargets.cases.json, the same cases web/sharetargets.test.ts and the Android
/// app's ShareTargetsTest run.
final class ShareTargetsTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        struct Case: Decodable { var name: String; var query: String; var tasks: [T]; var ids: [String] }
        struct T: Decodable { var id: String; var title: String; var cwd: String? }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ShareTargetsTests.self).url(forResource: "sharetargets.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(list.count, 5)
        for c in list {
            let items = c.tasks.map { ShareTargets.Item(id: $0.id, title: $0.title, cwd: $0.cwd) }
            XCTAssertEqual(ShareTargets.ids(items, query: c.query), c.ids, c.name)
        }
    }
}
