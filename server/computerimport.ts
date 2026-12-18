// Import from your computer (Settings › Import from your computer, the welcome tour on a server, the setup checklist's
// `import` item): the person's setup comes over from their paired computer (Mac, Windows or Linux, the desktop app's
// computer channel, macchannel.ts) in one click, the way `taskdesk export-to` brings it over SSH.
//
//   1. Scan: one read-only script on the computer lists what is there (names and counts, never a key value).
//   2. The person ticks parts and presses Import: a second script reads the ticked parts (the keys inside it), and the
//      server merges them in as the person (`taskdesk _import-from-computer`, kit/lib/export.mjs).
//
// Parts, and what each one does:
//   connectors  the kit's connectors and their API keys, into the person's own key store (kit `setSecrets`); what the
//               server has already stays. Connector logins (OAuth) and Google login files are NOT copied: a refresh
//               token belongs to one machine (two machines that refresh one login log each other out). Those
//               connectors are listed to sign in again here. Mac and Linux: Dreamshift's command line there. A Windows
//               PC has none: PowerShell reads Claude Code's ~/.claude.json and Claude's desktop config (server/ps/),
//               and kit/lib/wincomputer.mjs here turns their MCP servers into connectors and keys (a server that runs
//               a file of that PC, or drives it, stays there).
//   memory      Dreamshift's memory of the computer (with Claude Code's own memory imported into it first), merged one
//               way into the server's store (the newer note wins, MEMORY.md merged). Windows: Claude Code's memory
//               files, which the kit here imports the same way (`memory.claudeFiles`).
//   claudeMd    ~/.claude/CLAUDE.md: merged, never replaced (kit `mergeClaudeMd`); the file before is kept.
//   git         git's user.name and user.email, only where the server has none.
//   passwords   a password manager's export file found in Downloads, Desktop or Documents, into a vault the person
//               picks (the same import as Settings › Passwords and keys). Mac and Linux (as there). On a Mac these three folders
//               are protected: a look into each makes macOS ask ("Dreamshift would like to access files in your Downloads
//               folder"), so the scan leaves them out until the person presses "Look for an export file", whose line
//               says first which prompts come and what to click (PW_SH). A folder macOS did not allow is told apart from
//               "no export file" (pwDenied). Linux and Windows have no such prompts: there the scan looks at once.
//   claude      not copied: Claude Code's login is an OAuth login of that computer (same reason as above). A guide:
//               one click opens the accounts page to add a Claude account on this server.
//   github      not copied either (the `gh` token): one click starts the GitHub sign-in here.
// Only the person's own click runs a scan or an import (routes/computerimport.ts refuses agents). Key values stay in
// memory and go to the kit on stdin; never into a task, a log, an event or an API answer.
import { spawn } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { cleanEnv } from './env.ts';
import { connectorsFromClaude, sameAsScan } from '../kit/lib/wincomputer.mjs';
import type { ComputerPlatform } from '../web/device.ts';

export type PartId = 'claude' | 'connectors' | 'memory' | 'claudeMd' | 'git' | 'github' | 'passwords';
/** The order the list shows. */
export const PART_IDS: PartId[] = ['claude', 'connectors', 'memory', 'claudeMd', 'git', 'github', 'passwords'];
/** The parts an import runs (the rest are guides: a button to the step on this server). */
export const IMPORTABLE: PartId[] = ['connectors', 'memory', 'claudeMd', 'git', 'passwords'];
export const isPartId = (s: unknown): s is PartId => typeof s === 'string' && (PART_IDS as string[]).includes(s);

/** What the kit on the computer says with `_export-bundle --names` (kit/lib/export.mjs computerBundle). */
export type KitNames = {
  connectors?: { names: string[]; keys: string[]; missing: string[]; signIn: string[]; stay: string[]; run: Record<string, string[]>; url?: Record<string, string> };
  memory?: { notes: number };
};
/** What the scan found on the computer (parseScan). Values here are no secrets: names, counts, a git identity. */
export type RawScan = {
  host: string | null;
  claudeMd: number | null;
  gitName: string | null;
  gitEmail: string | null;
  /** `gh` is installed there; its login name when signed in. */
  gh: { installed: boolean; login: string | null };
  claude: { installed: boolean; loggedIn: boolean | null; email: string | null };
  /** 'none': no Dreamshift command line there; 'old': one that does not know `_export-bundle` yet. */
  kit: KitNames | 'none' | 'old';
  pwFiles: { path: string; name: string; size: number }[];
  /** The scan looked into Downloads, Desktop and Documents (on a Mac only after the person's click). */
  pwLooked: boolean;
  /** Of these folders: the ones it could read, and the ones it could not (macOS: "Don't Allow"). */
  pwRead: string[];
  pwDenied: string[];
  /** The scan ran to its last line (`end`). Without it the scan failed (a script error, a stop halfway): never shown as
   *  "nothing found". */
  complete: boolean;
};

/** The folders a password export is looked for in (in the home folder). */
export const PW_DIRS = ['Downloads', 'Desktop', 'Documents'];

/** Names of a password manager's export file (the import of server/pwimport.ts reads these). */
export const PW_FILE = /(\.1pux$)|((^|[^a-z])(passwords?|passwoerter|kennw(oe|ö)rter|bitwarden|lastpass|dashlane|keepass(xc)?|nordpass|keeper|enpass|roboform|proton[ _-]?pass|1password)(?=[^a-z]|$).*\.(csv|json|xml|zip)$)/i;
const MAX_PW_FILE = 30 * 1024 * 1024;

/** git's global user.name / user.email (`gitcfg name`), without ever opening Apple's "install the command line developer
 *  tools" dialog: on a Mac without the Command Line Tools /usr/bin/git is only a stub that opens it (the login shell's
 *  PATH puts /usr/bin before Dreamshift's shims, kit/lib/cltshim.mjs). Then the file is read with awk (part of macOS):
 *  the [user] section of ~/.gitconfig (else git's XDG config), the last value wins as in git. A git of the person's own
 *  (Homebrew) or a Mac with the tools: git itself. */
export const GITCFG_SH = `gitcfg() {
  if [ "$(uname -s 2>/dev/null)" = Darwin ] && [ "$(command -v git 2>/dev/null)" = /usr/bin/git ] && ! /usr/bin/xcode-select -p >/dev/null 2>&1; then
    for f in "$HOME/.gitconfig" "\${XDG_CONFIG_HOME:-$HOME/.config}/git/config"; do
      [ -f "$f" ] || continue
      awk -v k="$1" '/^[[:space:]]*\\[/ { s = tolower($0); gsub(/[[:space:]]/, "", s); u = (s == "[user]"); next }
        u { l = $0; sub(/^[[:space:]]+/, "", l); n = l; sub(/[[:space:]]*=.*$/, "", n); if (tolower(n) == k && index(l, "=")) { v = substr(l, index(l, "=") + 1); sub(/^[[:space:]]+/, "", v); sub(/[[:space:]]+$/, "", v); if (v ~ /^".*"$/) v = substr(v, 2, length(v) - 2); r = v } }
        END { if (r != "") print r }' "$f"
      return 0
    done
    return 0
  fi
  git config --global "user.$1" 2>/dev/null
}
`;

/** The read-only scan for a Mac or a Linux computer: POSIX sh, run with `/bin/sh -s` (any login shell starts it). */
export const SCAN_SH = `${GITCFG_SH}p() { printf '%s\\t%s\\n' "$1" "$(printf '%s' "$2" | tr '\\n\\t\\r' '   ')"; }
p host "$(hostname 2>/dev/null)"
f="$HOME/.claude/CLAUDE.md"; [ -f "$f" ] && p claudemd "$(wc -c < "$f" | tr -d ' ')"
p gitname "$(gitcfg name)"
p gitemail "$(gitcfg email)"
if command -v gh >/dev/null 2>&1; then p gh "$(gh auth status --hostname github.com 2>&1 | tr '\\n\\t' '  ' | head -c 600)"; fi
if command -v claude >/dev/null 2>&1; then p claude "$(claude auth status 2>/dev/null | tr '\\n\\t' '  ' | head -c 2000)"; fi
T=$(command -v dreamshift 2>/dev/null || command -v taskdesk 2>/dev/null); for n in dreamshift taskdesk; do [ -z "$T" ] && [ -x "$HOME/.local/bin/$n" ] && T="$HOME/.local/bin/$n"; done
if [ -n "$T" ]; then p kit "$("$T" _export-bundle --names --json --parts connectors,memory 2>/dev/null | tr -d '\\n' | head -c 200000)"; else p kit none; fi
`;

/** The look for a password export (appended to SCAN_SH, before its exit): on a Mac each folder's first read makes macOS
 *  ask, so this runs only when the person asked for it there. `ls` tells a folder it may not read (pwdenied). */
export const PW_SH = `p pwlook 1
for d in ${PW_DIRS.join(' ')}; do
  [ -d "$HOME/$d" ] || continue
  if ls "$HOME/$d" >/dev/null 2>&1; then p pwread "$d"; else p pwdenied "$d"; fi
done
for d in ${PW_DIRS.map((d) => `"$HOME/${d}"`).join(' ')}; do
  [ -d "$d" ] || continue
  find "$d" -maxdepth 1 -type f ! -name "$(printf '*\\n*')" ! -name "$(printf '*\\t*')" ! -name "$(printf '*\\r*')" \\( -iname '*.csv' -o -iname '*.json' -o -iname '*.1pux' -o -iname '*.xml' -o -iname '*.zip' \\) -mtime -120 2>/dev/null | head -300
done | while IFS= read -r x; do printf 'pwfile\\t%s\\t%s\\n' "$(wc -c < "$x" | tr -d ' ')" "$x"; done
`;

/** The scan to run on a Mac or Linux computer: with the look into the three folders or without it. Its last line `end`
 *  says it ran through (parseScan `complete`). */
export const scanSh = (lookPw: boolean) => `${SCAN_SH}${lookPw ? PW_SH : ''}p end 1\nexit 0\n`;

/** Whether a scan looks for a password export: on a Mac only when the person asked (each folder makes macOS ask), or
 *  when they had asked before on this computer (Scan again, the import's fresh scan); elsewhere always (no prompts). */
export const looksForPasswords = (platform: ComputerPlatform, asked: boolean) => platform !== 'mac' || asked;

/**
 * Windows: the PATH the desktop app started with is old. A program installed after the app started (Claude Code's
 * installer puts claude.exe into %USERPROFILE%\\.local\\bin and adds that to the user's PATH; git and gh add theirs) was
 * not found, so the scan said "not on your computer". This prelude reads the PATH Windows has now (machine + user)
 * and adds Claude Code's own folder. Elsewhere (pwsh on Linux or a Mac) it does nothing.
 */
export const PS_PATH = `if ($env:OS -eq 'Windows_NT') { $env:Path = (@([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), (Join-Path $HOME '.local\\bin'), $env:Path) | Where-Object { $_ }) -join ';' }
`;

// Windows (PowerShell 5.1 or 7, through the desktop app's `run`): no Dreamshift command line there, so the PC only reads
// files (server/ps/*.ps1) and this server turns them into the kit's shape (kit/lib/wincomputer.mjs).
const psFile = (name: string) => fs.readFileSync(path.join(import.meta.dirname, 'ps', name), 'utf8');
const PS_COMMON = psFile('import-common.ps1');

/** The scan on Windows: names and counts; connectors and memory in one `winkit` line (no key value). */
export const SCAN_PS = `${PS_PATH}${PS_COMMON}${psFile('import-scan.ps1').replace('__PW_FILE__', () => PW_FILE.source.replace(/'/g, "''"))}`;

/** The read on Windows for an import: the ticked parts into a folder `td-import-<token>` under %TEMP%, in parts. */
export function collectPs(token: string, parts: string[]): string {
  if (!/^[a-f0-9]{16,64}$/.test(token)) throw new Error('bad token');
  const want = parts.filter((p) => p === 'connectors' || p === 'memory' || p === 'claudeMd').join(',');
  return `${PS_PATH}${PS_COMMON}${psFile('import-collect.ps1').replace('__PARTS__', want).replace('__TOKEN__', token)}`;
}

/** Deletes that folder again (the token only: no path from the PC goes into a command). */
export const cleanupPs = (token: string) => {
  if (!/^[a-f0-9]{16,64}$/.test(token)) throw new Error('bad token');
  return `Remove-Item -LiteralPath (Join-Path ([IO.Path]::GetTempPath()) 'td-import-${token}') -Recurse -Force -ErrorAction SilentlyContinue`;
};

/** The collect script's answer: the folder and how many parts. The folder must be the one of this token. */
export function chunksOf(out: string, token: string): { dir: string; count: number; length: number } | null {
  const line = out.split(/\r?\n/).find((l) => l.startsWith('chunks\t'));
  if (!line) return null;
  const [, dir, n, len] = line.split('\t');
  const count = Number(n);
  const length = Number(len);
  if (!dir || !/^([a-zA-Z]:\\|\\\\|\/)/.test(dir) || !dir.replace(/[\\/]+$/, '').endsWith(`td-import-${token}`) || !(count >= 1 && count <= 256) || !(length > 0)) return null;
  return { dir: dir.replace(/[\\/]+$/, ''), count, length };
}

/** The parts read back (base64 of gzip) → what the import needs: the servers, CLAUDE.md and the memory files. */
export function parseWinCollect(b64: string): { servers: unknown; claudeMd: string | null; memory: { dir: string; name: string; mtimeMs: number; content: string }[] | null } {
  const text = gunzipSync(Buffer.from(b64, 'base64'), { maxOutputLength: 64 << 20 }).toString('utf8');
  let servers: unknown = null;
  let claudeMd: string | null = null;
  let memory: { dir: string; name: string; mtimeMs: number; content: string }[] | null = null;
  for (const line of text.split('\n')) {
    const f = line.replace(/\r$/, '').split('\t');
    if (f[0] === 'servers' && servers === null) {
      try {
        servers = JSON.parse(f[1]);
      } catch {}
    } else if (f[0] === 'claudemd' && claudeMd === null) claudeMd = Buffer.from(f[1] ?? '', 'base64').toString('utf8').replace(/^\uFEFF/, '');
    else if (f[0] === 'mem' && f.length === 5) (memory ??= []).push({ dir: Buffer.from(f[1], 'base64').toString('utf8'), name: f[2], mtimeMs: Number(f[3]) || 0, content: f[4] });
  }
  return { servers, claudeMd, memory };
}

/** Each URL connector's URL, keys as placeholders: the read must bring the same (sameAsScan). */
const urlsOf = (cs: Record<string, { url?: unknown }>) => Object.fromEntries(Object.entries(cs).flatMap(([n, c]) => (typeof c?.url === 'string' ? [[n, c.url]] : [])));

/** The scan's `winkit` line → the kit's names, as `_export-bundle --names` says them on a Mac or Linux. Pure. */
export function winKitNamesOf(line: string): KitNames | 'none' {
  try {
    const j = JSON.parse(line) as { v?: unknown; servers?: unknown; notes?: unknown };
    if (j?.v !== 1) return 'none';
    const c = connectorsFromClaude(j.servers ?? {}, { values: false });
    return { connectors: { names: Object.keys(c.connectors).sort(), keys: c.keys, missing: [], signIn: c.signIn, stay: c.stay, run: c.run, url: urlsOf(c.connectors) }, memory: { notes: Number(j.notes) || 0 } };
  } catch {
    return 'none';
  }
}

const clean = (s: string | undefined, max = 200) => {
  const v = (s ?? '').trim();
  return v && v.length <= max && !/[\u0000-\u001f]/.test(v) ? v : null;
};

/** `gh auth status`: the login name, or null (not signed in, or another output). */
export function ghLogin(out: string): string | null {
  return out.match(/Logged in to github\.com (?:account|as) ([A-Za-z0-9-]{1,39}(?:_[A-Za-z0-9]+)?)\b/)?.[1] ?? null;
}

/** `claude auth status` (JSON): signed in, and the account's email when it says. */
export function claudeStatus(out: string): { loggedIn: boolean | null; email: string | null } {
  try {
    const j = JSON.parse(out) as { loggedIn?: unknown; email?: unknown; account?: { email?: unknown } };
    const email = typeof j.email === 'string' ? j.email : typeof j.account?.email === 'string' ? j.account.email : null;
    return { loggedIn: typeof j.loggedIn === 'boolean' ? j.loggedIn : null, email: email && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null };
  } catch {
    return { loggedIn: null, email: null };
  }
}

/** Each local connector's command and arguments, as the computer says (checked against the recipes in `newCommands`). */
function runsOf(r: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!r || typeof r !== 'object') return out;
  // Whole (the import compares them with what it reads, sameAsScan); the list shortens them itself (newCommands).
  for (const [n, a] of Object.entries(r as Record<string, unknown>).slice(0, 500)) if (Array.isArray(a) && a.length <= 1000) out[n] = a.map((x) => String(x).slice(0, 100_000));
  return out;
}

/** Each URL connector's URL as the scan said it (keys as placeholders): the import takes it only at the same one. */
function scanUrls(u: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!u || typeof u !== 'object') return out;
  for (const [n, v] of Object.entries(u as Record<string, unknown>).slice(0, 500)) if (typeof v === 'string' && v.length <= 8000) out[n] = v;
  return out;
}

/** Commands the kit's tested recipes start (kit/recipes.json): exactly these need no extra look. */
let recipeRuns: string[] | null = null;
function knownRuns(): string[] {
  if (recipeRuns) return recipeRuns;
  try {
    const j = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'kit', 'recipes.json'), 'utf8')) as { recipes?: Record<string, { server?: { command?: string; args?: string[] } }> };
    recipeRuns = Object.values(j.recipes ?? {}).filter((r) => r.server?.command).map((r) => [r.server!.command!, ...(r.server!.args ?? [])].join('\u0000'));
  } catch {
    recipeRuns = [];
  }
  return recipeRuns;
}

/** Arguments that look like a key are not shown (the list is an API answer). */
const shownArg = (a: string) => (/[A-Za-z0-9_\-+/=]{32,}/.test(a) ? '…' : /[\s"'$`\\]/.test(a) ? JSON.stringify(a) : a);

/**
 * What a connector would start on this server, for each one that is not exactly a tested recipe: "name: command args".
 * The person sees it before ticking Connectors (a local connector runs a program as them here). Pure.
 */
export function newCommands(run: Record<string, string[]>, skip: string[] = []): string[] {
  const known = new Set(knownRuns());
  return Object.entries(run)
    .filter(([n, a]) => !skip.includes(n) && a.length > 0 && !!a[0] && !known.has(a.join('\u0000')))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([n, a]) => `${n}: ${a.slice(0, 40).map((x) => shownArg(x.slice(0, 300))).join(' ')}`.slice(0, 300));
}

/** The kit's names, or 'old' when that line is no JSON of ours (a command line from before `_export-bundle`). */
export function kitNamesOf(line: string): KitNames | 'none' | 'old' {
  if (line.trim() === 'none') return 'none';
  try {
    const j = JSON.parse(line) as { v?: unknown } & KitNames;
    if (j?.v !== 1) return 'old';
    const strs = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string').slice(0, 500) : []);
    const c = j.connectors;
    return {
      ...(c ? { connectors: { names: strs(c.names), keys: strs(c.keys), missing: strs(c.missing), signIn: strs(c.signIn), stay: strs(c.stay), run: runsOf(c.run), ...(c.url !== undefined ? { url: scanUrls(c.url) } : {}) } } : {}),
      ...(j.memory ? { memory: { notes: Number(j.memory.notes) || 0 } } : {}),
    };
  } catch {
    return 'old';
  }
}

/** The scan's lines (`key<TAB>value`) → what was found. Pure. */
export function parseScan(out: string): RawScan {
  const s: RawScan = { host: null, claudeMd: null, gitName: null, gitEmail: null, gh: { installed: false, login: null }, claude: { installed: false, loggedIn: null, email: null }, kit: 'none', pwFiles: [], pwLooked: false, pwRead: [], pwDenied: [], complete: false };
  // Each key once: the first line wins (a later line, e.g. from a crafted file name, cannot replace it).
  const seen = new Set<string>();
  for (const line of out.split(/\r?\n/)) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const k = line.slice(0, tab);
    const v = line.slice(tab + 1);
    if (k !== 'pwfile' && k !== 'pwread' && k !== 'pwdenied') {
      if (seen.has(k)) continue;
      seen.add(k);
    }
    if (k === 'host') s.host = clean(v, 100);
    else if (k === 'claudemd') s.claudeMd = Number(v) > 0 ? Number(v) : null;
    else if (k === 'gitname') s.gitName = clean(v);
    else if (k === 'gitemail') s.gitEmail = clean(v);
    else if (k === 'gh') s.gh = { installed: true, login: ghLogin(v) };
    else if (k === 'claude') s.claude = { installed: true, ...claudeStatus(v.trim()) };
    else if (k === 'kit') s.kit = kitNamesOf(v);
    else if (k === 'winkit') s.kit = winKitNamesOf(v);
    else if (k === 'pwlook') s.pwLooked = true;
    else if (k === 'end') s.complete = true;
    else if (k === 'pwread' || k === 'pwdenied') {
      const d = v.trim();
      const list = k === 'pwread' ? s.pwRead : s.pwDenied;
      if (PW_DIRS.includes(d) && !list.includes(d)) list.push(d);
    } else if (k === 'pwfile') {
      const t = v.indexOf('\t');
      const size = Number(v.slice(0, t));
      const p = v.slice(t + 1).trim();
      const name = p.split(/[\\/]/).pop() ?? '';
      if (t > 0 && p && size > 0 && size <= MAX_PW_FILE && PW_FILE.test(name) && !s.pwFiles.some((f) => f.path === p) && s.pwFiles.length < 20) s.pwFiles.push({ path: p, name, size });
    }
  }
  return s;
}

/** What this server has already, for the list (setup checks, the person's vaults). */
export type HereState = {
  platform: ComputerPlatform;
  /** A model account is connected here (`/api/setup` models), with its names. */
  model: { ready: boolean; which: string[] };
  /** The person's GitHub login on this server (the setup check). */
  github: string | null;
  /** The person's Dreamshift vaults here (Settings › Passwords and keys), when passwords are on. */
  vaults: { slug: string; name: string }[] | null;
  /** Memory is on (Dreamshift's store) for this person. */
  memory: boolean;
};

export type FoundPart = {
  id: PartId;
  title: string;
  /** What is on the computer (and here), one line. */
  detail: string;
  /** The tick box: there is something to import. */
  importable: boolean;
  /** Ticked when the list opens. */
  tick: boolean;
  /** Why it cannot be imported (shown instead of the tick box). */
  why?: string;
  /** A button to the step on this server instead of an import (Claude, GitHub), or to update the computer. */
  guide?: { label: string; open: 'accounts' | 'github' | 'passwords' };
  /** Done here already: shown as such. */
  here?: boolean;
  files?: { path: string; name: string; size: number }[];
  vaults?: { slug: string; name: string }[];
  /** Connectors: what each local connector that is not a tested recipe would start here ("name: command args"). */
  runs?: string[];
  /** Passwords: a "Look for an export file" button ('again': "Look again"), a scan with the look into the folders (PW_SH). */
  look?: 'first' | 'again';
  /** The scan looked and found nothing of this part on the computer (the list says "Nothing found on …"). A part that
   *  cannot come for another reason has `why` instead. */
  none?: boolean;
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const few = (a: string[], n = 5) => (a.length > n ? `${a.slice(0, n).join(', ')} +${a.length - n}` : a.join(', '));
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** The list the person sees, from the scan and this server's state. Pure. */
export function partsOf(raw: RawScan, here: HereState): FoundPart[] {
  const win = here.platform === 'windows';
  const kitWhy = raw.kit === 'none' ? (win ? 'Could not read Claude’s settings on your computer: scan again' : 'Dreamshift’s command line is not on this computer') : raw.kit === 'old' ? 'Update Dreamshift on your computer first, then scan again' : null;
  const kit = typeof raw.kit === 'object' ? raw.kit : null;
  const out: FoundPart[] = [];

  // Claude: never copied (an OAuth login of that computer). A guide to add an account here.
  const cl = raw.claude;
  const there = !cl.installed ? 'Claude Code is not on your computer' : cl.loggedIn ? `Signed in there${cl.email ? ` as ${cl.email}` : ''}` : 'Not signed in there';
  out.push({
    id: 'claude',
    title: 'Claude account',
    detail: here.model.ready ? `Ready here: ${few(here.model.which)}` : `${there}. A login is not copied between machines: sign in here once.`,
    importable: false,
    tick: false,
    here: here.model.ready,
    ...(here.model.ready ? {} : { guide: { label: 'Add an account', open: 'accounts' as const } }),
  });

  const c = kit?.connectors;
  if (c && c.names.length) {
    const bits = [few(c.names), c.keys.length ? plural(c.keys.length, 'key') : '', c.signIn.length ? `sign in again here: ${few(c.signIn, 3)}` : '', c.stay.length ? `stay on your computer: ${few(c.stay, 3)}` : ''].filter(Boolean);
    const runs = newCommands(c.run, c.stay);
    out.push({ id: 'connectors', title: 'Connectors and their keys', detail: bits.join(' · '), importable: true, tick: true, ...(runs.length ? { runs } : {}) });
  } else out.push({ id: 'connectors', title: 'Connectors and their keys', detail: kitWhy ?? 'No connectors on your computer', importable: false, tick: false, ...(kitWhy ? { why: kitWhy } : { none: true }) });

  const m = kit?.memory;
  if (!here.memory) out.push({ id: 'memory', title: 'Memory', detail: 'Memory is off for you here (Settings › Memory)', importable: false, tick: false, why: 'Memory is off here' });
  else if (m && m.notes) out.push({ id: 'memory', title: 'Memory', detail: win ? `${plural(m.notes, 'note')} of Claude Code’s memory there, merged with the ones here (the newer one wins)` : `${plural(m.notes, 'note')}, merged with the ones here (the newer one wins), plus Claude Code’s own memory there`, importable: true, tick: true });
  else out.push({ id: 'memory', title: 'Memory', detail: kitWhy ?? 'No notes on your computer', importable: false, tick: false, ...(kitWhy ? { why: kitWhy } : { none: true }) });

  out.push(
    raw.claudeMd
      ? { id: 'claudeMd', title: 'Your rules (CLAUDE.md)', detail: `~/.claude/CLAUDE.md, ${kb(raw.claudeMd)}: added to yours here, nothing replaced`, importable: raw.claudeMd <= 190_000, tick: raw.claudeMd <= 190_000, ...(raw.claudeMd > 190_000 ? { why: 'Larger than 190 KB' } : {}) }
      : { id: 'claudeMd', title: 'Your rules (CLAUDE.md)', detail: 'No ~/.claude/CLAUDE.md on your computer', importable: false, tick: false, none: true },
  );

  const who = [raw.gitName, raw.gitEmail ? `<${raw.gitEmail}>` : ''].filter(Boolean).join(' ');
  out.push(who ? { id: 'git', title: 'Git name and email', detail: `${who}, where this server has none yet`, importable: true, tick: true } : { id: 'git', title: 'Git name and email', detail: 'Not set on your computer', importable: false, tick: false, none: true });

  // GitHub: the `gh` token is not copied; the sign-in here is its own step.
  out.push({
    id: 'github',
    title: 'GitHub',
    detail: here.github ? `Signed in here as ${here.github}` : raw.gh.login ? `Signed in there as ${raw.gh.login}. Sign in here once with a code.` : 'Sign in here once with a code',
    importable: false,
    tick: false,
    here: !!here.github,
    ...(here.github ? {} : { guide: { label: 'Sign in to GitHub', open: 'github' as const } }),
  });

  if (here.vaults !== null) {
    const mac = here.platform === 'mac';
    const allowHow = mac ? { why: 'Allow Dreamshift in System Settings › Privacy & Security › Files and Folders, then look again' } : {};
    // A Mac: not looked yet. The line says first which prompts come and what to click; the button starts the look.
    if (!raw.pwLooked) out.push({ id: 'passwords', title: 'Password export', detail: 'A password manager’s export file in Downloads, Desktop or Documents. To look, macOS asks once for each folder: click Allow.', importable: false, tick: false, look: 'first' });
    else if (!raw.pwFiles.length && raw.pwDenied.length && !raw.pwRead.length) out.push({ id: 'passwords', title: 'Password export', detail: 'Not allowed to look in Downloads, Desktop or Documents', importable: false, tick: false, look: 'again', ...allowHow });
    else if (!raw.pwFiles.length && raw.pwDenied.length) out.push({ id: 'passwords', title: 'Password export', detail: 'No export file in the folders Dreamshift was allowed to look in', importable: false, tick: false, look: 'again', ...allowHow });
    else if (!raw.pwFiles.length) out.push({ id: 'passwords', title: 'Password export', detail: 'No export file of a password manager in Downloads, Desktop or Documents', importable: false, tick: false, none: true, ...(mac ? { look: 'again' as const } : {}) });
    else if (!here.vaults.length) out.push({ id: 'passwords', title: 'Password export', detail: few(raw.pwFiles.map((f) => f.name), 3), importable: false, tick: false, why: 'Make a vault first', guide: { label: 'Open passwords', open: 'passwords' }, files: raw.pwFiles });
    else out.push({ id: 'passwords', title: 'Password export', detail: `${raw.pwFiles.length === 1 ? raw.pwFiles[0].name : plural(raw.pwFiles.length, 'file')}: into a vault you pick. Delete the file on your computer afterwards.`, importable: true, tick: false, files: raw.pwFiles, vaults: here.vaults });
  }
  return out;
}

export type PartResult = { id: PartId; state: 'done' | 'skipped' | 'failed'; detail: string };

/** The read for an import: the kit's bundle of the ticked kit parts, and CLAUDE.md as base64. Mac and Linux. */
export function collectScript(kitParts: string[], claudeMd: boolean): string {
  const lines = ['T=$(command -v dreamshift 2>/dev/null || command -v taskdesk 2>/dev/null); for n in dreamshift taskdesk; do [ -z "$T" ] && [ -x "$HOME/.local/bin/$n" ] && T="$HOME/.local/bin/$n"; done'];
  if (kitParts.length) lines.push(`if [ -n "$T" ]; then printf 'bundle\\t'; "$T" _export-bundle --json --parts ${kitParts.filter((p) => /^[a-zA-Z]+$/.test(p)).join(',')} || exit 3; echo; fi`);
  if (claudeMd) lines.push(`f="$HOME/.claude/CLAUDE.md"; if [ -f "$f" ]; then printf 'claudemd\\t'; base64 < "$f" | tr -d '\\n'; echo; fi`);
  lines.push('exit 0');
  return `${lines.join('\n')}\n`;
}

/** The read's lines → the kit bundle and CLAUDE.md's text. Pure. */
export function parseCollect(out: string): { bundle: Record<string, unknown> | null; claudeMd: string | null } {
  let bundle: Record<string, unknown> | null = null;
  let claudeMd: string | null = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('bundle\t')) {
      try {
        const j = JSON.parse(line.slice(7)) as Record<string, unknown>;
        if (j && j.v === 1) bundle = j;
      } catch {}
    } else if (line.startsWith('claudemd\t')) claudeMd = Buffer.from(line.slice(9), 'base64').toString('utf8');
  }
  return { bundle, claudeMd };
}

/** The read's connectors, only those the scan showed: a local one only when it starts the same, a URL one only at the
 *  same URL (every computer alike; the file may change between the scan and the read). Pure. */
export function scannedOnly(conn: unknown, raw: RawScan): Record<string, unknown> | null {
  const c = conn as { connectors?: unknown; secrets?: unknown; signIn?: unknown; missing?: unknown } | null;
  if (!c || typeof c.connectors !== 'object' || !c.connectors || typeof raw.kit !== 'object' || !raw.kit.connectors) return null;
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const kept = sameAsScan({ connectors: c.connectors as Record<string, Record<string, unknown>>, secrets: (c.secrets && typeof c.secrets === 'object' ? c.secrets : {}) as Record<string, string>, signIn: arr(c.signIn), missing: arr(c.missing), keys: [], stay: [], run: {} }, raw.kit.connectors);
  return { connectors: kept.connectors, secrets: kept.secrets, signIn: kept.signIn, missing: kept.missing };
}

/** What goes to the server's kit (`_import-from-computer`) for the ticked parts. Pure. */
export function kitInput(o: { from: string; parts: PartId[]; bundle: Record<string, unknown> | null; claudeMd: string | null; raw: RawScan }): Record<string, unknown> {
  const want = (p: PartId) => o.parts.includes(p);
  const conn = want('connectors') ? scannedOnly(o.bundle?.connectors, o.raw) : null;
  return {
    from: o.from,
    ...(conn ? { connectors: conn } : {}),
    ...(want('memory') && o.bundle?.memory ? { memory: o.bundle.memory } : {}),
    ...(want('claudeMd') && o.claudeMd !== null ? { claudeMd: { text: o.claudeMd } } : {}),
    ...(want('git') && (o.raw.gitName || o.raw.gitEmail) ? { git: { name: o.raw.gitName ?? '', email: o.raw.gitEmail ?? '' } } : {}),
  };
}

/** The kit's report → one result per ticked part (a part the kit did not report failed, with why). Pure. */
/** `skipped`: parts the scan had nothing for (with why); `missing`: parts that could not be read (failed). */
export function resultsOf(parts: PartId[], report: unknown, missing: Partial<Record<PartId, string>>, skipped: Partial<Record<PartId, string>> = {}): PartResult[] {
  const got = (report && typeof report === 'object' && 'parts' in report ? (report as { parts: Record<string, { state?: unknown; detail?: unknown }> }).parts : {}) ?? {};
  return parts
    .filter((p) => p !== 'passwords' && IMPORTABLE.includes(p))
    .map((id) => {
      const r = got[id];
      if (r && (r.state === 'done' || r.state === 'skipped' || r.state === 'failed')) return { id, state: r.state, detail: String(r.detail ?? '').slice(0, 500) };
      if (skipped[id] !== undefined && missing[id] === undefined) return { id, state: 'skipped' as const, detail: skipped[id]! };
      return { id, state: 'failed' as const, detail: missing[id] ?? 'Not read from your computer' };
    });
}

/** The setup checklist's note after an import: "3 imported, 1 skipped". Pure. */
export function summaryOf(results: PartResult[]): string {
  const n = (s: PartResult['state']) => results.filter((r) => r.state === s).length;
  return [n('done') ? `${n('done')} imported` : '', n('skipped') ? `${n('skipped')} skipped` : '', n('failed') ? `${n('failed')} failed` : ''].filter(Boolean).join(', ') || 'Nothing to import';
}

// --- The kit on this server ---------------------------------------------------------------------------------------

type KitRunner = (person: string | null, args: string[], stdin: string) => Promise<unknown>;

/** Single user: this service's own user is the person; the kit of this checkout. */
const localKit: KitRunner = (_person, args, stdin) =>
  new Promise((resolve, reject) => {
    const bin = path.resolve(import.meta.dirname, '..', 'kit', 'bin', 'dreamshift');
    const child = spawn(process.execPath, [bin, ...args, '--json'], { stdio: ['pipe', 'pipe', 'pipe'], env: cleanEnv() });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), 180_000);
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (err = (err + d).slice(-4000)));
    child.on('error', (e) => (clearTimeout(timer), reject(e)));
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(out) as { ok?: boolean; error?: string };
        if (code !== 0) reject(new Error(j?.error ?? `taskdesk ${args[0]} failed (exit ${code})`));
        else resolve(j);
      } catch {
        reject(new Error(err.trim().split('\n').pop() || `taskdesk ${args[0]} failed (exit ${code})`));
      }
    });
    child.stdin.on('error', () => {}); // EPIPE when it exited first: never crash the service
    child.stdin.end(stdin);
  });

let kitRunner: KitRunner | null = null;
/** Tests: a fake kit. */
export const setKitRunner = (fn: KitRunner | null) => void (kitRunner = fn);

/** Runs `taskdesk <args> --json` as the person (several people: their Linux user through kit.ts; else locally). */
export async function runKitAs(person: string | null, args: string[], stdin: string): Promise<unknown> {
  if (kitRunner) return kitRunner(person, args, stdin);
  if (person) {
    const { getPerson } = await import('./people.ts');
    const { kitJson } = await import('./kit.ts');
    const p = getPerson(person);
    if (!p) throw new Error('You are not a person of this server.');
    return kitJson(p, args, { stdin, timeoutMs: 180_000 });
  }
  return localKit(person, args, stdin);
}
