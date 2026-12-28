import XCTest
@testable import Dreamshift

/// The Automation row's one-line summary (AutomationRow.summary in NoteRow.swift) against
/// shared/items/originsummary.cases.json, the same cases as shared/items/originsummary.test.ts and Android's
/// AutomationSummaryTest.
final class AutomationSummaryTests: XCTestCase {
    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: AutomationSummaryTests.self).url(forResource: "originsummary.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try XCTUnwrap(root["cases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 7)
        for c in cases {
            let text = c["text"] as? String ?? ""
            XCTAssertEqual(AutomationRow.summary(text), c["summary"] as? String, text)
        }
        let errorCases = try XCTUnwrap(root["errorCases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(errorCases.count, 5)
        for c in errorCases {
            let text = c["text"] as? String ?? ""
            XCTAssertEqual(Notes.errorSummary(text), c["summary"] as? String, text)
        }
        let jobNameCases = try XCTUnwrap(root["jobNameCases"] as? [[String: Any]])
        for c in jobNameCases {
            let prompt = c["prompt"] as? String ?? ""
            XCTAssertEqual(JobNames.fromPrompt(prompt), c["name"] as? String, prompt)
        }
        let jobTitleCases = try XCTUnwrap(root["jobTitleCases"] as? [[String: Any]])
        for c in jobTitleCases {
            let title = c["title"] as? String ?? ""
            XCTAssertEqual(JobNames.tidy(title), c["tidy"] as? String, title)
        }
    }
}
