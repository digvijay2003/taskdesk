import XCTest
@testable import Dreamshift

/// "Connect from my phone": the desktop app's QR code `taskdesk://add-computer?c=<claim>&k=<key>&name=<computer>`
/// (electron/phonejoin.cjs `qrLink`), read by Pairing.addComputer. Android's Pairing.kt reads the same links.
final class AddComputerTests: XCTestCase {
    /// A claim token: `tdc1_` + 22 + `_` + 43 characters of base64url.
    private let claim = "tdc1_" + "Ab-_Cd" + String(repeating: "x", count: 16) + "_" + "Zz09-_" + String(repeating: "Q", count: 37)
    /// The computer's X25519 public key: 43 characters of base64url (32 bytes, no padding).
    private let key = "Kq-_9z" + String(repeating: "m", count: 37)

    /// `c` and `k` of a valid code, then `rest`.
    private func link(_ rest: String = "", scheme: String = "taskdesk") -> String {
        "\(scheme)://add-computer?c=\(claim)&k=\(key)\(rest)"
    }

    private func parse(_ s: String) -> (claim: String, key: String, name: String)? {
        URL(string: s).flatMap { Pairing.addComputer(url: $0) }
    }

    func testClaimShape() {
        XCTAssertEqual(claim.count, 71)
        XCTAssertTrue(Pairing.isClaim(claim))
        XCTAssertFalse(Pairing.isClaim(""))
        XCTAssertFalse(Pairing.isClaim("tdc2_" + String(claim.dropFirst(5))))
        XCTAssertFalse(Pairing.isClaim(String(claim.dropLast())))
        XCTAssertFalse(Pairing.isClaim(claim + "x"))
        XCTAssertFalse(Pairing.isClaim(claim + "\n"))
        XCTAssertFalse(Pairing.isClaim(String(claim.dropLast()) + "."))
        XCTAssertFalse(Pairing.isClaim(String(claim.dropLast()) + "=")) // base64url without padding only
    }

    func testKeyShape() {
        XCTAssertEqual(key.count, 43)
        XCTAssertTrue(Pairing.isComputerKey(key))
        XCTAssertFalse(Pairing.isComputerKey(""))
        XCTAssertFalse(Pairing.isComputerKey(String(key.dropLast())))
        XCTAssertFalse(Pairing.isComputerKey(key + "x"))
        XCTAssertFalse(Pairing.isComputerKey(key + "\n"))
        XCTAssertFalse(Pairing.isComputerKey(String(key.dropLast()) + "="))
        XCTAssertFalse(Pairing.isComputerKey(String(key.dropLast()) + "."))
        XCTAssertFalse(Pairing.isComputerKey(String(key.dropLast()) + "é")) // 43 characters, 44 bytes
    }

    func testReadsClaimKeyAndName() {
        let r = parse(link("&name=Alice%E2%80%99s%20laptop"))
        XCTAssertEqual(r?.claim, claim)
        XCTAssertEqual(r?.key, key)
        XCTAssertEqual(r?.name, "Alice’s laptop")
        // The order of the parameters does not matter.
        XCTAssertEqual(parse("taskdesk://add-computer?name=Laptop&k=\(key)&c=\(claim)")?.key, key)
    }

    /// URLSearchParams writes a space as "+" and a plus as "%2B".
    func testPlusIsASpace() {
        XCTAssertEqual(parse(link("&name=Work+PC+%2B+dock"))?.name, "Work PC + dock")
    }

    func testNameIsOptional() {
        XCTAssertEqual(parse(link())?.name, "")
        XCTAssertEqual(parse(link("&name="))?.name, "")
    }

    func testNameWithoutControlCharactersAndAtMost60() {
        XCTAssertEqual(parse(link("&name=%20%20Lap%0Atop%07%E2%80%AE%20%20"))?.name, "Laptop")
        let long = String(repeating: "a", count: 80)
        XCTAssertEqual(parse(link("&name=\(long)"))?.name, String(repeating: "a", count: 60))
        XCTAssertEqual(parse(link("&name=%09%0D%0A"))?.name, "")
    }

    func testBothSchemes() {
        XCTAssertEqual(parse(link("&name=Laptop", scheme: "dreamshift"))?.name, "Laptop")
        XCTAssertEqual(parse(link(scheme: "DreamShift"))?.claim, claim)
        XCTAssertEqual(parse("TASKDESK://ADD-COMPUTER?c=\(claim)&k=\(key)")?.claim, claim)
    }

    func testNotAComputerCode() {
        XCTAssertNil(parse("taskdesk://add-computer"))
        XCTAssertNil(parse("taskdesk://add-computer?name=Laptop"))
        XCTAssertNil(parse("taskdesk://add-computer?c=tdc1_short&k=\(key)&name=Laptop"))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)%0A&k=\(key)"))
        XCTAssertNil(parse("taskdesk://add-computer?claim=\(claim)&k=\(key)"))
        XCTAssertNil(parse("taskdesk://join?c=\(claim)&k=\(key)"))
        XCTAssertNil(parse("taskdesk://pair?c=\(claim)&k=\(key)"))
        XCTAssertNil(parse("https://add-computer?c=\(claim)&k=\(key)"))
        XCTAssertNil(parse("https://example.com/add-computer?c=\(claim)&k=\(key)"))
        XCTAssertNil(parse("otherapp://add-computer?c=\(claim)&k=\(key)"))
    }

    /// The key is required: without a valid `k` the claim alone is not a computer code.
    func testKeyRequired() {
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)"))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&name=Laptop"))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&k="))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&k=\(key.dropLast())"))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&k=\(key.dropLast())%3D"))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&k=\(key.dropLast())."))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&k=\(key)%0A"))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&k=\(key)x"))
        XCTAssertNil(parse("taskdesk://add-computer?c=\(claim)&key=\(key)"))
    }

    /// The scanner's text (with white space around it) gives the same code as the link.
    func testCodeFromText() throws {
        let a = try XCTUnwrap(AddComputerCode(text: "  \(link("&name=Laptop"))\n"))
        let b = try XCTUnwrap(AddComputerCode(url: XCTUnwrap(URL(string: link("&name=Laptop")))))
        XCTAssertEqual(a, b)
        XCTAssertEqual(a.claim, claim)
        XCTAssertEqual(a.key, key)
        XCTAssertEqual(a.name, "Laptop")
        XCTAssertNil(AddComputerCode(text: "hello"))
        XCTAssertNil(AddComputerCode(text: "taskdesk://add-computer?c=\(claim)"))
        XCTAssertNil(AddComputerCode(text: "taskdesk://join?control=https://mesh.example.com&target=taskdesk:80&key=k"))
    }
}
