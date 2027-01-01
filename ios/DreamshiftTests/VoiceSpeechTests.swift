import XCTest
@testable import Dreamshift

/// Settings › Voice (VoiceSpeech.swift): the clean-up model's name.
final class VoiceSpeechTests: XCTestCase {
    /// The server's label when it sends one; an older server sends no labels: a Claude model by its id, capitalised,
    /// any other id as it is.
    func testCleanupModelNameWithoutTheServersLabels() {
        XCTAssertEqual(VoiceAdvancedSection.modelName("haiku"), "Haiku")
        XCTAssertEqual(VoiceAdvancedSection.modelName("sonnet", nil), "Sonnet")
        XCTAssertEqual(VoiceAdvancedSection.modelName("gpt-5-mini"), "gpt-5-mini")
        XCTAssertEqual(VoiceAdvancedSection.modelName("haiku", ["haiku": ""]), "Haiku", "an empty label: as without one")
        XCTAssertEqual(VoiceAdvancedSection.modelName("gemini-flash", ["gemini-flash": "Gemini Flash"]), "Gemini Flash")
    }
}
