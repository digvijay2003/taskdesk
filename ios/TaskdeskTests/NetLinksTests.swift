import XCTest
@testable import Taskdesk

/// Where a link opens on a phone paired over the Dreamshift network: every case of web/netlinks.cases.json, the same
/// cases web/netlinks.test.ts and the Android app's NetLinksTest run.
final class NetLinksTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        struct Case: Decodable { var name: String; var url: String; var ctx: Ctx; var want: Want }
        struct Ctx: Decodable { var mesh: Bool; var hosts: [String] }
        struct Want: Decodable { var kind: String; var id: String?; var path: String?; var port: Int? }
    }

    private static func want(_ w: Cases.Want) -> NetLink? {
        switch w.kind {
        case "share": return w.id.flatMap { id in w.path.map { .share(id: id, path: $0) } }
        case "local-browser", "preview": return w.path.map { .localBrowser(path: $0) }
        case "port": return w.port.flatMap { p in w.path.map { .port(port: p, path: $0) } }
        case "server": return w.path.map { .server(path: $0) }
        case "web": return .web
        default: return nil
        }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: NetLinksTests.self).url(forResource: "netlinks.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(list.count, 10)
        for c in list {
            let want = try XCTUnwrap(Self.want(c.want), c.name)
            XCTAssertEqual(NetLinks.route(c.url, NetCtx(mesh: c.ctx.mesh, hosts: c.ctx.hosts)), want, c.name)
        }
    }

    /// A share link under the new name (DeepLink) opens like its `taskdesk://` form; the share extension's
    /// `dreamshift://share?id=…` is no share link.
    func testNewNameLinks() {
        let id = "0123456789abcdef"
        XCTAssertEqual(NetLinks.route("dreamshift://netshare/\(id)/app?x=1", .none), .share(id: id, path: "/app?x=1"))
        XCTAssertEqual(NetLinks.route("DreamShift://share/\(id)", .none), .share(id: id, path: "/"))
        XCTAssertEqual(NetLinks.route("dreamshift://share?id=7D9F3A2E-1C4B-4E8A-9F00-123456789ABC", .none), .web)
    }

    /// The share loader asks only for `/s/<that id>/…`, never a path that climbs out of it.
    func testShareScheme() throws {
        let id = "0123456789abcdef"
        let u = try XCTUnwrap(ShareScheme.url(id: id, path: "/app/a b?x=1#top"))
        XCTAssertEqual(u.scheme, ShareScheme.scheme)
        XCTAssertEqual(u.host, id)
        XCTAssertEqual(ShareScheme.serverPath(u), "/s/\(id)/app/a%20b?x=1")
        XCTAssertEqual(ShareScheme.serverPath(URL(string: "taskdesk-share://\(id)")!), "/s/\(id)/")
        XCTAssertNil(ShareScheme.url(id: "not-an-id", path: "/"))
        for bad in ["/a/%2e%2e/api", "/a/.%2E/x", "/a/%2E", "/a%2f..%2fb", "/a%5c..%5cb"] {
            XCTAssertNil(ShareScheme.serverPath(URL(string: "taskdesk-share://\(id)\(bad)")!), bad)
        }
        // Raw dot segments: refused, or (where URL itself already removed them) still inside the share.
        for bad in ["/../api/tasks", "/./a", "/a/../../api"] {
            guard let u = URL(string: "taskdesk-share://\(id)\(bad)"), let p = ShareScheme.serverPath(u) else { continue }
            XCTAssertTrue(p.hasPrefix("/s/\(id)/") && !p.contains("/../") && !p.contains("/./"), bad)
        }
        XCTAssertNil(ShareScheme.serverPath(URL(string: "taskdesk-share://not-an-id/")!))
        XCTAssertNil(ShareScheme.serverPath(URL(string: "taskdesk-preview://\(id)/")!))
    }
}
