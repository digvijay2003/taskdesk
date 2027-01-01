import XCTest
@testable import Dreamshift

/// GET /api/me of an older server (Me in API.swift): the fields it leaves out read as before.
final class MeTests: XCTestCase {
    private func me(_ json: String) throws -> Me { try JSONDecoder().decode(Me.self, from: Data(json.utf8)) }

    /// No `voice` and no `caps` (an older server): the mic shows, as before; the person's voice switch off hides it.
    func testOlderServerShowsTheMic() throws {
        let old = try me(#"{"multiplayer":false,"workingChip":false}"#)
        XCTAssertNil(old.voice)
        XCTAssertNil(old.caps)
        XCTAssertTrue(old.micShown)
        XCTAssertTrue(try me(#"{"multiplayer":false,"workingChip":false,"caps":{}}"#).micShown, "caps without dictation: as before")
        XCTAssertFalse(try me(#"{"multiplayer":false,"workingChip":false,"voice":false}"#).micShown)
    }

    /// No `addsAccounts` (an older server): the app adds accounts only on a shared server.
    @MainActor
    func testOlderServerAddsAccountsOnlyWhenShared() throws {
        let store = Store()
        store.me = try me(#"{"multiplayer":true,"workingChip":false}"#)
        XCTAssertTrue(store.addsAccounts)
        store.me = try me(#"{"multiplayer":false,"workingChip":false}"#)
        XCTAssertFalse(store.addsAccounts)
        store.me = try me(#"{"multiplayer":false,"workingChip":false,"addsAccounts":true}"#)
        XCTAssertTrue(store.addsAccounts, "a newer server says it itself")
    }
}
