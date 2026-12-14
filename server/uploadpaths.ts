import path from 'node:path';
import { createHash } from 'node:crypto';

/**
 * The upload paths a message names. File names may hold spaces ("Bildschirmfoto 2026-11-20 um 10.51.22.png"), so a
 * path is not cut at the first space: from each start of `root`, the longest stretch up to the end of its line that
 * names an existing file wins (cut back at spaces and quotes/brackets until one does). A candidate the file system
 * refuses to look at (a name over 255 bytes: ENAMETOOLONG; a path through a file: ENOTDIR) is no file, so a long
 * sentence after a path never ends the turn.
 */
export function uploadPaths(message: string, root: string, isFile: (p: string) => boolean): string[] {
  const found = new Set<string>();
  for (let at = message.indexOf(root); at >= 0; at = message.indexOf(root, at + 1)) {
    const line = message.slice(at).split('\n', 1)[0].trimEnd();
    // Candidate ends: the whole line, then every spot before a space or a closing quote/bracket, longest first.
    const ends = [line.length];
    for (let i = line.length - 1; i > root.length; i--) if (/[\s'"`)<>\]]/.test(line[i])) ends.push(i);
    for (const end of ends) {
      const p = line.slice(0, end).replace(/[\s'"`)<>\].,;:]+$/, '');
      if (p.length > root.length && fileOrNot(isFile, p)) {
        found.add(p);
        break;
      }
    }
  }
  return [...found];
}

function fileOrNot(isFile: (p: string) => boolean, p: string): boolean {
  try {
    return isFile(p);
  } catch {
    return false;
  }
}

/** The source fingerprint keeps names distinct after character replacement or truncation. */
export function uploadCopyName(real: string): string {
  const id = createHash('sha256').update(real).digest('hex').slice(0, 16);
  const name = `${path.basename(path.dirname(real))}-${path.basename(real)}`.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${id}-${name.slice(-183)}`;
}

/**
 * The browser profile a server-browser download belongs to: `<root><profile>/<file>` (browserdownloads.ts saves one
 * folder per profile; in multiplayer the profile is the person's id), else null. `real` and `root` are resolved paths;
 * a deeper path, a folder itself or anything outside root is no download.
 */
export function downloadProfile(real: string, root: string): string | null {
  if (!real.startsWith(root)) return null;
  const parts = real.slice(root.length).split(path.sep);
  return parts.length === 2 && parts[0] && parts[1] ? parts[0] : null;
}
