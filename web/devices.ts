// Settings › Maintenance › Versions: one row per device of the person (server/devices.ts, GET /api/devices) with the
// Dreamshift version it runs and its channel (stable, beta, edge). Pure, tested (devices.test.ts).
import { t as tr } from "./i18n.ts";
import { appVersionLabel, serverVersionLabel } from "./serverinfo.ts";
import { channelName } from "./care.ts";
import type { BadgeTone } from "./ui/classes.ts";

export type DeviceKind = "server" | "computer" | "desktop" | "iphone" | "android";
export type DeviceChannel = "stable" | "beta" | "edge";
/** One device as the server keeps it. `channels`: where a phone build can be when it is not known for sure. */
export type SeenDevice = {
  id: string;
  kind: DeviceKind;
  name: string;
  version?: string;
  build?: number;
  commit?: string;
  channel?: DeviceChannel;
  channels?: DeviceChannel[];
  at: number;
};

export type DeviceRow = { key: string; title: string; what: string; version: string; channel: string | null; tone: BadgeTone; mismatch: boolean };

const WHAT: Record<DeviceKind, string> = {
  server: "Server",
  computer: "Computer",
  desktop: "Desktop app",
  iphone: "Phone app (iPhone)",
  android: "Phone app (Android)",
};

/** The channel's word, or "Stable or Beta" for a phone build that is on both. */
export function channelLabel(d: Pick<SeenDevice, "channel" | "channels">): string | null {
  if (d.channel) return tr(channelName(d.channel));
  if (d.channels?.length) return d.channels.map((c) => tr(channelName(c))).join(tr(" or "));
  return null;
}

/** The version as every app names it: the service "0.3.3 · 1ea5f97", an app "0.3.3 (build 195)", an old phone "build 195". */
export function versionLabel(d: Pick<SeenDevice, "kind" | "version" | "build" | "commit">): string {
  if (d.kind === "server" || d.kind === "computer") return serverVersionLabel(d.version, d.commit) ?? tr("Unknown");
  return appVersionLabel(d.version, d.build) ?? (d.build ? tr("build {build}", { build: String(d.build) }) : tr("Unknown"));
}

const tone = (c: DeviceChannel | undefined): BadgeTone => (c === "stable" ? "ok" : c === "beta" ? "now" : c === "edge" ? "neutral" : "outline");

/** The rows: the server (or this computer) first, then the devices, newest first. `mismatch`: not on the server's channel. */
export function deviceRows(list: SeenDevice[]): DeviceRow[] {
  const hub = list.find((d) => d.kind === "server") ?? list.find((d) => d.id === "self");
  const track = hub?.channel;
  return list.map((d) => {
    const on = d.channel ? [d.channel] : d.channels ?? [];
    return {
      key: `${d.kind}:${d.id}`,
      title: d.name,
      what: tr(WHAT[d.kind]),
      version: versionLabel(d),
      channel: channelLabel(d),
      tone: tone(d.channel ?? (d.channels?.length === 1 ? d.channels[0] : undefined)),
      mismatch: d !== hub && !!track && on.length > 0 && !on.includes(track),
    };
  });
}

const ID_KEY = "taskdesk.deviceId";
/** This desktop app's id, kept in its own storage: one row per app, also when several run on one computer. */
export function deviceId(store: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage === "undefined" ? null : localStorage): string {
  const old = store?.getItem(ID_KEY);
  if (old) return old;
  const id = `d-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  store?.setItem(ID_KEY, id);
  return id;
}

export type DesktopReportDeps = {
  version: () => Promise<{ version: string; build: number | null } | null>;
  channel: () => Promise<string | null>;
  send: (d: { kind: "desktop"; id: string; name: string; version: string; build: number | null; channel: string | null }) => Promise<unknown>;
  id: () => string;
  name: () => string;
};

/**
 * Reports this desktop app's current version and channel to the server (POST /api/devices/seen).
 * Re-reads the channel on every call so an edit to the channel file outside the UI shows up in Settings › Updates and system ›
 * Versions without waiting for a restart (#1347). Skips duplicate reports unless `force` is set.
 */
export function desktopReporter(deps: DesktopReportDeps) {
  let last: string | null = null;
  let cachedVersion: { version: string; build: number | null } | null = null;
  return async (force = false): Promise<boolean> => {
    const v = cachedVersion ?? (await deps.version().catch(() => null));
    if (!v) return false;
    cachedVersion = v;
    const channel = await deps.channel().catch(() => null);
    const name = deps.name();
    const key = `${name}|${v.version}|${v.build ?? ""}|${channel ?? ""}`;
    if (!force && last === key) return false;
    try {
      await deps.send({ kind: "desktop", id: deps.id(), name, version: v.version, build: v.build, channel });
      last = key;
      return true;
    } catch {
      return false;
    }
  };
}
