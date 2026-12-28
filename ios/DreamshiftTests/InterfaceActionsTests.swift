import XCTest
@testable import Dreamshift

/// One interface for every app: InterfaceActions.swift against web/interface.actions.json, the same file
/// web/interfaceactions.test.ts checks in the code of all three apps and Android's InterfaceActionsTest checks there.
/// The iPhone's list must hold exactly the actions whose `on` names "ios" (`.claude/rules/interface-parity.md`).
final class InterfaceActionsTests: XCTestCase {
    struct Spec: Decodable {
        struct Action: Decodable { var id: String; var on: [String] }
        var actions: [Action]
    }

    func testTheIPhoneHasExactlyTheActionsTheFileNames() throws {
        let url = try XCTUnwrap(Bundle(for: InterfaceActionsTests.self).url(forResource: "interface.actions", withExtension: "json"))
        let spec = try JSONDecoder().decode(Spec.self, from: Data(contentsOf: url))
        let want = Set(spec.actions.filter { $0.on.contains("ios") }.map(\.id))
        let all = Set(spec.actions.map(\.id))
        XCTAssertEqual(InterfaceActions.ids.subtracting(all).sorted(), [], "ids in InterfaceActions.swift that the file does not know")
        XCTAssertEqual(want.subtracting(InterfaceActions.ids).sorted(), [], "on ios in the file, missing in InterfaceActions.swift")
        XCTAssertEqual(InterfaceActions.ids.subtracting(want).sorted(), [], "in InterfaceActions.swift, but the file's on has no ios")
    }
}
