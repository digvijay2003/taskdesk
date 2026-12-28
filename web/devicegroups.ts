// Settings › Environments: the server (one per Dreamshift network) and My devices, each machine once (cases:
// devicegroups.cases.json, the same rule in ios/Dreamshift/DeviceGroups.swift and android/…/DeviceGroups.kt).
// A device of the Dreamshift network that the server found to be the person's computer running tasks carries `place`
// (server/macplace.ts `placeOfDevice`); such a computer is one row, under the place's name.
import type { MeshDevice, Place } from "./api.ts";

export type DeviceRow = { key: string; name: string; device: string | null; place: string | null; online: boolean };
export type DeviceGroups = { server: Place[]; rows: DeviceRow[] };

const AUTO = "auto";

export function deviceGroups(places: Place[], devices: MeshDevice[]): DeviceGroups {
  const machines = places.filter((p) => p.id !== AUTO);
  const server = machines.filter((p) => !p.mac && !p.ssh);
  const own = machines.filter((p) => p.mac || p.ssh);
  const used = new Set<string>();
  const rows: DeviceRow[] = devices.map((d) => {
    const p = d.place ? own.find((x) => x.id === d.place) : undefined;
    if (p) used.add(p.id);
    return { key: `device:${d.id}`, name: p?.name ?? d.name, device: d.id, place: p?.id ?? null, online: d.online };
  });
  for (const p of own) if (!used.has(p.id)) rows.push({ key: `place:${p.id}`, name: p.name, device: null, place: p.id, online: p.status.ok });
  return { server, rows };
}
