import XCTest
@testable import Dreamshift

/// The protected connectors' pages (VaultView.swift, LoginsView.swift) with what older servers and older app versions
/// left behind.
final class VaultPageTests: XCTestCase {
    /// An older server sends a call's path and its HTTP status number: it reads as the tool and ok or error.
    func testOlderServersCallDecodes() throws {
        let json = #"[{"at":5,"path":"/gmail/v1/users/me/messages","status":200},{"at":6,"path":"/drive/v3/files","status":403},{"at":7,"tool":"search","status":"error"},{"at":8}]"#
        let calls = try JSONDecoder().decode([VaultCall].self, from: Data(json.utf8))
        XCTAssertEqual(calls.map(\.tool), ["/gmail/v1/users/me/messages", "/drive/v3/files", "search", "?"])
        XCTAssertEqual(calls.map(\.status), ["ok", "error", "error", "ok"])
        XCTAssertEqual(calls.map(\.at), [5, 6, 7, 8])
    }

    /// A Google or Microsoft account an older app version kept on this phone: its row says to sign it in again on the
    /// server; one from before connector names shows its email alone; a server connector says where its sign-in is.
    @MainActor
    func testAccountKeptOnThePhoneByAnOlderVersion() {
        let view = LoginsView()
        let kept = VaultAccount(id: "a1", provider: "google", email: "alice@example.com", connector: "gmail")
        XCTAssertEqual(view.accountLine(kept), "alice@example.com · " + tr("sign in again on the server (Needs you above)"))
        let older = VaultAccount(id: "a2", provider: "google", email: "bob@example.com")
        XCTAssertEqual(view.accountLine(older), "bob@example.com")
        let server = VaultAccount(id: "a3", provider: "google", email: "", connector: "gmail", kind: "connector")
        XCTAssertEqual(view.accountLine(server), tr("Key or sign-in on the server · asks you here"))
    }
}
