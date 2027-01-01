// Computer use on the person's own computer through Cua Driver (github.com/trycua/cua): which connector a task gets and
// what the computer may start for it. Pure, tested in computercua.test.ts.
//
// - A Mac: `cua_mac`, as before (the desktop app, electron/cuadriver.cjs, or a checkout's install.sh installs the
//   driver; it is assumed there, also while the Mac is away for a moment: its tool list comes from the cache).
// - A Windows PC or a Linux desktop: `cua_pc`, only while it is connected and says Cua Driver is there (cap `cua`; the
//   desktop app installs and updates it on Windows and Linux, electron/cuadriver.cjs; on Linux one the person installed
//   is used instead).
// Both only while the person lets their computer run without asking (`auto`): the tools then act at once, without a
// card. The background-only rule (macpointer.ts, kit/lib/cuabackground.mjs) guards both.
import type { ComputerPlatform } from '../web/device.ts';

export type CuaConnector = 'cua_mac' | 'cua_pc';
/** Every name the Cua connector can have (kept out of a fresh run's kit connectors). */
export const CUA_CONNECTORS: readonly CuaConnector[] = ['cua_mac', 'cua_pc'];
/** The one process a computer without general `spawn` (Windows) starts for the server. */
export const CUA_ARGV = ['cua-driver', 'mcp'] as const;
/** Every name Cua Driver runs under as a connector: the Mac's own (kit recipe), and on a server the person's computer. */
export const CUA_SERVER_NAMES = ['cua-driver', ...CUA_CONNECTORS] as const;
/** Claude Code permission rules that keep every Cua Driver tool away (a whole server: `mcp__<name>`). */
export const CUA_OFF_TOOLS = CUA_SERVER_NAMES.map((n) => `mcp__${n}`);

export type CuaInput = {
  /** The connected computer's platform, else the paired one's; null: none known (older pairings are Macs). */
  platform: ComputerPlatform | null;
  /** A computer is paired, or one is connected and runs processes. */
  present: boolean;
  /** Connected and ready now. */
  online: boolean;
  /** What the connected computer said it can do. */
  caps: readonly string[];
  /** The person lets their computer run without asking. */
  auto: boolean;
  /** Computer use is on for the person (not turned off: Settings › Your computer › Computer use, the first-start question). */
  allowed?: boolean;
};

/** The Cua connector this person's tasks get, or null. */
export function cuaConnector(i: CuaInput): CuaConnector | null {
  if (i.allowed === false || !i.auto || !i.present) return null;
  if ((i.platform ?? 'mac') === 'mac') return 'cua_mac';
  return i.online && i.caps.includes('cua') ? 'cua_pc' : null;
}

/** May a computer with these caps start this process? `spawn`: anything (a Mac, a Linux desktop); `cua` alone: exactly
 *  Cua Driver's MCP server, nothing else (no script, no other argument). */
export function spawnAllowed(caps: readonly string[], o: { argv: readonly string[]; script?: string }): boolean {
  if (caps.includes('spawn')) return true;
  return caps.includes('cua') && !o.script && o.argv.length === CUA_ARGV.length && o.argv.every((a, i) => a === CUA_ARGV[i]);
}

/**
 * A Mac's own service: may a task's session start this Mac's Cua Driver (the kit's `cua-driver` connector)? Its first
 * session starts the daemon (`serve --grant existing-profile`, kit/connectors/cua-driver.json), and a daemon without its two
 * permissions opens Cua Driver's setup window and the macOS Accessibility prompt, again after every kill or "Deny"
 * (#1373). So only once computer use is on and both permissions are granted (the permissions screen, the setup chat or
 * `cua-driver permissions grant` asks for them, never a session). `perms`: `cua-driver permissions status` (macperms.ts).
 */
export function localCuaReady(o: { on: boolean; perms: { installed: boolean; accessibility: boolean; screenRecording: boolean } | null }): boolean {
  return o.on && !!o.perms?.installed && o.perms.accessibility && o.perms.screenRecording;
}
