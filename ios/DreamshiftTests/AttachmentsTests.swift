import XCTest
@testable import Dreamshift

/// The file list the composers append to a message (web/Attach.tsx, web/imagerefs.ts) read back on the phone.
final class AttachmentsTests: XCTestCase {
    func testSplitKeepsPathsAndImageNumbers() {
        let text = "See [image #1] and [image #2].\n\nAttached files (open them with the Read tool):\n- /u/x.png (image #1)\n- /u/b.pdf\n- /u/my file (1).png (image #2)"
        let m = Attachments.split(text)
        XCTAssertEqual(m.body, "See [image #1] and [image #2].")
        XCTAssertEqual(m.files, ["/u/x.png", "/u/b.pdf", "/u/my file (1).png"])
        XCTAssertEqual(m.refs, [1: "/u/x.png", 2: "/u/my file (1).png"])
        XCTAssertEqual(Attachments.split("plain").refs, [:])
    }

    func testRefMarkdownLinksOnlyAttachedImages() {
        XCTAssertEqual(Attachments.refMarkdown("a [image #1] b [image #3]", numbers: [1]), "a [image #1](taskdesk-image://1) b [image #3]")
        let a = Markdown.inline(Attachments.refMarkdown("**see** [image #2]", numbers: [2]))
        XCTAssertEqual(a.runs.compactMap(\.link).map(\.absoluteString), ["taskdesk-image://2"])
    }

    struct StrikeCases: Decodable { var cases: [StrikeCase] }
    struct StrikeCase: Decodable { var md: String; var text: String; var struck: [String] }

    /// The strikethrough rule (Markdown.twoTildes): every case of web/strike.cases.json, the same cases
    /// web/strike.test.ts and Android's MarkdownTest run.
    func testStrikeCases() throws {
        let url = try XCTUnwrap(Bundle(for: AttachmentsTests.self).url(forResource: "strike.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(StrikeCases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThan(cases.count, 0)
        for c in cases {
            let a = Markdown.inline(c.md)
            XCTAssertEqual(String(a.characters), c.text, c.md)
            XCTAssertEqual(a.runs.filter { $0.inlinePresentationIntent?.contains(.strikethrough) == true }.map { String(a[$0.range].characters) }, c.struck, c.md)
        }
    }

    /// The "markdown" cases of web/urlfind.cases.json (web/urlfind-md.test.ts and Android's MarkdownTest run them too): a bare address ends at punctuation
    /// outside ASCII; no link takes the Chinese comma or the words after it, and a labeled link stays as written.
    func testBareLinkEndsAtPunctuationOutsideAscii() throws {
        struct Cases: Decodable { var markdown: [Case] }
        struct Case: Decodable { var name: String; var md: String; var link: String }
        let url = try XCTUnwrap(Bundle(for: AttachmentsTests.self).url(forResource: "urlfind.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).markdown
        XCTAssertGreaterThanOrEqual(cases.count, 8)
        for c in cases {
            let a = Markdown.inline(c.md)
            XCTAssertEqual(String(a.characters), c.md, c.name)
            let linked = a.runs.filter { $0.link != nil }.map { String(a[$0.range].characters) }
            // Where Apple's parser links a bare address at all (it skips "www." and mail addresses), it is the address alone.
            XCTAssertTrue(linked.allSatisfy { $0 == c.link }, "\(c.name): \(linked)")
            // The rule itself, from where the address starts (Apple's parser links no mail address).
            if let r = c.md.range(of: "https://", options: .caseInsensitive) ?? c.md.range(of: "www.") {
                XCTAssertEqual(Markdown.bareLinkEnd(String(c.md[r.lowerBound...])), c.link, c.name)
            }
        }
        // A label that is itself an address keeps the link's own target.
        let named = Markdown.inline("[https://example.com docs](https://example.com/docs/setup)")
        XCTAssertEqual(named.runs.compactMap(\.link).map(\.absoluteString), ["https://example.com/docs/setup"])
        let labeled = Markdown.inline("[看这里](https://example.com/a)，然后")
        XCTAssertEqual(labeled.runs.compactMap(\.link).map(\.absoluteString), ["https://example.com/a"])
    }

    func testRefPiecesCutWordsAndChips() {
        let a = Markdown.inline(Attachments.refMarkdown("see [image #1] now\nok", numbers: [1]))
        let words = Attachments.refPieces(a).map { p -> String in
            switch p {
            case let .text(t): return String(t.characters)
            case .lineBreak: return "⏎"
            case let .chip(n): return "#\(n)"
            }
        }
        XCTAssertEqual(words, ["see ", "#1", " ", "now", "⏎", "ok"])
    }

    /// A fork hands the message over as the new chat's draft: its files open as tiles, and sent again it is the same message.
    @MainActor func testAForkedMessageOpensWithItsFilesAsTiles() {
        let message = "Build the page like [image #1]\n\nAttached files (open them with the Read tool):\n- /u/plan.png (image #1)\n- /u/notes.pdf"
        Drafts.set("forked", message)
        defer { Drafts.set("forked", "") }
        let chat = ChatModel(taskId: "forked", store: Store())
        XCTAssertEqual(chat.draftBox.text, "Build the page like [image #1]")
        XCTAssertEqual(chat.files.items.map(\.name), ["plan.png", "notes.pdf"])
        XCTAssertEqual(chat.files.compose(chat.draftBox.text), message)
    }

    /// A failed upload is tried again (and offers Try again) only when another try can help (web/uploadfile.ts retryable).
    func testUploadRetriesOnlyPassingFailures() {
        for code in [500, 502, 503, 408, 429] { XCTAssertTrue(AttachmentDraft.retryable(APIError.http(code, "")), "\(code)") }
        for code in [400, 403, 404, 413] { XCTAssertFalse(AttachmentDraft.retryable(APIError.http(code, "")), "\(code)") }
        XCTAssertTrue(AttachmentDraft.retryable(APIError.offline("no answer")))
        XCTAssertTrue(AttachmentDraft.retryable(URLError(.networkConnectionLost)))
        XCTAssertFalse(AttachmentDraft.retryable(APIError.viewOnly))
        XCTAssertFalse(AttachmentDraft.retryable(APIError.notPaired))
    }
}
