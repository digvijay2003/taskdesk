import XCTest
@testable import Dreamshift

/// The local browser's loopback addresses (PreviewListeners.swift): what the web view may load, and how an address maps
/// to the app's own link and back. The listeners themselves are tested on the Go side (mesh/meshclient/preview_test.go).
final class PreviewListenersTests: XCTestCase {
    private let id = "0123456789abcdef"
    private let token = String(repeating: "ab", count: 32)

    func testFileAddressAndBack() throws {
        let u = try XCTUnwrap(PreviewListeners.fileURL(port: 49152, link: "/local-browser/abcdefghijklmnopqrstuv/docs/My%20Plan.md?raw=1#top"))
        XCTAssertEqual(u.absoluteString, "http://127.0.0.1:49152/local-browser/abcdefghijklmnopqrstuv/docs/My%20Plan.md?raw=1#top")
        XCTAssertEqual(PreviewListeners.filePath(of: u, port: 49152), "/local-browser/abcdefghijklmnopqrstuv/docs/My%20Plan.md?raw=1")
        // A relative link of the page stays on the listener and maps back to the same folder.
        let pic = URL(string: "img/a.png", relativeTo: u)!.absoluteURL
        XCTAssertEqual(PreviewListeners.filePath(of: pic, port: 49152), "/local-browser/abcdefghijklmnopqrstuv/docs/img/a.png")
        // The legacy path works, a raw space is encoded.
        XCTAssertEqual(PreviewListeners.fileURL(port: 1234, link: "/preview/abcdefghijklmnopqrstuv/a b.html")?.absoluteString,
                       "http://127.0.0.1:1234/preview/abcdefghijklmnopqrstuv/a%20b.html")
    }

    func testFilesRefuseWhatTheListenerWouldNotServe() {
        for bad in ["/api/tasks", "/s/\(id)/", "//evil.example/local-browser/x", "local-browser/x", "",
                    "/local-browser/x/../../api", "/local-browser/x/%2e%2e/api", "/local-browser/x/.%2E/y", "/local-browser/x/./y",
                    "/local-browser/x\\..\\y", "/local-browser/x%5cy", "/local-browser/x%2fy", "/local-browser/x\u{0}y", "/local-browser/x%00y"] {
            XCTAssertNil(PreviewListeners.fileURL(port: 4000, link: bad), bad)
        }
        XCTAssertNil(PreviewListeners.fileURL(port: 0, link: "/local-browser/abc/a.html"))
        XCTAssertNil(PreviewListeners.fileURL(port: 70000, link: "/local-browser/abc/a.html"))
    }

    func testFilePathOnlyForThatListener() {
        let ok = URL(string: "http://127.0.0.1:4000/local-browser/abc/a.html")!
        XCTAssertEqual(PreviewListeners.filePath(of: ok, port: 4000), "/local-browser/abc/a.html")
        for other in ["http://127.0.0.1:4001/local-browser/abc/a.html", "http://localhost:4000/local-browser/abc/a.html",
                      "https://127.0.0.1:4000/local-browser/abc/a.html", "http://127.0.0.1:4000/api/tasks",
                      "http://127.0.0.1:4000/local-browser/x/%2e%2e/api", "http://example.com:4000/local-browser/abc/a.html"] {
            XCTAssertNil(PreviewListeners.filePath(of: URL(string: other)!, port: 4000), other)
        }
    }

    func testOpenAddressOfAShare() throws {
        let u = try XCTUnwrap(PreviewListeners.openURL(port: 5000, token: token, page: "/app/a b?x=1&y=/z#top"))
        XCTAssertEqual(u.scheme, "http")
        XCTAssertEqual(u.host, "127.0.0.1")
        XCTAssertEqual(u.port, 5000)
        XCTAssertEqual(u.path, "/__td/open/\(token)")
        // The page is one query value: `&`, `=`, `?` and `/` inside it do not leak out as parameters of the address.
        let c = try XCTUnwrap(URLComponents(url: u, resolvingAgainstBaseURL: false))
        XCTAssertEqual(c.queryItems?.count, 1)
        XCTAssertEqual(c.queryItems?.first?.name, "to")
        XCTAssertEqual(c.queryItems?.first?.value, "/app/a b?x=1&y=/z")
        XCTAssertEqual(c.fragment, "top")
        XCTAssertEqual(PreviewListeners.openURL(port: 5000, token: token, page: "")?.query, "to=%2F")
    }

    func testOpenAddressRefusesOtherTargetsAndTokens() {
        for bad in ["//evil.example/", "/\\evil", "evil", "https://evil.example/", "/a\r\nSet-Cookie: x=1", "/a\nb", "/a/../b", "/a/%2e%2E/b", "/%5c"] {
            XCTAssertNil(PreviewListeners.openURL(port: 5000, token: token, page: bad), bad)
        }
        for bad in ["", "short", "a/b", "a b\(token)", "x?y=\(token)", String(repeating: "a", count: 200), "../\(token)"] {
            XCTAssertNil(PreviewListeners.openURL(port: 5000, token: bad, page: "/"), bad)
        }
        XCTAssertNil(PreviewListeners.openURL(port: 0, token: token, page: "/"))
        XCTAssertNil(PreviewListeners.openURL(port: 65536, token: token, page: "/"))
    }

    func testSharePageMapsBack() throws {
        let u = try XCTUnwrap(PreviewListeners.pageURL(port: 5000, page: "/app?x=1#top"))
        XCTAssertEqual(PreviewListeners.sharePage(of: u, port: 5000), "/app?x=1")
        XCTAssertEqual(PreviewListeners.sharePage(of: URL(string: "http://127.0.0.1:5000")!, port: 5000), "/")
        XCTAssertNil(PreviewListeners.sharePage(of: u, port: 5001))
        XCTAssertNil(PreviewListeners.sharePage(of: URL(string: "http://127.0.0.1:5000/__td/open/\(token)?to=%2F")!, port: 5000))
        XCTAssertNil(PreviewListeners.sharePage(of: URL(string: "http://example.com:5000/")!, port: 5000))
    }

    func testOnlyTheListenersPortsLoad() {
        let ports = PreviewListeners.Ports(files: 4000, shares: [id: 5000, "fedcba9876543210": 5001])
        XCTAssertEqual(ports.owner(of: URL(string: "http://127.0.0.1:4000/local-browser/x/a.html")!), .files)
        XCTAssertEqual(ports.owner(of: URL(string: "http://127.0.0.1:5000/app")!), .share(id))
        XCTAssertEqual(ports.owner(of: URL(string: "http://127.0.0.1:5001/")!), .share("fedcba9876543210"))
        for other in ["http://127.0.0.1:4002/", "http://127.0.0.1/", "https://127.0.0.1:4000/", "http://localhost:4000/", "http://[::1]:4000/",
                      "http://192.0.2.1:4000/", "taskdesk-preview://task/x"] {
            XCTAssertNil(ports.owner(of: URL(string: other)!), other)
        }
        // Another loopback port or name is blocked, the listeners and the rest of the web are not.
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "http://127.0.0.1:4000/local-browser/x/")!, ports: ports), .allow)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "http://127.0.0.1:8080/")!, ports: ports), .block)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "http://localhost:4000/")!, ports: ports), .block)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "http://[::1]:4000/")!, ports: ports), .block)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "http://app.localhost/")!, ports: ports), .block)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "ws://127.0.0.1:9999/")!, ports: ports), .block)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "https://claude.ai/x")!, ports: ports), .allow)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "about:blank")!, ports: ports), .allow)
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "blob:http://127.0.0.1:4000/abc")!, ports: ports), .allow)
        // Before any listener is asked for, no loopback port loads.
        XCTAssertEqual(PreviewListeners.policy(for: URL(string: "http://127.0.0.1:4000/")!, ports: PreviewListeners.Ports()), .block)
    }

    private func answer(_ code: Int, _ headers: [String: String]) -> HTTPURLResponse {
        HTTPURLResponse(url: URL(string: "http://127.0.0.1:4000/local-browser/x/")!, statusCode: code, httpVersion: "HTTP/1.1", headerFields: headers)!
    }

    func testAListenersErrorAnswerIsNoPage() {
        XCTAssertEqual(PreviewListeners.failure(of: answer(502, ["X-Taskdesk-Net-Error": "removed"])), .removed)
        XCTAssertEqual(PreviewListeners.failure(of: answer(502, ["x-taskdesk-net-error": "unreachable"])), .offline)
        XCTAssertEqual(PreviewListeners.failure(of: answer(502, ["X-Taskdesk-Net-Error": "stopped"])), .offline)
        XCTAssertTrue(PreviewListeners.Failure.offline.transient)
        XCTAssertFalse(PreviewListeners.Failure.removed.transient)
        XCTAssertEqual(PreviewListeners.failure(of: answer(404, ["X-Taskdesk-Share-Error": "not_found"])), .shareGone)
        XCTAssertEqual(PreviewListeners.failure(of: answer(502, ["X-Taskdesk-Share-Error": "not_listening"])), .shareDown)
        XCTAssertNil(PreviewListeners.failure(of: answer(200, ["Content-Type": "text/html"])))
        XCTAssertNil(PreviewListeners.failure(of: answer(404, [:])), "a plain 404 of a file is the page itself")
        XCTAssertNil(PreviewListeners.failure(of: answer(502, ["X-Taskdesk-Share-Error": "other"])))
    }

    func testTargetsOfLinks() {
        XCTAssertEqual(PreviewLink.files("/local-browser/x/a.html").target, .files("/local-browser/x/a.html"))
        XCTAssertNil(PreviewLink.port(5173, "/").target)
        XCTAssertNil(PreviewLink.note("x").target)
        XCTAssertEqual(PreviewTarget.web(URL(string: "https://a.example/")!).webURL?.host, "a.example")
        XCTAssertNil(PreviewTarget.files("/local-browser/x/").webURL)
    }
}
