import XCTest
@testable import Dreamshift

/// The server and My devices on Settings › Environments, each machine once: every case of web/devicegroups.cases.json, the same
/// cases web/devicegroups.test.ts and the Android app's DeviceGroupsTest run.
final class DeviceGroupsTests: XCTestCase {
    struct Cases: Decodable {
        var cases: [Case]
        struct Case: Decodable {
            var name: String
            var places: [P]
            var devices: [D]
            var server: [String]
            var rows: [R]
        }
        struct P: Decodable { var id: String; var name: String; var mac: Bool?; var ssh: String?; var ok: Bool }
        struct D: Decodable { var id: String; var name: String; var online: Bool; var place: String? }
        struct R: Decodable { var key: String; var name: String; var device: String?; var place: String?; var online: Bool }
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: DeviceGroupsTests.self).url(forResource: "devicegroups.cases", withExtension: "json"))
        let list = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(list.count, 6)
        for c in list {
            let places = c.places.map { PlaceItem(id: $0.id, name: $0.name, default: false, status: .init(ok: $0.ok), tasks: nil, ssh: $0.ssh, mac: $0.mac) }
            let devices = c.devices.map { MeshDevice(id: $0.id, name: $0.name, ip: nil, online: $0.online, lastSeen: nil, place: $0.place) }
            let got = DeviceGroups.group(places: places, devices: devices)
            XCTAssertEqual(got.server.map(\.id), c.server, c.name)
            XCTAssertEqual(got.rows.map(\.key), c.rows.map(\.key), c.name)
            XCTAssertEqual(got.rows.map(\.name), c.rows.map(\.name), c.name)
            XCTAssertEqual(got.rows.map { $0.device?.id }, c.rows.map(\.device), c.name)
            XCTAssertEqual(got.rows.map { $0.place?.id }, c.rows.map(\.place), c.name)
            XCTAssertEqual(got.rows.map(\.online), c.rows.map(\.online), c.name)
        }
    }
}
