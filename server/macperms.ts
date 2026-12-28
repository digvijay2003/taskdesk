// Cua Driver's macOS permissions (Mac mode): Accessibility and Screen Recording belong to CuaDriver.app, not to Dreamshift,
// so only `cua-driver permissions status --json` knows them (read-only, never prompts). Used by the setup checklist's
// "Computer use" item and by the first-start screen "Allow Dreamshift on this Mac" (`GET /api/mac-permissions`).
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';

export type CuaPermissions = { installed: boolean; accessibility: boolean; screenRecording: boolean };

/** The two switches out of `cua-driver permissions status --json`; anything else (old version, garbage) counts as off. */
export function parseCuaStatus(out: string): { accessibility: boolean; screenRecording: boolean } {
  try {
    const j = JSON.parse(out) as { accessibility?: unknown; screen_recording?: unknown };
    return { accessibility: j.accessibility === true, screenRecording: j.screen_recording === true };
  } catch {
    return { accessibility: false, screenRecording: false };
  }
}

const bin = () => {
  for (const p of [path.join(os.homedir(), '.local/bin/cua-driver'), '/usr/local/bin/cua-driver', '/opt/homebrew/bin/cua-driver', '/Applications/CuaDriver.app/Contents/MacOS/cua-driver']) if (existsSync(p)) return p;
  return null;
};

let cache: { at: number; value: CuaPermissions } | null = null;

/** The state now (cached for 2 s: the screen asks every 3 s, the checklist and the tour may ask together). */
export async function cuaPermissions(): Promise<CuaPermissions> {
  if (process.platform !== 'darwin') return { installed: false, accessibility: false, screenRecording: false };
  if (cache && Date.now() - cache.at < 2000) return cache.value;
  const exe = bin();
  const value: CuaPermissions = exe
    ? await new Promise<CuaPermissions>((resolve) =>
        execFile(exe, ['permissions', 'status', '--json'], { timeout: 15000, env: { ...process.env, CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', DO_NOT_TRACK: '1' } }, (_err, stdout) =>
          resolve({ installed: true, ...parseCuaStatus(String(stdout ?? '')) }),
        ),
      )
    : { installed: false, accessibility: false, screenRecording: false };
  cache = { at: Date.now(), value };
  return value;
}

/** Opens Cua Driver's own guide window: it walks through both switches in System Settings and takes a test screenshot. */
export function startCuaGrant(): boolean {
  const exe = bin();
  if (!exe || process.platform !== 'darwin') return false;
  const child = spawn(exe, ['permissions', 'grant'], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  cache = null;
  return true;
}
