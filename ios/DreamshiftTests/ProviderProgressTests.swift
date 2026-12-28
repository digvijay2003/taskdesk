import XCTest
@testable import Dreamshift

final class ProviderProgressTests: XCTestCase {
    private let index = ProviderProgress.Index(providers: [
        .init(id: "claude", kind: "claude", accountIds: nil),
        .init(id: "codex", kind: "codex", accountIds: ["codex", "codex-2"]),
        .init(id: "openrouter", kind: "openrouter", accountIds: nil)
    ])

    func testFastAccountAppearsFirstAndTheFullPageWins() async throws {
        let index = self.index
        XCTAssertEqual(index.ids, ["codex", "codex-2", "openrouter"])
        let (ready, signal) = AsyncStream<Void>.makeStream()
        let (release, unblock) = AsyncStream<Void>.makeStream()
        let full = ProviderUsage(id: "codex", kind: "codex", name: "Final", ready: true, status: "ok")
        var previews: [[String]] = []
        let page = try await ProviderProgress.load(page: {
            for await _ in ready { break }
            return ProvidersPage(providers: [full], inUse: .init(agent: "codex", account: "codex"), hasInUse: true)
        }, index: { index }, status: { id in
            if id == "codex" { for await _ in release { break } }
            if id == "openrouter" { throw URLError(.timedOut) }
            return ProviderUsage(id: id, kind: "codex", name: id, ready: true, status: "ok")
        }) { rows in
            previews.append(rows.map(\.id))
            if rows.count == 1 { unblock.yield(()) }
            if rows.count == 2 { signal.yield(()) }
        }
        XCTAssertEqual(previews, [["codex-2"], ["codex", "codex-2"]])
        XCTAssertEqual(page.providers.map(\.name), ["Final"])
        XCTAssertEqual(page.inUse?.account, "codex")
    }

    func testNoIndexStillLoadsTheFullPage() async throws {
        let page = try await ProviderProgress.load(page: {
            ProvidersPage(providers: [])
        }, index: { throw URLError(.badServerResponse) }, status: { _ in
            XCTFail("No status without an index")
            throw URLError(.badURL)
        }, preview: { _ in XCTFail("No preview without an index") })
        XCTAssertTrue(page.providers.isEmpty)
    }
}
