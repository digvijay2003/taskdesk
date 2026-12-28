import XCTest
@testable import Dreamshift

/// The app's deep links under both names: every case of web/deeplink.cases.json, the same cases web/deeplink.test.ts,
/// electron/deeplink.test.cjs and the Android app's DeepLinkTest run.
final class DeepLinkTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        struct Case: Decodable { var name: String; var url: String; var want: String }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: DeepLinkTests.self).url(forResource: "deeplink.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(list.count, 5)
        for c in list {
            XCTAssertEqual(DeepLink.canonical(c.url), c.want, c.name)
            if let u = URL(string: c.url), let w = URL(string: c.want) {
                XCTAssertEqual(DeepLink.canonical(u).absoluteString, w.absoluteString, c.name)
            }
        }
    }

    /// The handlers take a `dreamshift://` link like its `taskdesk://` form.
    func testHandlers() throws {
        XCTAssertEqual(DeepLink.canonical("  dreamshift://join?key=k1"), "  taskdesk://join?key=k1")
        let key = String(repeating: "k", count: 16)
        let join = try XCTUnwrap(URL(string: "dreamshift://join?control=https://mesh.example.com&target=taskdesk:80&key=\(key)"))
        XCTAssertEqual(Pairing.from(url: join)?.mesh, MeshServer(control: "https://mesh.example.com", target: "taskdesk:80"))
        XCTAssertTrue(Pairing.isComputerJoin(join))
        XCTAssertTrue(Pairing.isOldCode(URL(string: "DreamShift://pair?host=100.64.0.1&token=t")!))
        XCTAssertEqual(PreviewAddress.parse("dreamshift://netshare/abc123"), "taskdesk://netshare/abc123")
        // Links the app makes stay taskdesk:// (older apps only open that).
        XCTAssertEqual(NetLinks.shareLink("0123456789abcdef"), "taskdesk://netshare/0123456789abcdef")
    }
}
