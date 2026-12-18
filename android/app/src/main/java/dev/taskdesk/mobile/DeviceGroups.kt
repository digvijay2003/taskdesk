package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.MeshDevice
import dev.taskdesk.mobile.api.Place

/**
 * Settings › Environments: the server (one per Dreamshift network) and My devices, each machine once. The same rule as the web's
 * `devicegroups.ts` and the iPhone's `DeviceGroups.swift`; cases: web/devicegroups.cases.json (DeviceGroupsTest).
 * A device that the server found to be the person's computer running tasks carries `place` (server/macplace.ts
 * `placeOfDevice`) and is one row under that place's name.
 */
object DeviceGroups {
    data class Row(val key: String, val name: String, val device: MeshDevice?, val place: Place?, val online: Boolean)
    data class Result(val server: List<Place>, val rows: List<Row>)

    fun group(places: List<Place>, devices: List<MeshDevice>): Result {
        val machines = places.filter { it.id != "auto" }
        val server = machines.filter { it.mac != true && it.ssh == null }
        val own = machines.filter { it.mac == true || it.ssh != null }
        val used = mutableSetOf<String>()
        val rows = devices.map { d ->
            val p = d.place?.let { id -> own.find { it.id == id } }
            if (p != null) used.add(p.id)
            Row("device:" + d.id, p?.name ?: d.name, d, p, d.online)
        } + own.filter { it.id !in used }.map { Row("place:" + it.id, it.name, null, it, it.status?.ok != false) }
        return Result(server, rows)
    }
}
