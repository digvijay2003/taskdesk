import CryptoKit
import XCTest
@testable import Dreamshift

/// Every saved server gets a sealing key of its own (PushSeal.keyForServer(sid:)): a blob opens only as a notification
/// of the server whose key sealed it, so one server cannot make notifications (texts, buttons, badge, clear) of another.
final class PushSealServersTests: XCTestCase {
    private let keyA = SymmetricKey(size: .bits256)
    private let keyB = SymmetricKey(size: .bits256)
    private let shared = SymmetricKey(size: .bits256)

    private func seal(_ payload: [String: Any], _ key: SymmetricKey) throws -> String {
        let json = try JSONSerialization.data(withJSONObject: payload)
        return try XCTUnwrap(AES.GCM.seal(json, using: key, authenticating: PushSeal.aad).combined).base64EncodedString()
    }

    private func open(_ sealed: String, oldServers: [String]? = []) -> [String: Any]? {
        PushSeal.open(sealed, keys: ["net:a.example.com": keyA, "net:b.example.com": keyB], shared: shared, oldServers: oldServers)
    }

    func testOwnServersBlobOpens() throws {
        let p = try XCTUnwrap(open(try seal(["sid": "net:a.example.com", "taskId": "t-1", "answer": "Yes"], keyA)))
        XCTAssertEqual(p["sid"] as? String, "net:a.example.com")
        XCTAssertEqual(p["taskId"] as? String, "t-1")
    }

    func testServerCannotSealForAnotherServer() throws {
        // A's key, B's sid: A tries to make a notification whose button answers B's task with B's token.
        XCTAssertNil(open(try seal(["sid": "net:b.example.com", "taskId": "t-1", "answer": "Yes"], keyA)))
    }

    func testBlobWithoutSidIsTheOpeningKeysServer() throws {
        // A server without `sid` (older) must not land on whichever server is current: the key says whose it is.
        let p = try XCTUnwrap(open(try seal(["taskId": "t-1"], keyB)))
        XCTAssertEqual(p["sid"] as? String, "net:b.example.com")
    }

    func testSharedKeyOpensOnlyForServersNotToldTheirOwnKeyYet() throws {
        let forB = try seal(["sid": "net:b.example.com", "taskId": "t-1"], shared)
        XCTAssertNotNil(open(forB, oldServers: ["net:b.example.com"]), "B was not told its own key yet")
        XCTAssertNil(open(forB, oldServers: ["net:a.example.com"]), "B has its own key now: the shared one no longer speaks for it")
        XCTAssertNil(open(try seal(["taskId": "t-1"], shared), oldServers: ["net:a.example.com", "net:b.example.com"]), "no sid: whose is it?")
    }

    func testSharedKeyBeforeTheMoveStartedOpensAsBefore() throws {
        XCTAssertNotNil(open(try seal(["sid": "net:b.example.com"], shared), oldServers: nil))
    }

    func testUnknownKeyDoesNotOpen() throws {
        XCTAssertNil(open(try seal(["sid": "net:a.example.com"], SymmetricKey(size: .bits256))))
    }
}
