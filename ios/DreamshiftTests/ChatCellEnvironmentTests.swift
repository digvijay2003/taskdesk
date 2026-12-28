import SwiftUI
import UIKit
import XCTest
@testable import Dreamshift

/// Verifies every major cell kind renders inside a bare `UIHostingConfiguration` wrapped in `ChatCellRoot`
/// (re-injecting Store, openURL, locale, openChatMedia and tint) without missing-environment crashes (pitfall 1).
@MainActor
final class ChatCellEnvironmentTests: XCTestCase {
    func testCellKindsMeasureInsideBareUIHostingConfiguration() {
        let store = Store()
        let actions = ChatRowActions()
        let env = ChatCellEnvironment(
            store: store,
            openURL: OpenURLAction { _ in .handled },
            locale: Locale(identifier: "en_US"),
            openChatMedia: { _, _ in }
        )

        var msgWithMedia = ChatEvent(id: "m1", at: 1, kind: "assistant", text: "Here is an update.")
        msgWithMedia.media = ["/media/sample.png"]
        let samples: [ChatRow] = [
            .event(ChatEvent(id: "u1", at: 1, kind: "user", text: "Hello there", by: "person")),
            .event(msgWithMedia),
            .event(ChatEvent(id: "k1", at: 2, kind: "ask", question: "Continue?")),
            .event(ChatEvent(id: "d1", at: 3, kind: "done", summary: "All done.")),
            .event(ChatEvent(id: "n1", at: 4, kind: "error", text: "Timed out")),
            .event(ChatEvent(id: "c1", at: 5, kind: "compact", before: 12000, after: 4000, trigger: "auto")),
            .tools([ChatEvent(id: "t1", at: 6, kind: "tool", name: "Read", label: "Read file")]),
            .turn(id: "turn-1", rows: [], ms: 2500, stopped: false),
        ]

        let cell = ChatHostedCell(frame: CGRect(x: 0, y: 0, width: 358, height: 100))
        for row in samples {
            cell.contentConfiguration = UIHostingConfiguration {
                ChatCellRoot(env: env) {
                    ChatRowCell(row: row, inputs: ChatRowInputs(), actions: actions)
                }
            }
            .margins(.all, 0)
            .minSize(width: 0, height: 0)
            .background(.clear)

            cell.layoutIfNeeded()
            let attrs = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: 0, section: 0))
            attrs.frame = CGRect(x: 0, y: 0, width: 358, height: 48)
            let fitted = cell.preferredLayoutAttributesFitting(attrs)
            XCTAssertEqual(fitted.size.width, 358, accuracy: 0.5)
            XCTAssertGreaterThan(fitted.size.height, 0, "row \(row.id) should measure non-zero height")
        }

        // A wrapped 3-line assistant reply must measure taller than a single line at 358 pt width.
        let longRow = ChatRow.event(ChatEvent(
            id: "wrap1",
            at: 10,
            kind: "assistant",
            text: "Yes. The staging certificate is valid until 14 February 2027, and auto-renewal is on, so nothing to do."
        ))
        cell.contentConfiguration = UIHostingConfiguration {
            ChatCellRoot(env: env) {
                ChatRowCell(row: longRow, inputs: ChatRowInputs(), actions: actions)
            }
        }
        .margins(.all, 0)
        .minSize(width: 0, height: 0)
        .background(.clear)
        cell.layoutIfNeeded()
        let wrapAttrs = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: 0, section: 0))
        wrapAttrs.frame = CGRect(x: 0, y: 0, width: 358, height: 44)
        let wrapFitted = cell.preferredLayoutAttributesFitting(wrapAttrs)
        XCTAssertGreaterThan(wrapFitted.size.height, 55, "multi-line reply must wrap at 358 pt width before self-sizing")
    }
}
