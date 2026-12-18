// Dreamshift speech helper: Apple's built-in speech to text on this Mac (SpeechTranscriber + SpeechAnalyzer, macOS 26),
// as one of the transcription engines of dictation (server/speech/apple.ts runs it). Everything stays on the computer.
// Built by scripts/install.sh into ~/.taskdesk/bin/taskdesk-applespeech and by scripts/desktop-mac.mjs into the Mac
// app; needs the macOS 26 SDK (Xcode 26) to build, and on an older macOS it only answers "unavailable" (exit 3).
//
//   available                    {"value":"de-DE,en-US,…"}  the locales Apple's model supports here (BCP 47)
//   prepare <locale>             {"value":"<locale>"}       downloads Apple's model for the locale once; the resolved locale
//   transcribe <locale> <wav>    {"value":"<text>"}         the text of a WAV file
//   score <locale> <wav>         {"value":"<0…1>\t<text>"}  the text and Apple's mean confidence in it: with several
//                                                           languages the app runs each and keeps the most confident
//   stream <locale> [locale…]    {"live":"<text>"}          reads 16 kHz mono 16-bit PCM from stdin and prints live text
//                                                           lines as the person speaks (volatile + final results; with
//                                                           several locales, picks the one whose text best fits its language)
//
// Exit codes: 0 ok, 2 the locale is not supported, 3 unavailable (older macOS, or no on-device model on this Mac),
// anything else failed (the reason on stderr).
import AVFoundation
import Foundation
import NaturalLanguage
import Speech

#if !compiler(>=6.2)
#error("The speech helper needs the macOS 26 SDK (Xcode 26 or its command line tools).")
#endif

setvbuf(stdout, nil, _IOLBF, 0)

/// Prints {"value": …} and ends with exit code 0.
func emit(_ value: String) -> Never {
    let data = (try? JSONSerialization.data(withJSONObject: ["value": value])) ?? Data("{\"value\":\"\"}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
    exit(0)
}

/// Prints one live text line {"live": …} while streaming.
func emitLive(_ text: String) {
    let data = (try? JSONSerialization.data(withJSONObject: ["live": text])) ?? Data("{\"live\":\"\"}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

func joinText(_ a: String, _ b: String) -> String {
    if a.isEmpty { return b }
    if b.isEmpty { return a }
    return a.last!.isWhitespace || b.first!.isWhitespace ? a + b : a + " " + b
}

/// Writes the reason to stderr and ends with `code`.
func fail(_ code: Int32, _ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

enum HelperError: Error {
    case unsupported
    case unavailable
    case failed(String)
}

/// Picks the best live transcript when streaming several locales in parallel, using NLLanguageRecognizer.
final class LivePicker: @unchecked Sendable {
    private let lock = NSLock()
    private let languages: [NLLanguage]
    private var texts: [String]
    private var shown = 0
    private var lastEmitted = ""

    init(locales: [Locale]) {
        self.languages = locales.map {
            // The helper also runs on macOS 12 (the -12 build in ios.yml): Locale.language is macOS 13 and newer.
            let modern: String? = if #available(macOS 13, *) { $0.language.languageCode?.identifier } else { nil }
            let code = modern ?? $0.identifier.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? "en"
            return NLLanguage(rawValue: code.lowercased())
        }
        self.texts = Array(repeating: "", count: locales.count)
    }

    func update(index: Int, text: String) {
        let out: String? = lock.withLock {
            texts[index] = text
            let pick = choose()
            shown = pick
            let candidate = texts[pick]
            guard candidate != lastEmitted else { return nil }
            lastEmitted = candidate
            return candidate
        }
        if let out { emitLive(out) }
    }

    /// Call with lock held. Uses unconstrained NLLanguageRecognizer so gibberish from a wrong-language recognizer
    /// (which would otherwise be forced to sum to 1.0 across only the active languages) scores low against real speech.
    /// No hysteresis on the first 4 words so the true spoken language wins immediately even when another locale is first.
    private func choose() -> Int {
        if texts.count <= 1 { return 0 }
        let maxWords = texts.map { $0.split(whereSeparator: \.isWhitespace).count }.max() ?? 0
        if maxWords < 2 {
            if !texts[shown].isEmpty { return shown }
            return texts.firstIndex(where: { !$0.isEmpty }) ?? shown
        }
        var scores = Array(repeating: 0.0, count: texts.count)
        for i in 0..<texts.count {
            let t = texts[i]
            if t.isEmpty { continue }
            let r = NLLanguageRecognizer()
            r.processString(t)
            scores[i] = r.languageHypotheses(withMaximum: 5)[languages[i]] ?? 0
        }
        let bias = maxWords >= 5 ? 0.06 : 0.0
        var best = shown
        let cur = scores[shown]
        let curEmpty = texts[shown].isEmpty
        for i in 0..<texts.count where i != shown {
            if texts[i].isEmpty { continue }
            if curEmpty || scores[i] > cur + bias {
                if best == shown || scores[i] > scores[best] {
                    best = i
                }
            }
        }
        return best
    }
}

@available(macOS 26, *)
enum AppleSpeechEngine {
    static func makeTranscriber(for locale: Locale) -> SpeechTranscriber {
        let preset = SpeechTranscriber.Preset.timeIndexedTranscriptionWithAlternatives
        return SpeechTranscriber(
            locale: locale,
            transcriptionOptions: preset.transcriptionOptions,
            reportingOptions: preset.reportingOptions.subtracting([.alternativeTranscriptions]),
            attributeOptions: preset.attributeOptions.union([.transcriptionConfidence])
        )
    }

    static func available() async -> String {
        let ids = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
        return Array(Set(ids)).sorted().joined(separator: ",")
    }

    static func resolve(_ id: String) async throws -> Locale {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: id)) else { throw HelperError.unsupported }
        return locale
    }

    /// Downloads Apple's model for the locale when it is not installed yet; returns the resolved locale.
    static func prepare(_ id: String) async throws -> String {
        let locale = try await resolve(id)
        let transcriber = makeTranscriber(for: locale)
        switch await AssetInventory.status(forModules: [transcriber]) {
        case .installed:
            break
        case .supported, .downloading:
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                try await request.downloadAndInstall()
            }
        case .unsupported:
            throw HelperError.unsupported
        @unknown default:
            throw HelperError.failed("Unknown state of Apple's speech model.")
        }
        return locale.identifier(.bcp47)
    }

    static func transcribe(_ id: String, file: URL) async throws -> String {
        try await scored(id, file: file).text
    }

    /// The text and its mean confidence (0…1), weighted by the length of each part Apple rates.
    static func scored(_ id: String, file: URL) async throws -> (text: String, confidence: Double) {
        let locale = try await resolve(id)
        let audioFile = try AVAudioFile(forReading: file)
        let transcriber = makeTranscriber(for: locale)
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let collector = Task { () throws -> ([String], Double, Double) in
            var texts: [String] = []
            var weighted = 0.0
            var total = 0.0
            for try await result in transcriber.results where result.isFinal {
                let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty { texts.append(text) }
                for run in result.text.runs {
                    guard let c = run.transcriptionConfidence else { continue }
                    let n = Double(result.text[run.range].characters.count)
                    weighted += c * n
                    total += n
                }
            }
            return (texts, weighted, total)
        }
        if let last = try await analyzer.analyzeSequence(from: audioFile) {
            try await analyzer.finalizeAndFinish(through: last)
        } else {
            await analyzer.cancelAndFinishNow()
        }
        let (texts, weighted, total) = try await collector.value
        return (texts.joined(separator: " "), total > 0 ? weighted / total : 0)
    }

    /// Streams raw 16 kHz mono 16-bit PCM from stdin into one or more SpeechAnalyzers (up to 3 locales) and prints
    /// {"live":"…"} lines as words arrive. With several locales, NLLanguageRecognizer picks the best-fitting language.
    static func stream(_ ids: [String]) async throws -> Never {
        var locales: [Locale] = []
        var seenIds = Set<String>()
        for id in ids.prefix(3) {
            if let loc = try? await resolve(id) {
                let bcp = loc.identifier(.bcp47)
                if seenIds.insert(bcp).inserted { locales.append(loc) }
            }
        }
        guard !locales.isEmpty else { throw HelperError.unsupported }

        var transcribers: [SpeechTranscriber] = []
        var activeLocales: [Locale] = []
        for locale in locales {
            let t = SpeechTranscriber(
                locale: locale,
                transcriptionOptions: [],
                reportingOptions: [.volatileResults, .fastResults], // fastResults: words show as they are spoken, not in groups
                attributeOptions: []
            )
            switch await AssetInventory.status(forModules: [t]) {
            case .installed:
                break
            case .supported, .downloading:
                if let request = try await AssetInventory.assetInstallationRequest(supporting: [t]) {
                    try await request.downloadAndInstall()
                }
            case .unsupported:
                continue
            @unknown default:
                continue
            }
            transcribers.append(t)
            activeLocales.append(locale)
        }
        guard !transcribers.isEmpty else { throw HelperError.unsupported }
        guard let targetFormat = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcribers[0]]) else {
            throw HelperError.unavailable
        }

        let picker = LivePicker(locales: activeLocales)
        var continuations: [AsyncStream<AnalyzerInput>.Continuation] = []
        var analyzers: [SpeechAnalyzer] = []
        var readers: [Task<Void, Never>] = []

        for (idx, transcriber) in transcribers.enumerated() {
            let (audioStream, continuation) = AsyncStream.makeStream(of: AnalyzerInput.self)
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            try await analyzer.start(inputSequence: audioStream)
            continuations.append(continuation)
            analyzers.append(analyzer)

            let reader = Task {
                var finalized = ""
                var volatile = ""
                do {
                    for try await r in transcriber.results {
                        let s = String(r.text.characters)
                        if r.isFinal {
                            finalized = joinText(finalized, s)
                            volatile = ""
                        } else {
                            volatile = s
                        }
                        let text = joinText(finalized, volatile).trimmingCharacters(in: .whitespacesAndNewlines)
                        picker.update(index: idx, text: text)
                    }
                } catch {}
            }
            readers.append(reader)
        }

        let target = targetFormat
        let feeds = continuations
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            DispatchQueue.global(qos: .userInitiated).async {
                guard let inputFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true) else {
                    done.resume()
                    return
                }
                let converter = inputFormat == target ? nil : AVAudioConverter(from: inputFormat, to: target)
                let stdin = FileHandle.standardInput
                var leftover = Data()
                while true {
                    let data = stdin.availableData
                    if data.isEmpty { break }
                    leftover.append(data)
                    let usable = (leftover.count / 2) * 2
                    if usable == 0 { continue }
                    let slice = leftover.prefix(usable)
                    leftover = Data(leftover.dropFirst(usable))
                    let frames = AVAudioFrameCount(usable / 2)
                    guard let pcm = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: frames) else { continue }
                    pcm.frameLength = frames
                    if let dst = pcm.int16ChannelData {
                        slice.withUnsafeBytes { raw in
                            if let src = raw.baseAddress { memcpy(dst[0], src, usable) }
                        }
                    }
                    if let converter {
                        let ratio = target.sampleRate / inputFormat.sampleRate
                        let cap = AVAudioFrameCount(Double(frames) * ratio) + 32
                        if let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: cap) {
                            var fed = false
                            var err: NSError?
                            let st = converter.convert(to: out, error: &err) { _, status in
                                if fed { status.pointee = .noDataNow; return nil }
                                fed = true
                                status.pointee = .haveData
                                return pcm
                            }
                            if st != .error, err == nil, out.frameLength > 0 {
                                for (i, c) in feeds.enumerated() {
                                    let buf = i == 0 ? out : ((out.copy() as? AVAudioPCMBuffer) ?? out)
                                    c.yield(AnalyzerInput(buffer: buf))
                                }
                            }
                        }
                    } else {
                        for (i, c) in feeds.enumerated() {
                            let buf = i == 0 ? pcm : ((pcm.copy() as? AVAudioPCMBuffer) ?? pcm)
                            c.yield(AnalyzerInput(buffer: buf))
                        }
                    }
                }
                done.resume()
            }
        }
        for c in continuations { c.finish() }
        for a in analyzers { await a.cancelAndFinishNow() }
        for r in readers { r.cancel() }
        exit(0)
    }

    static func run(_ args: [String]) async -> Never {
        guard SpeechTranscriber.isAvailable else { fail(3, "Apple's on-device speech to text is not available on this Mac.") }
        do {
            switch (args.first ?? "", args.count) {
            case ("available", 1):
                emit(await available())
            case ("prepare", 2):
                emit(try await prepare(args[1]))
            case ("transcribe", 3):
                emit(try await transcribe(args[1], file: URL(fileURLWithPath: args[2])))
            case ("score", 3):
                let r = try await scored(args[1], file: URL(fileURLWithPath: args[2]))
                emit(String(format: "%.4f", r.confidence) + "\t" + r.text)
            case ("stream", let n) where n >= 2:
                try await stream(Array(args.dropFirst()))
            default:
                fail(1, "usage: taskdesk-applespeech available | prepare <locale> | transcribe <locale> <wav> | score <locale> <wav> | stream <locale> [locale…]")
            }
        } catch HelperError.unsupported {
            fail(2, "Apple's speech to text does not support this language.")
        } catch HelperError.unavailable {
            fail(3, "Apple's on-device speech to text is not available on this Mac.")
        } catch let HelperError.failed(message) {
            fail(1, message)
        } catch {
            fail(1, error.localizedDescription)
        }
    }
}

let arguments = Array(CommandLine.arguments.dropFirst())
if #available(macOS 26, *) {
    Task { () async -> Void in await AppleSpeechEngine.run(arguments) }
    dispatchMain()
}
fail(3, "Apple's on-device speech to text needs macOS 26.")
