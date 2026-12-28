// A new device on a person's Dreamshift network (docs/mesh.md "A new device is told"): every device that joins is
// told to the person on all their devices (push, browser notification, a notice in the open app), whichever way it
// joined (an invite link, "Connect from my phone", `sudo taskdesk-join`). A join the person did not make (a phished
// QR code or link) then does not stay unseen; the notice says where to remove it. Every minute, Headscale's node list
// against the ids already known (`<data>/mesh-seen.json`); a person's first look only records (no alert for the
// devices that were there before this existed). Tested in meshwatch.test.ts.
import fs from 'node:fs';
import path from 'node:path';

export type Node = { id: string; name: string; person: string | null };
/** Known node ids per person ('' for the one owner of a single-user server). */
export type Seen = Record<string, string[]>;

const keyOf = (person: string | null) => person ?? '';

/** The nodes that are new since `seen`, and what to keep. A person not in `seen` yet is recorded without an alert. Pure. */
export function newNodes(seen: Seen, nodes: Node[]): { fresh: Node[]; next: Seen } {
  // Every person already known stays known (also with no device left), so their next join is told too.
  const next: Seen = Object.fromEntries(Object.keys(seen).map((k) => [k, [] as string[]]));
  const fresh: Node[] = [];
  for (const n of nodes) {
    const k = keyOf(n.person);
    (next[k] ??= []).push(n.id);
    if (seen[k] && !seen[k].includes(n.id)) fresh.push(n);
  }
  return { fresh, next };
}

/** The alert's words (English; push.ts and the app translate them). Pure. */
export function alertText(name: string): { title: string; body: string } {
  const who = name.trim() || 'A new device';
  return { title: 'New device on your Dreamshift network', body: `${who} joined your Dreamshift network. Not yours? Remove it in Settings › Environments.` };
}

export type WatchDeps = {
  nodes: () => Promise<Node[] | null>;
  file: string;
  notify: (person: string | null, title: string, body: string) => Promise<unknown>;
  broadcast: (msg: Record<string, unknown>) => void;
};

function readSeen(file: string): Seen | null {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && typeof j === 'object' ? (j as Seen) : null;
  } catch {
    return null;
  }
}

/** One look: alerts each new node once, then remembers the list. Headscale failing leaves everything as it was. */
export async function checkNewDevices(d: WatchDeps): Promise<Node[]> {
  const nodes = await d.nodes().catch(() => null);
  if (!nodes) return [];
  const seen = readSeen(d.file);
  const { fresh, next } = newNodes(seen ?? {}, nodes);
  // The first look ever (no file): record only, nothing is new to anyone yet.
  const told = seen ? fresh : [];
  fs.mkdirSync(path.dirname(d.file), { recursive: true });
  fs.writeFileSync(d.file, JSON.stringify(next), { mode: 0o600 });
  for (const n of told) {
    const t = alertText(n.name);
    d.broadcast({ type: 'device-joined', ...(n.person ? { person: n.person } : {}), notice: t.body });
    await d.notify(n.person, t.title, t.body).catch(() => {});
  }
  return told;
}

let started = false;
/** Every minute while the network is set up (index.ts). */
export function startMeshWatch(d: WatchDeps, everyMs = 60_000) {
  if (started) return;
  started = true;
  const run = () => void checkNewDevices(d).catch(() => {});
  setTimeout(run, 5_000).unref();
  setInterval(run, everyMs).unref();
}
