import UIKit

/// clipboard_set (server/clipboard.ts): an agent's text into this phone's clipboard. While the app is open it takes the
/// newest clip at each list poll (Store.refresh, every few seconds); a notification's Copy (category td-clipboard, or a
/// tap on it) opens the app on its clip. The server keeps a clip 15 minutes and only in memory; the push names its id,
/// never its text.
enum AgentClipboard {
    static let copyAction = "td.copy"
    struct Clip: Decodable { let id: String; let text: String; let note: String? }
    private struct One: Decodable { let clip: Clip? }
    @MainActor private static var done = Set<String>()

    /// The newest clip no device copied yet, only while the app is in front (never from a background refresh).
    @MainActor static func takePending(_ api: API) async {
        guard UIApplication.shared.applicationState == .active else { return }
        guard let data = try? await api.send("/api/clipboard", timeout: 10),
              let clip = (try? JSONDecoder().decode(One.self, from: data))?.clip else { return }
        await put(clip, api)
    }

    /// The clip a notification named (its Copy action or a tap on it).
    @MainActor static func take(id: String, _ api: API) async {
        let path = "/api/clipboard/" + (id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)
        guard let data = try? await api.send(path, timeout: 15),
              let clip = (try? JSONDecoder().decode(One.self, from: data))?.clip else { return }
        await put(clip, api, again: true)
    }

    @MainActor private static func put(_ clip: Clip, _ api: API, again: Bool = false) async {
        if done.contains(clip.id) && !again { return }
        done.insert(clip.id)
        UIPasteboard.general.string = clip.text
        _ = try? await api.send("/api/clipboard/\(clip.id)/copied", method: "POST", body: ["on": "iphone"], timeout: 10)
    }
}
