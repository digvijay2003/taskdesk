import Foundation

/// Settings › Environments: the server (one per Dreamshift network) and My devices, each machine once. The same rule as the web's
/// `devicegroups.ts` and Android's `DeviceGroups.kt`; cases: web/devicegroups.cases.json (DeviceGroupsTests).
/// A device that the server found to be the person's computer running tasks carries `place` (server/macplace.ts
/// `placeOfDevice`) and is one row under that place's name.
enum DeviceGroups {
    struct Row: Identifiable, Equatable {
        let key: String
        let name: String
        let device: MeshDevice?
        let place: PlaceItem?
        let online: Bool
        var id: String { key }
    }

    static func group(places: [PlaceItem], devices: [MeshDevice]) -> (server: [PlaceItem], rows: [Row]) {
        let machines = places.filter { !$0.isAuto }
        let server = machines.filter { $0.mac != true && $0.ssh == nil }
        let own = machines.filter { $0.mac == true || $0.ssh != nil }
        var used = Set<String>()
        var rows = devices.map { d -> Row in
            let p = d.place.flatMap { id in own.first { $0.id == id } }
            if let p { used.insert(p.id) }
            return Row(key: "device:\(d.id)", name: p?.name ?? d.name, device: d, place: p, online: d.online)
        }
        for p in own where !used.contains(p.id) {
            rows.append(Row(key: "place:\(p.id)", name: p.name, device: nil, place: p, online: p.status?.ok ?? true))
        }
        return (server, rows)
    }
}
