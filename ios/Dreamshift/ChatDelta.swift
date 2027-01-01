import Foundation

/// What changed in the open chat since its version (`?since=<version>`, server store.ts eventsSince): the poll asks only
/// for that instead of the whole page at every change (a Bot's page was ~0.2 MB gzipped, ~1.2 MB to decode, each time
/// the agent wrote a line). The same rules as the web's `applyDelta` and `foldChanged` (web/chatload.ts): changed
/// events in their place, new ones at the end, hidden ones out (a fold row with its first step). Pure; ChatDeltaTests
/// runs every case of web/chatdelta.cases.json, as the web and the Android app's ChatDeltaTest do (change them together).
enum ChatDelta {
    /// A polled page can grow by deltas only so far: once they added more rows than this, the chat loads its page again
    /// (a Bot that works for hours would otherwise keep every row it wrote, and each change works them all out).
    static let maxGrowth = 300 // ChatModel.page

    /// `list` with the delta applied; nil when it changes a step inside a turn the server folded (its events do not
    /// say which are new): the chat loads its page again. `start`: where a chat loaded only in part starts (a change of
    /// an older event it does not have stays out).
    static func apply(_ list: [ChatEvent], events: [ChatEvent], removed: [String], start: Double?) -> [ChatEvent]? {
        if foldChanged(list, events: events) { return nil }
        if events.isEmpty && removed.isEmpty { return list }
        let gone = Set(removed)
        var byId = Dictionary(events.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        var out: [ChatEvent] = []
        out.reserveCapacity(list.count + events.count)
        for e in list {
            if gone.contains(e.id) || (e.kind == "fold" && gone.contains(e.from ?? "")) { continue }
            out.append(byId.removeValue(forKey: e.id) ?? e)
        }
        for e in events where byId[e.id] != nil {
            if let start, e.at < start { continue }
            out.append(e)
        }
        return out
    }

    /// Whether the delta changes a step inside a turn the server folded: an event the chat does not have whose time
    /// lies within a fold row's `start`…`end`. A new event comes after every fold.
    static func foldChanged(_ list: [ChatEvent], events: [ChatEvent]) -> Bool {
        let folds = list.compactMap { e -> (Double, Double)? in
            guard e.kind == "fold", let start = e.start, let end = e.end else { return nil }
            return (start, end)
        }
        guard let end = folds.map(\.1).max() else { return false }
        let ids = Set(list.map(\.id))
        return events.contains { e in e.at <= end && !ids.contains(e.id) && folds.contains { $0.0 <= e.at && e.at <= $0.1 } }
    }

    /// Where a chat loaded only in part starts: the time of `from` (the first row of its own run), nil when unknown.
    static func start(_ list: [ChatEvent], from: String?) -> Double? {
        guard let from else { return nil }
        return list.first(where: { $0.id == from })?.at
    }
}

/// One answer to the open chat's poll (API.chatPoll): `events` a page (nil for a 304 or a delta), `delta` what changed
/// since the version sent, `reset` start again without it.
struct ChatPoll {
    struct Delta { var events: [ChatEvent]; var removed: [String] }
    var events: [ChatEvent]? = nil
    var etag: String?
    var older = 0
    var from: String? = nil
    var version: String? = nil
    var delta: Delta? = nil
    var reset = false
}
