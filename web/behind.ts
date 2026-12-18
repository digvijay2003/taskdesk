// The sidebar's "This server runs an older Dreamshift" notice (server/serverversion.ts says how far behind it is).
// Pure, tested in behind.test.ts.
import type { VersionInfo } from "./api.ts";
import { t as tr } from "./i18n.ts";

/** The one root command that updates a server and sets up its update timer (scripts/update-server.sh). */
export const UPDATE_COMMAND = "sudo /opt/taskdesk-deploy/scripts/update-server.sh";

export type BehindNotice = {
  title: string;
  meta: string;
  /** update: ask for an update now (anyone on a server with the timer, or the Mac's own update); copy: copy the
   *  root command (an admin on a server without the timer); none: only tell (not an admin). */
  action: "update" | "copy" | "none";
  tip: string;
};

export type BehindInput = {
  version?: VersionInfo | null;
  server: boolean;
  /** Server mode: the person is an admin of this server. */
  admin?: boolean;
  /** Server mode: the update timer is set up (GET /api/server-update `installed`). */
  installed?: boolean;
  /** An update is already on its way (asked for, or running). */
  updating?: boolean;
};

/** What the notice says, or null when the running version is recent enough (or nothing is known). */
export function behindNotice(i: BehindInput): BehindNotice | null {
  const b = i.version?.behind;
  if (!b?.stale || i.updating) return null;
  const title = i.server ? tr("This server runs an older Dreamshift") : tr("This computer runs an older Dreamshift");
  const changes = b.commits === 1 ? tr("{n} change behind", { n: b.commits }) : tr("{n} changes behind", { n: b.commits });
  const gap = b.days > 0 ? (b.days === 1 ? tr("{changes}, {n} day older", { changes, n: b.days }) : tr("{changes}, {n} days older", { changes, n: b.days })) : changes;
  if (!i.server) return { title, meta: gap, action: "update", tip: tr("Its automatic update did not run. Update now (⇧U) fetches the newest Dreamshift.") };
  // With the update timer everyone of the server can update it now; without it only an admin, as root.
  if (i.installed) return { title, meta: gap, action: "update", tip: tr("Update now (⇧U). Settings › Maintenance › Update settings shows why it fell behind (automatic updates off, or a failed update).") };
  if (!i.admin) return { title, meta: tr("{gap} · ask an admin to update it", { gap }), action: "none", tip: tr("The apps show what the server runs: a new app on an old server still shows the old Dreamshift. This server has no update timer yet: an admin sets it up once as root.") };
  return {
    title,
    meta: tr("{gap} · run once as root: {command}", { gap, command: UPDATE_COMMAND }),
    action: "copy",
    tip: tr("This server has no update timer yet. The command updates it once and sets up automatic updates; after that ⇧U and Settings › Maintenance › Update settings work."),
  };
}
