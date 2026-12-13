// Folder "auto": Taskdesk picks the folder of a new task from the prompt, or makes a new project folder.
// The pure parts (the facts for the model, reading its answer, the name of a new folder) are tested in folderpick.test.ts.
import fs from 'node:fs';
import path from 'node:path';
import { spellLetters } from '../kit/lib/letters.mjs';
import { readTextSafe } from './safefile.ts';
import { execFile } from 'node:child_process';

export const AUTO_FOLDER = 'auto';

export type Candidate = { path: string; recent: boolean; about?: string; titles?: string[] };
export type FolderChoice = { cwd: string; reason: string; create?: boolean };

/** The folders of a person's recent tasks, newest first, each once. A folder of a task that ran on this machine
 *  (no place) and no longer exists is left out; folders of tasks on other places cannot be checked here and stay. */
export function recentFolders(tasks: { cwd: string; place?: string; updatedAt: number }[], exists: (p: string) => boolean = fs.existsSync): string[] {
  const sorted = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt);
  return [...new Set(sorted.filter((t) => t.place || exists(t.cwd)).map((t) => t.cwd))];
}

/** Where new project folders go: ~/Source when it exists, else the home folder. */
export function projectsRoot(home: string, exists: (p: string) => boolean = fs.existsSync): string {
  const src = path.join(home, 'Source');
  return exists(src) ? src : home;
}

/** README lines that say nothing about the project: template text, start commands, local URLs. */
const NOISE = /welcome to your|https?:\/\/|lovable project|getting started|localhost|\s-{1,2}[a-z]|^(npm|pnpm|yarn|bundle|rails|foreman|docker|cd|git) /i;

/** One line about a repo: the description in package.json, else the first plain line of its README. The service reads
 *  these files itself, so only a file that really is in `dir` and belongs to the folder's owner counts (`readTextSafe`):
 *  a README that links to another file (a secret of the server, another person's file) says nothing about the repo. */
export function aboutFolder(dir: string): string | undefined {
  let real: string;
  let uid: number;
  try {
    real = fs.realpathSync(dir);
    uid = fs.statSync(real).uid;
  } catch {
    return undefined;
  }
  const read = (f: string) => readTextSafe(path.join(real, f), { roots: [real], uid, maxBytes: ABOUT_MAX });
  try {
    const d = JSON.parse(read('package.json') ?? '').description;
    if (typeof d === 'string' && d.trim()) return d.trim().slice(0, 160);
  } catch {
    // no package.json
  }
  for (const f of ['README.md', 'readme.md', 'README', 'CLAUDE.md']) {
    const text = read(f);
    if (text === null) continue;
    const line = text
      .split('\n')
      .map((l) => l.replace(/[#>*`_[\]]/g, '').trim())
      .find((l) => l.length > 20 && !/^(!|<|http|\$)/.test(l) && !NOISE.test(l));
    if (line) return line.slice(0, 160);
  }
  return undefined;
}

/** Larger package.json or README files are not read for the folder's line. */
const ABOUT_MAX = 1_000_000;

/** A short folder name from what the model said: lowercase letters, digits and dashes. */
export function slug(name: string): string {
  return spellLetters(name)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** A path for a new folder in root that does not exist yet (name, name-2, name-3, …). */
export function freePath(root: string, name: string, exists: (p: string) => boolean = fs.existsSync): string {
  const base = slug(name) || 'new-project';
  for (let i = 1; ; i++) {
    const p = path.join(root, i === 1 ? base : `${base}-${i}`);
    if (!exists(p)) return p;
  }
}

export function rules(name: string, root: string): string {
  return `You pick the working folder for a new task of a coding agent. ${name} wrote the task.
Rules:
- When the task is about one of the listed folders (it names the project, repo, product, company or a file in it, or it goes on with one of its recent tasks), pick that folder.
- When the task is about several projects or about no project (an email, research, a document, a question, the machine itself), pick the root folder ${root}.
- Only when the task clearly starts a new project that none of the folders holds, make a new folder: give a short name (1-3 words, English, kebab-case).
Reply with JSON only: {"folder": "<one of the listed paths>", "reason": "<max 10 words>"} or {"new": "<name>", "reason": "<max 10 words>"}.`;
}

export function facts(candidates: Candidate[], root: string): string {
  const lines = candidates.map((c) => {
    const extra = [c.about ? `about: ${c.about}` : '', c.titles?.length ? `recent tasks: ${c.titles.map((t) => `"${t}"`).join(', ')}` : ''].filter(Boolean).join('; ');
    return `- ${c.path}${extra ? ` (${extra})` : ''}`;
  });
  return `Root folder: ${root}\nFolders:\n${lines.join('\n')}`;
}

/** Reads the model's answer. Unknown paths and empty answers give null (the caller falls back). */
export function readChoice(out: string, candidates: Candidate[], root: string, exists: (p: string) => boolean = fs.existsSync): FolderChoice | null {
  let j: { folder?: unknown; new?: unknown; reason?: unknown };
  try {
    j = JSON.parse(/\{[\s\S]*\}/.exec(out)?.[0] ?? '');
  } catch {
    return null;
  }
  const reason = String(j.reason ?? '').trim().replace(/\.$/, '').slice(0, 120) || 'best fit';
  if (typeof j.folder === 'string') {
    const want = j.folder.trim().replace(/\/+$/, '');
    if (want === root.replace(/\/+$/, '')) return { cwd: root, reason };
    const hit = candidates.find((c) => c.path === want);
    return hit ? { cwd: hit.path, reason } : null;
  }
  if (typeof j.new === 'string' && slug(j.new)) return { cwd: freePath(root, j.new, exists), reason, create: true };
  return null;
}

/** Makes a new folder as a git repository. `asPerson`: runs git as the task's owner (multiplayer). */
export function makeRepo(dir: string, asPerson?: (argv: string[]) => Promise<boolean>): Promise<boolean> {
  if (asPerson) return asPerson(['init', '-q', dir]);
  return new Promise((resolve) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      return resolve(false);
    }
    execFile('git', ['init', '-q', dir], { timeout: 10_000 }, () => resolve(fs.existsSync(dir)));
  });
}

/** `p`, or `fallback` when it takes longer than `ms`. */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** Folders that are never worth referencing: tool output, caches, dependencies. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', '__pycache__', 'venv', 'DerivedData', 'Pods', 'tmp']);

/** The subfolders of `dir` for the reply box's folder picker (Chat.tsx `FolderRefPicker`): paths relative to `dir`,
 *  breadth first (shallow folders first), at most `depth` levels and `max` folders; hidden folders and the ones in
 *  SKIP_DIRS are left out. */
export function subfolders(dir: string, depth = 4, max = 1500): string[] {
  const out: string[] = [];
  let level = [''];
  for (let d = 0; d < depth && level.length && out.length < max; d++) {
    const next: string[] = [];
    for (const rel of level) {
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
        const p = rel ? `${rel}/${e.name}` : e.name;
        out.push(p);
        next.push(p);
        if (out.length >= max) return out;
      }
    }
    level = next;
  }
  return out;
}
