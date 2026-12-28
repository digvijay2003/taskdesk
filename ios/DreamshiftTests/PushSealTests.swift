import CryptoKit
import UserNotifications
import XCTest
@testable import Dreamshift

/// The phone's half of server/pushrelay.ts: a notification sealed by the server (server/pushseal.cases.json) opens
/// with the phone's key, and its texts, buttons and task land in the notification the extension shows.
final class PushSealTests: XCTestCase {
    struct Case: Decodable { var aad: String; var key: String; var sealed: String }

    private func load() throws -> (Case, [String: Any]) {
        let url = try XCTUnwrap(Bundle(for: PushSealTests.self).url(forResource: "pushseal.cases", withExtension: "json"))
        let data = try Data(contentsOf: url)
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return (try JSONDecoder().decode(Case.self, from: data), try XCTUnwrap(all["payload"] as? [String: Any]))
    }

    func testServerSealOpensAndApplies() throws {
        let (c, payload) = try load()
        XCTAssertEqual(c.aad, String(decoding: PushSeal.aad, as: UTF8.self))
        let key = SymmetricKey(data: try XCTUnwrap(Data(base64Encoded: c.key)))
        let opened = try XCTUnwrap(PushSeal.open(c.sealed, key: key))
        XCTAssertEqual(opened["taskId"] as? String, payload["taskId"] as? String)
        let content = UNMutableNotificationContent()
        content.title = "Dreamshift"
        content.body = "A chat needs you"
        content.userInfo = ["e": c.sealed]
        PushSeal.apply(opened, to: content)
        XCTAssertEqual(content.title, "Fix the login")
        XCTAssertEqual(content.subtitle, "Recommended: Yes")
        XCTAssertEqual(content.body, "Merge the PR?")
        XCTAssertEqual(content.categoryIdentifier, "td-ask-option")
        XCTAssertEqual(content.threadIdentifier, "t-123")
        XCTAssertEqual(content.userInfo["taskId"] as? String, "t-123")
        XCTAssertEqual(content.userInfo["answer"] as? String, "Yes")
        XCTAssertNil(content.userInfo["e"])
    }

    func testWrongKeyDoesNotOpen() throws {
        let (c, _) = try load()
        XCTAssertNil(PushSeal.open(c.sealed, key: SymmetricKey(size: .bits256)))
    }

    func testBadBlobsDoNotOpen() {
        let key = SymmetricKey(size: .bits256)
        for bad in ["", "AAAA", "!!", "not base64 at all", String(repeating: "A", count: 36), String(repeating: "A", count: 40_000)] {
            XCTAssertNil(PushSeal.open(bad, key: key), bad.prefix(12).description)
        }
        let content = UNMutableNotificationContent()
        content.title = "Dreamshift"
        content.userInfo = ["e": "AAAA"]
        XCTAssertEqual(PushSeal.opened(content.userInfo)["e"] as? String, "AAAA")
    }
}
