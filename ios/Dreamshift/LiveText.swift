import Foundation

/// Dictation settings on the iPhone. The final text is always made by Dreamshift (POST /api/dictate); the iPhone only shows
/// live text while you speak, with its own speech recognizer.
@MainActor
final class LiveText: ObservableObject {
    static let shared = LiveText()

    /// Language of the live text: "auto" (German and English side by side, the better fit shows) or one of the app's languages.
    @Published var language: String = UserDefaults.standard.string(forKey: "liveLocale") ?? "auto" {
        didSet { UserDefaults.standard.set(language, forKey: "liveLocale") }
    }
    static var languages: [(id: String, name: String)] { [("auto", tr("German + English")), ("de-DE", tr("German")), ("en-US", tr("English")), ("es-ES", tr("Spanish")), ("fr-FR", tr("French"))] }
    /// nil: German and English at once.
    var locale: Locale? { language == "auto" ? nil : Locale(identifier: language) }

    /// The person's speech languages from Settings › Voice (the same list the web and the desktop app use). Kept on
    /// this phone, read again before each transcription on the device.
    @Published var speechLanguages: [String] = UserDefaults.standard.stringArray(forKey: "speechLanguages") ?? [] {
        didSet { UserDefaults.standard.set(speechLanguages, forKey: "speechLanguages") }
    }

    /// Reads the list again (at most 4 s; the last list stays when Dreamshift cannot be reached).
    func refreshLanguages(_ api: API?) async {
        guard let api, let list = await api.dictateLanguages() else { return }
        if list != speechLanguages { speechLanguages = list }
    }

    /// Earlier builds downloaded Whisper (about 630 MB) to transcribe on the iPhone. Frees that space once.
    static func removeOldModel() {
        let d = UserDefaults.standard
        guard !d.bool(forKey: "localWhisperRemoved") else { return }
        DispatchQueue.global(qos: .utility).async {
            let fm = FileManager.default
            for (key, value) in d.dictionaryRepresentation() where key.hasPrefix("localWhisperFolder-") {
                if let path = value as? String { try? fm.removeItem(atPath: path) }
            }
            if let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first {
                try? fm.removeItem(at: docs.appendingPathComponent("huggingface"))
            }
            for key in d.dictionaryRepresentation().keys where key.hasPrefix("localWhisper") { d.removeObject(forKey: key) }
            d.set(true, forKey: "localWhisperRemoved")
        }
    }
}
