// This computer's display name, the one its own system shows (docs: CLAUDE.md "Rules", computer names): macOS's Computer
// Name from System Settings › General › About ("Alice's MacBook Pro"), Linux's pretty hostname (hostnamectl). Sent in
// the hello next to the hostname, which stays for matching only. Windows has no other name than its hostname.
import { execFileSync } from 'node:child_process';
import { cleanLabel } from '../web/device.ts';

let cached: { at: number; v: string | undefined } | null = null;

function read(): string | undefined {
  try {
    if (process.platform === 'darwin') return cleanLabel(execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }));
    if (process.platform === 'linux') return cleanLabel(execFileSync('hostnamectl', ['--pretty'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch { /* no name of its own: the hostname, made readable, stands in */ }
  return undefined;
}

/** The display name of this computer, read at most every 10 minutes (the person may rename it). */
export function displayNameHere(): string | undefined {
  if (process.env.TASKDESK_MAC_NAME) return cleanLabel(process.env.TASKDESK_MAC_NAME);
  if (!cached || Date.now() - cached.at > 600_000) cached = { at: Date.now(), v: read() };
  return cached.v;
}
