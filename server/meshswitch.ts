// The automatic switch to the Dreamshift network (scripts/server/mesh-auto.sh, run by update-server.sh) as the admins
// see it: GET /api/me's `meshSwitch` (routes/system.ts), POST /api/mesh/switch-seen (routes/mesh.ts) closes the
// one-time "now uses the Dreamshift network" notice for that person. The script writes mesh.json (root's, readable):
// {ok, at (epoch seconds), commit, reason, detail}. The apps' words: web/serverinfo.ts meshNotice (iOS, Android alike).
import fs from 'node:fs';

/** Where mesh-auto.sh writes its result; TASKDESK_MESH_SWITCH_STATUS for a test instance. */
export const MESH_SWITCH_FILE = () => process.env.TASKDESK_MESH_SWITCH_STATUS ?? '/var/lib/taskdesk-update/mesh.json';

export const MESH_REASONS = ['port443', 'noip', 'firewall', 'failed'] as const;
export type MeshReason = (typeof MESH_REASONS)[number];
export type MeshSwitchRaw = { ok: boolean; at: number; reason?: string };
/** What an admin's app shows: why the network is missing, or (once) that the server switched to it. */
export type MeshSwitch = { state: 'failed'; reason: MeshReason; at: number } | { state: 'switched'; at: number };

export function readMeshSwitch(file = MESH_SWITCH_FILE()): MeshSwitchRaw | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (typeof raw.ok !== 'boolean' || typeof raw.at !== 'number') return null;
    return { ok: raw.ok, at: raw.at, ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}) };
  } catch {
    return null;
  }
}

/** Pure. A failure shows while the server has no network; a success once the network is on, until the person closes it
 *  (`seen` is the `at` they closed). */
export function meshSwitchFor(raw: MeshSwitchRaw | null, mesh: boolean, seen: number): MeshSwitch | null {
  if (!raw) return null;
  if (!raw.ok) {
    if (mesh) return null;
    const reason = (MESH_REASONS as readonly string[]).includes(raw.reason ?? '') ? (raw.reason as MeshReason) : 'failed';
    return { state: 'failed', reason, at: raw.at };
  }
  return mesh && seen < raw.at ? { state: 'switched', at: raw.at } : null;
}
