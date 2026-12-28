import Foundation

/// The join with a computer's join code (docs/phone-setup.md "The join with a computer's code"): the phone joins the
/// server's Dreamshift network with the code (its target is the web UI, `<name>:80`, where the network names the person)
/// and asks for its own phone-listener token there (`POST /api/mobile/token`, `phoneTokenReply` in server/mobile.ts).
/// Store.join then pairs with `{token, target}`, the phone listener on the network.
enum PhoneJoin {
    struct Reply: Equatable {
        var token: String
        var target: String
    }

    /// How long the token request may wait for the new node to reach its server (a first join takes seconds).
    static let budget: TimeInterval = 60

    /// `POST /api/mobile/token` through the node's proxy (its per-start secret), as the web UI asks for its own calls
    /// (`x-taskdesk: 1`). A 502 of the proxy (no path to the server yet) or no answer is tried again within `budget`;
    /// any other answer is final.
    static func token(_ server: MeshServer) async throws -> Reply {
        let started = Date()
        var last = ""
        while true {
            let left = budget - Date().timeIntervalSince(started)
            if left <= 0 { throw APIError.mesh(last.isEmpty ? tr("the server did not answer") : last) }
            // The joining server is not the current one yet: its node takes over from the current server's.
            let e = try await MeshNet.ensure(server, within: max(left, 1), takeOver: true)
            guard let base = e.baseURL, let url = URL(string: "/api/mobile/token", relativeTo: base) else { throw APIError.mesh(tr("unexpected answer from the network")) }
            var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: min(20, max(left, 5)))
            r.httpMethod = "POST"
            r.setValue(e.secret, forHTTPHeaderField: MeshNet.header)
            r.setValue("1", forHTTPHeaderField: "x-taskdesk")
            r.setValue("application/json", forHTTPHeaderField: "content-type")
            r.httpBody = Data("{}".utf8)
            do {
                let (data, resp) = try await session.data(for: r)
                guard let http = resp as? HTTPURLResponse else { throw URLError(.badServerResponse) }
                if http.statusCode == 502 {
                    last = http.value(forHTTPHeaderField: "X-Taskdesk-Net-Error") ?? "502"
                } else {
                    MeshNet.answered()
                    return try reply(status: http.statusCode, data: data)
                }
            } catch let e as APIError {
                throw e
            } catch {
                if Task.isCancelled { throw CancellationError() }
                last = error.localizedDescription
            }
            try await Task.sleep(nanoseconds: 1_500_000_000)
        }
    }

    /// The server's answer: `{token, target}` on 200, else its `{error}` (pure; tested).
    static func reply(status: Int, data: Data) throws -> Reply {
        let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        guard (200 ..< 300).contains(status) else {
            let msg = o?["error"] as? String ?? ""
            throw APIError.http(status, msg.isEmpty ? tr("Error {code}", ["code": status]) : msg)
        }
        guard let token = o?["token"] as? String, token.count >= 32,
              let target = o?["target"] as? String, MeshServer.validTarget(target) else {
            throw APIError.mesh(tr("unexpected answer from the network"))
        }
        return Reply(token: token, target: target)
    }

    /// Its own session: no cache, no cookies (the web UI's answer must not be kept).
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.httpShouldSetCookies = false
        return URLSession(configuration: c)
    }()
}
