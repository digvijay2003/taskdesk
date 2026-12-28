import Foundation

/// A pending security switch opens Your computer once per foreground visit. Closing the page leaves
/// the request available in Settings. A different computer or a new request can ask immediately.
struct RelinkPrompt {
    var computer: String? {
        didSet {
            if computer != oldValue {
                shownAt = nil
                shownThisVisit = false
            }
        }
    }
    private var shownAt: Date?
    private var shownThisVisit = false

    mutating func beginVisit(now: Date = Date()) {
        // Coming back briefly must not let the next poll interrupt the person when the ten minutes run out.
        shownThisVisit = shownAt.map { now.timeIntervalSince($0) < 600 } ?? false
    }

    mutating func displayed(_ id: String, now: Date = Date()) {
        computer = id
        shownAt = now
        shownThisVisit = true
    }

    mutating func shouldOpen(available: Bool, now: Date = Date()) -> Bool {
        guard available, let computer, !shownThisVisit else { return false }
        displayed(computer, now: now)
        return true
    }
}
