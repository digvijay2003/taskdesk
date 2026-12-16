import CryptoKit
import XCTest
@testable import Taskdesk

/// Sealed connector sign-in minting on iOS (ConnMint.swift): vault key parsing, https endpoint guard, OAuth refresh
/// and rotation, moveTo resealing, reveal, and subsequent remint.
final class ConnMintTests: XCTestCase {
    private func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private func makeVault(person: String, slug: String) -> (token: String, priv: P256.KeyAgreement.PrivateKey, pub: String) {
        let priv = P256.KeyAgreement.PrivateKey()
        let obj: [String: String] = ["p": person, "v": slug, "k": b64url(priv.rawRepresentation)]
        let raw = try! JSONSerialization.data(withJSONObject: obj)
        return ("tdv_" + b64url(raw), priv, priv.publicKey.x963Representation.base64EncodedString())
    }

    private func sealBundle(_ bundle: [String: Any], pub: String, person: String, vault: String, item: String) throws -> SealedToken {
        let d = try JSONSerialization.data(withJSONObject: bundle)
        let rpk = try P256.KeyAgreement.PublicKey(x963Representation: Data(base64Encoded: pub)!)
        let s = try Sealing.sealRaw(d, to: rpk, aad: try PwCrypto.fieldAad(person: person, vault: vault, item: item, field: "value"))
        return SealedToken(v: Sealing.version, epk: s.epk.base64EncodedString(), box: s.box.base64EncodedString(), kid: PwCrypto.keyCode(pub))
    }

    private func dummyKeep() -> SealedToken {
        SealedToken(v: 2, epk: "AAAA", box: "BBBB", kid: "0000-0000-0000-0000")
    }

    func testVaultKeyParsesAndRejectsInvalid() throws {
        let v = makeVault(person: "alice", slug: "connector-sign-ins")
        let parsed = try ConnMint.vaultKey(v.token)
        XCTAssertEqual(parsed.person, "alice")
        XCTAssertEqual(parsed.vault, "connector-sign-ins")
        XCTAssertEqual(parsed.publicKey, v.pub)
        XCTAssertThrowsError(try ConnMint.vaultKey("not-a-token"))
    }

    func testHttpsUrlRejectsInsecureAndCredentials() {
        XCTAssertNotNil(ConnMint.httpsUrl("https://oauth2.googleapis.com/token"))
        XCTAssertNil(ConnMint.httpsUrl("http://oauth2.googleapis.com/token"))
        XCTAssertNil(ConnMint.httpsUrl("https://user:pass@example.com/token"))
        XCTAssertNil(ConnMint.httpsUrl("ftp://example.com/token"))
    }

    func testMintRefreshRotationAndRemint() async throws {
        let v = makeVault(person: "alice", slug: "connector-sign-ins")
        let item = "aaaaaaaaaaaaaaaaaaaaaaaaaa"
        let bundle: [String: Any] = [
            "v": 1,
            "def": "abcd1234",
            "logins": ["refreshToken": "RT-1", "accessToken": "OLD"],
            "files": [
                ["env": "WORKSPACE_MCP_CREDENTIALS_DIR", "content": "{\"refresh_token\":\"RT-1\",\"token\":\"OLD\"}"],
            ],
            "mint": [
                "kind": "oauth",
                "tokenUrl": "https://login.provider.example/token",
                "clientId": "cid-1",
                "refreshToken": "RT-1",
                "scope": "mail.read",
                "account": "alice@example.com",
            ],
        ]
        let box = try sealBundle(bundle, pub: v.pub, person: "alice", vault: "connector-sign-ins", item: item)
        let mint = LoginMint(vault: "connector-sign-ins", item: item, box: box, keep: dummyKeep(), name: "Google (alice)")

        final class Counter: @unchecked Sendable { var n = 0; var rts: [String] = [] }
        let counter = Counter()
        let fetch: ConnMint.Fetch = { req in
            let body = String(data: req.httpBody ?? Data(), encoding: .utf8) ?? ""
            if let rt = body.split(separator: "&").first(where: { $0.hasPrefix("refresh_token=") }) {
                counter.rts.append(String(rt.dropFirst("refresh_token=".count)))
            }
            counter.n += 1
            let resp: [String: Any] = counter.n == 1
                ? ["access_token": "AT-1", "expires_in": 3600, "refresh_token": "RT-2"]
                : ["access_token": "AT-2", "expires_in": 1800]
            return (try JSONSerialization.data(withJSONObject: resp), 200)
        }

        let res = try await ConnMint.mintFromAsk(person: "alice", mint: mint, vaultToken: v.token, fetch: fetch, now: 1_000_000)
        let minted = try XCTUnwrap(res.answer["minted"] as? [String: Any])
        XCTAssertEqual(minted["accessToken"] as? String, "AT-1")
        XCTAssertEqual(minted["account"] as? String, "alice@example.com")
        XCTAssertEqual(res.answer["def"] as? String, "abcd1234")
        XCTAssertEqual(counter.rts, ["RT-1"])

        // Resealed box opens with the vault key and carries the rotated refresh token.
        let resealed = try XCTUnwrap(res.answer["resealed"] as? [String: Any])
        let opened = try Sealing.openRaw(
            v: resealed["v"] as? Int ?? 0,
            epk: resealed["epk"] as? String ?? "",
            box: resealed["box"] as? String ?? "",
            recipient: v.priv.publicKey.x963Representation,
            aad: try PwCrypto.fieldAad(person: "alice", vault: "connector-sign-ins", item: item, field: "value")
        ) { try v.priv.sharedSecretFromKeyAgreement(with: $0) }
        let again = try XCTUnwrap(JSONSerialization.jsonObject(with: opened) as? [String: Any])
        XCTAssertEqual((again["mint"] as? [String: Any])?["refreshToken"] as? String, "RT-2")
        XCTAssertEqual((again["logins"] as? [String: Any])?["refreshToken"] as? String, "RT-2")

        // Remint uses the rotated refresh token without resealing again when provider doesn't rotate.
        let held = try XCTUnwrap(res.held)
        let re = try await ConnMint.mintHeld(held, fetch: fetch, now: 2_000_000)
        XCTAssertEqual((re["minted"] as? [String: Any])?["accessToken"] as? String, "AT-2")
        XCTAssertNil(re["resealed"])
        XCTAssertEqual(counter.rts, ["RT-1", "RT-2"])
    }

    func testSignInSealedWithoutMintBuildsItFromTheTokenFileAndResealsIt() async throws {
        // As seals before the device minted left it: no `mint`, only the kit's Google token file with its client.
        let v = makeVault(person: "alice", slug: "connector-sign-ins")
        let item = "cccccccccccccccccccccccccc"
        let file: [String: Any] = ["token": "OLD", "refresh_token": "RT-old", "token_uri": "https://login.provider.example/token", "client_id": "cid-g", "client_secret": "cs-g", "scopes": ["mail.read", "mail.send"]]
        let content = String(decoding: try JSONSerialization.data(withJSONObject: file), as: UTF8.self)
        let bundle: [String: Any] = ["v": 1, "def": "abcd1234", "files": [["env": "WORKSPACE_MCP_CREDENTIALS_DIR", "name": "alice@example.com.json", "content": content]]]
        let box = try sealBundle(bundle, pub: v.pub, person: "alice", vault: "connector-sign-ins", item: item)
        let mint = LoginMint(vault: "connector-sign-ins", item: item, box: box, keep: dummyKeep(), name: "Google (alice)")

        final class Seen: @unchecked Sendable { var body = ""; var url = "" }
        let seen = Seen()
        let fetch: ConnMint.Fetch = { req in
            seen.body = String(data: req.httpBody ?? Data(), encoding: .utf8) ?? ""
            seen.url = req.url?.absoluteString ?? ""
            return (try JSONSerialization.data(withJSONObject: ["access_token": "AT-1", "expires_in": 3600]), 200)
        }
        let res = try await ConnMint.mintFromAsk(person: "alice", mint: mint, vaultToken: v.token, fetch: fetch, now: 1_000_000)
        XCTAssertEqual((res.answer["minted"] as? [String: Any])?["accessToken"] as? String, "AT-1")
        XCTAssertEqual((res.answer["minted"] as? [String: Any])?["account"] as? String, "alice@example.com")
        XCTAssertEqual(seen.url, "https://login.provider.example/token")
        XCTAssertTrue(seen.body.contains("refresh_token=RT-old"))
        XCTAssertTrue(seen.body.contains("client_id=cid-g"))
        XCTAssertTrue(seen.body.contains("client_secret=cs-g"))

        // Sealed again with its new mint part, so the next approval does not need the fallback.
        let resealed = try XCTUnwrap(res.answer["resealed"] as? [String: Any])
        let opened = try Sealing.openRaw(
            v: resealed["v"] as? Int ?? 0,
            epk: resealed["epk"] as? String ?? "",
            box: resealed["box"] as? String ?? "",
            recipient: v.priv.publicKey.x963Representation,
            aad: try PwCrypto.fieldAad(person: "alice", vault: "connector-sign-ins", item: item, field: "value")
        ) { try v.priv.sharedSecretFromKeyAgreement(with: $0) }
        let again = try XCTUnwrap(JSONSerialization.jsonObject(with: opened) as? [String: Any])
        let m = try XCTUnwrap(again["mint"] as? [String: Any])
        XCTAssertEqual(m["kind"] as? String, "oauth")
        XCTAssertEqual(m["refreshToken"] as? String, "RT-old")
        XCTAssertEqual(m["scope"] as? String, "mail.read mail.send")

        // A bundle with nothing to refresh with still says so.
        XCTAssertNil(ConnMint.mintOfBundle(["v": 1, "files": [["env": "WORKSPACE_MCP_CREDENTIALS_DIR", "content": "{\"token\":\"x\"}"]]]))
    }

    func testMoveToResealsIntoTargetVaultAndRevealReturnsBundle() async throws {
        let oldV = makeVault(person: "alice", slug: "keys-asks-you")
        let newV = makeVault(person: "alice", slug: "connector-sign-ins")
        let oldItem = "aaaaaaaaaaaaaaaaaaaaaaaaaa"
        let newItem = "bbbbbbbbbbbbbbbbbbbbbbbbbb"
        let bundle: [String: Any] = [
            "v": 1,
            "def": "def1",
            "mint": ["kind": "static", "accessToken": "STATIC-1"],
        ]
        let box = try sealBundle(bundle, pub: oldV.pub, person: "alice", vault: "keys-asks-you", item: oldItem)

        // Move to new vault
        let moveMint = LoginMint(
            vault: "keys-asks-you", item: oldItem, box: box, keep: dummyKeep(), name: "Slack",
            moveTo: LoginMintMoveTo(vault: "connector-sign-ins", item: newItem, keep: dummyKeep()),
            reveal: nil
        )
        let moved = try await ConnMint.mintFromAsk(person: "alice", mint: moveMint, vaultToken: oldV.token, targetToken: newV.token, now: 1_000_000)
        XCTAssertEqual((moved.answer["minted"] as? [String: Any])?["accessToken"] as? String, "STATIC-1")
        let resealed = try XCTUnwrap(moved.answer["resealed"] as? [String: Any])
        let opened = try Sealing.openRaw(
            v: resealed["v"] as? Int ?? 0,
            epk: resealed["epk"] as? String ?? "",
            box: resealed["box"] as? String ?? "",
            recipient: newV.priv.publicKey.x963Representation,
            aad: try PwCrypto.fieldAad(person: "alice", vault: "connector-sign-ins", item: newItem, field: "value")
        ) { try newV.priv.sharedSecretFromKeyAgreement(with: $0) }
        let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: opened) as? [String: Any])
        XCTAssertEqual(decoded["def"] as? String, "def1")

        // Reveal returns bundle without refreshing or holding
        let revealMint = LoginMint(vault: "keys-asks-you", item: oldItem, box: box, keep: dummyKeep(), name: "Slack", moveTo: nil, reveal: true)
        let rev = try await ConnMint.mintFromAsk(person: "alice", mint: revealMint, vaultToken: oldV.token, now: 1_000_000)
        XCTAssertNil(rev.held)
        XCTAssertTrue((rev.answer["revealed"] as? String)?.contains("STATIC-1") == true)
    }
}
