import Foundation

/// The full page owns account grouping, priority and "In use". Show individual checks
/// read-only until it arrives. Older servers can answer just the full page.
struct ProviderProgress {
    struct Index: Decodable {
        struct Entry: Decodable {
            let id: String
            let kind: String
            let accountIds: [String]?
        }
        let providers: [Entry]

        var ids: [String] {
            var seen = Set<String>()
            return providers.filter { $0.kind != "claude" }.flatMap { entry in
                [entry.id] + (entry.accountIds ?? [])
            }.filter { seen.insert($0).inserted }
        }
    }

    private enum Event {
        case page(Result<ProvidersPage, Error>)
        case index([String])
        case row(ProviderUsage?)
    }

    /// The server shares in-flight status probes. Limit extra phone requests so
    /// previews leave connections for the full page, Claude accounts and models.
    static func load(
        page: @escaping () async throws -> ProvidersPage,
        index: @escaping () async throws -> Index,
        status: @escaping (String) async throws -> ProviderUsage,
        preview: ([ProviderUsage]) async -> Void
    ) async throws -> ProvidersPage {
        try await withThrowingTaskGroup(of: Event.self) { group in
            group.addTask {
                do { return .page(.success(try await page())) }
                catch { return .page(.failure(error)) }
            }
            group.addTask { .index((try? await index().ids) ?? []) }
            var ids: [String] = []
            var next = 0
            var active = 0
            var rows: [String: ProviderUsage] = [:]
            while let event = try await group.next() {
                try Task.checkCancellation()
                switch event {
                case .page(let result):
                    group.cancelAll()
                    return try result.get()
                case .index(let list):
                    ids = list
                case .row(let row):
                    active -= 1
                    if let row {
                        rows[row.id] = row
                        await preview(ids.compactMap { rows[$0] })
                    }
                }
                while active < 3 && next < ids.count {
                    let id = ids[next]
                    next += 1
                    active += 1
                    group.addTask { .row(try? await status(id)) }
                }
            }
            throw CancellationError()
        }
    }
}
