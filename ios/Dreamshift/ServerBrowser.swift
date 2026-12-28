import Foundation

/// The server browser's status (GET /api/browser): is there one for me.
struct ServerBrowserStatus: Codable, Equatable {
    var enabled: Bool
    var profiles: [Profile]
    struct Profile: Codable, Equatable { var name: String; var state: String? }
}

extension API {
    /// nil when this Dreamshift has no server browser (a Mac: the route answers 404 outside server mode).
    func serverBrowser() async throws -> ServerBrowserStatus? {
        do {
            return try JSONDecoder().decode(ServerBrowserStatus.self, from: await send("/api/browser", timeout: 15))
        } catch APIError.http(404, _) { return nil }
    }
}
