import XCTest
@testable import Dreamshift

/// Create my server on the phone (CreateServer.swift, docs/phone-setup.md): the page's requests, the models it draws,
/// the text for an agent, and the token answer of a computer's join (CreateServerJoin.swift).
final class PhoneSetupTests: XCTestCase {
    func testRequestsAreHttpsOnly() throws {
        XCTAssertTrue(PhoneSetupRules.allowed(URL(string: "https://api.hetzner.cloud/v1/servers")!))
        XCTAssertFalse(PhoneSetupRules.allowed(URL(string: "http://api.hetzner.cloud/v1/servers")!))
        XCTAssertFalse(PhoneSetupRules.allowed(URL(string: "file:///etc/passwd")!))
        XCTAssertNil(PhoneSetupRules.request(["url": "http://127.0.0.1:5270/api/tasks"]))
        XCTAssertNil(PhoneSetupRules.request(["url": 42]))

        let r = try XCTUnwrap(PhoneSetupRules.request(["url": "https://api.example.com/v1/x", "method": "post", "headers": ["Authorization": "Bearer abc", "content-type": "application/json"], "body": "{\"a\":1}"]))
        XCTAssertEqual(r.httpMethod, "POST")
        XCTAssertEqual(r.value(forHTTPHeaderField: "Authorization"), "Bearer abc")
        XCTAssertEqual(r.httpBody, Data("{\"a\":1}".utf8))
        XCTAssertEqual(r.timeoutInterval, 30)
        XCTAssertFalse(r.httpShouldHandleCookies)
        XCTAssertEqual(try XCTUnwrap(PhoneSetupRules.request(["url": "https://api.example.com/", "body": NSNull()])).httpMethod, "GET")
    }

    func testModel() {
        let m = CreateModel([
            "step": "plan", "provider": "hetzner", "providerName": "Hetzner", "kind": "create",
            "providers": [["id": "hetzner", "name": "Hetzner", "note": "Germany", "kind": "create"], ["id": "hostinger", "name": "Hostinger", "kind": "setup"]],
            "regions": [["id": "fsn1", "label": "Falkenstein, DE"]], "region": "fsn1",
            "tiers": [["id": "rec", "label": "Recommended", "note": "4 GB", "available": true, "price": "€6.49", "size": "cx32"] as [String: Any], ["id": "team", "label": "Team", "available": false, "price": ""] as [String: Any]],
            "tier": "rec", "price": "€6.49", "busy": "", "error": "", "creating": false,
            "pending": ["providerName": "Hetzner", "sent": true, "server": ["id": 123, "name": ""] as [String: Any], "same": true, "blocked": "", "consoleUrl": "https://console.hetzner.cloud/"] as [String: Any],
            "vps": [["id": 7, "hostname": "srv1"] as [String: Any]],
        ])
        XCTAssertEqual(m.step, "plan")
        XCTAssertEqual(m.providers.map(\.id), ["hetzner", "hostinger"])
        XCTAssertEqual(m.providers[1].note, "")
        XCTAssertEqual(m.tiers.map(\.available), [true, false])
        XCTAssertEqual(m.price, "€6.49")
        XCTAssertEqual(m.pending?.serverName, "123", "a number id reads as text")
        XCTAssertEqual(m.vps.first?.id, "7")
        XCTAssertNil(CreateModel(["step": "provider"]).pending)
    }

    func testAgentText() {
        let w = WatchState([
            "phase": "failed", "title": "The setup stopped: Certificate", "body": "443/tcp is blocked",
            "steps": [["id": "install", "label": "Install", "status": "done", "text": ""], ["id": "cert", "label": "Certificate", "status": "failed", "text": "Timeout during connect"]],
            "server": ["ip": "192.0.2.10", "meshHost": "192-0-2-10.sslip.io", "providerName": "Hetzner"],
            "fix": ["name": "Hetzner", "text": "Open the firewall.", "ports": "443/tcp"],
            "log": (1 ... 30).map { "line \($0)" },
            "error": "",
        ])
        XCTAssertTrue(w.needsHelp)
        XCTAssertEqual(w.doneSteps, 1)
        let t = PhoneSetupRules.agentText(w)
        XCTAssertTrue(t.contains("failed"))
        XCTAssertTrue(t.contains("Failed step: Certificate: Timeout during connect"))
        XCTAssertTrue(t.contains("Firewall (443/tcp): Open the firewall."))
        XCTAssertTrue(t.contains("192.0.2.10"))
        XCTAssertTrue(t.contains("line 30"))
        XCTAssertFalse(t.contains("line 15\n"), "only the log's tail")
        XCTAssertFalse(WatchState(["phase": "running", "title": "Setting up your server", "body": "", "steps": []]).needsHelp)
    }

    func testTokenReply() throws {
        let token = String(repeating: "t", count: 48)
        let ok = try PhoneJoin.reply(status: 200, data: Data(#"{"token":"\#(token)","target":"taskdesk:5272"}"#.utf8))
        XCTAssertEqual(ok, PhoneJoin.Reply(token: token, target: "taskdesk:5272"))
        XCTAssertThrowsError(try PhoneJoin.reply(status: 403, data: Data(#"{"error":"Forbidden"}"#.utf8))) { e in
            XCTAssertEqual((e as? APIError)?.errorDescription, "Forbidden")
        }
        XCTAssertThrowsError(try PhoneJoin.reply(status: 200, data: Data(#"{"token":"short","target":"taskdesk:5272"}"#.utf8)))
        XCTAssertThrowsError(try PhoneJoin.reply(status: 200, data: Data(#"{"token":"\#(token)","target":"evil/host"}"#.utf8)))
    }
}
