import Foundation

/// When an OAuth token endpoint's failure is worth another try, and how long to wait first: the port of
/// kit/lib/tokenretry.cjs (the one rule of every place that renews a connector's sign-in), run against the same cases,
/// shared/oauth/tokenretry.cases.json (ConnMintTests). A provider's own outage (Google's `internal_failure`, any 5xx,
/// a 429, no answer) is tried again within a few seconds; a refused sign-in or a refusal that names what is wrong is not.
enum TokenRetry {
    enum Kind: String { case signin, temporary, refused }

    static let temporaryErrors: Set<String> = ["temporarily_unavailable", "server_error", "internal_failure"]
    static let finalErrors: Set<String> = ["invalid_request", "invalid_client", "invalid_grant", "unauthorized_client", "unsupported_grant_type", "invalid_scope", "access_denied"]
    /// The waits before the second and the third try (ms).
    static let waitsMs: [Double] = [500, 2000]
    static let retryAfterMaxMs: Double = 5000
    static let budgetMs: Double = 10_000

    /// One failed answer: its HTTP status, its OAuth `error`, `network` when none came.
    struct Failure {
        var status: Int?
        var error: String?
        var network = false
        var retryAfter: String?
        var why: String?
    }

    static func kind(_ f: Failure) -> Kind {
        let e = (f.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if e == "invalid_grant" { return .signin }
        if finalErrors.contains(e) { return .refused }
        if f.network || temporaryErrors.contains(e) { return .temporary }
        if let s = f.status, s == 408 || s == 429 || (500 ... 599).contains(s) { return .temporary }
        return .refused
    }

    /// Retry-After in ms (seconds only; a date or anything else: nil).
    static func retryAfterMs(_ v: String?) -> Double? {
        guard let t = v?.trimmingCharacters(in: .whitespaces), !t.isEmpty,
              t.range(of: #"^\d+(\.\d+)?$"#, options: .regularExpression) != nil, let n = Double(t)
        else { return nil }
        return (n * 1000).rounded()
    }

    /// How long to wait before the next try after `tries` temporary failures; nil: no more tries.
    static func wait(tries: Int, retryAfter: String? = nil, elapsedMs: Double = 0) -> Double? {
        guard tries >= 1, tries <= waitsMs.count else { return nil }
        var w = waitsMs[tries - 1]
        if let asked = retryAfterMs(retryAfter) {
            if asked > retryAfterMaxMs { return nil }
            w = max(w, asked)
        }
        return elapsedMs + w > budgetMs ? nil : w
    }

    /// The words for a failure of `kind` (`why`: the provider's error code or the status, never the request).
    static func text(_ kind: Kind, why: String) -> String {
        switch kind {
        case .signin: return tr("The provider no longer accepts this sign-in (invalid_grant): sign the connector in again (Settings › Connectors).")
        case .temporary: return tr("The provider had a temporary problem ({why}). Try again in a moment.", ["why": why])
        case .refused: return tr("The provider refused the refresh ({why}).", ["why": why])
        }
    }

    /// Runs `once` and tries again by the rule; a throw counts as no answer. The success, or the last failure.
    static func run<T>(
        sleep: (Double) async throws -> Void = { try await Task.sleep(nanoseconds: UInt64($0 * 1_000_000)) },
        now: () -> Double = { Date().timeIntervalSince1970 * 1000 },
        _ once: () async throws -> Result<T, FailureBox>
    ) async throws -> Result<T, FailureBox> {
        let start = now()
        var tries = 1
        while true {
            var res: Result<T, FailureBox>
            do {
                res = try await once()
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                res = .failure(FailureBox(Failure(network: true, why: String(error.localizedDescription.prefix(60)))))
            }
            guard case let .failure(box) = res else { return res }
            box.kind = kind(box.failure)
            guard box.kind == .temporary, let w = wait(tries: tries, retryAfter: box.failure.retryAfter, elapsedMs: now() - start) else {
                return res
            }
            try await sleep(w)
            tries += 1
        }
    }

    /// A failure as a Result's error (with the kind it was found to be).
    final class FailureBox: Error, @unchecked Sendable {
        let failure: Failure
        var kind: Kind = .refused
        init(_ f: Failure) { failure = f }
    }
}
