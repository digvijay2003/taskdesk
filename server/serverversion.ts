// How far the code this service runs is behind the newest Dreamshift.
//
// The apps only load what the service serves (the desktop app is a shell around its URL), so a fresh app on an old
// server still shows the old UI. This finds that out and tells the person: the commit that runs (git of the running
// checkout, `/srv/taskdesk/app` or `~/.taskdesk/app`) against the newest commit of its GitHub repository (the
// checkout's own `origin`, so a fork compares against itself): the default branch on edge, on stable the newest
// vX.Y.Z tag, on beta the newest vX.Y.Z-beta.N or vX.Y.Z tag. GitHub's public API, at most twice an hour, without any name or host in the request.
// `TASKDESK_VERSION_CHECK=off` turns it off. GET /api/version and GET /api/server-update carry the result.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeData } from './datahome.ts';
import { STAR_REPO } from './githubstar.ts';
import type { Channel } from './serverupdate.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export type Running = { commit: string; at: number };
export type Behind = {
  /** Commits the newest version has that the running one lacks. */
  commits: number;
  /** Days between the running commit and the newest one. */
  days: number;
  /** The newest commit (short) or release tag compared against. */
  latest: string;
  /** Far enough behind to tell the person (`isStale`). */
  stale: boolean;
  checkedAt: number;
};
/**
 * `version`: the Dreamshift version this code is (package.json, X.Y.Z), the same name the desktop app, the iPhone and
 * Android show (docs/RELEASING.md, "Version names"); `commit` is the server's build, shown next to it.
 */
export type VersionInfo = { version?: string; commit?: string; at?: number; behind?: Behind };

const DAY = 86_400_000;

/**
 * "Clearly behind": many commits, or older than a week. A server on the update timer is minutes behind at most, so
 * this only fires for one without the timer, with automatic updates off, or with an update that keeps failing.
 */
export function isStale(commits: number, days: number): boolean {
  if (commits <= 0) return false;
  return commits >= 15 || days >= 7;
}

/** owner/repo of a GitHub remote URL (https or ssh), else null. */
export function repoOf(remote: string | null | undefined): string | null {
  const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec((remote ?? '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The newest vX.Y.Z of a tag list, else null. */
export function newestRelease(tags: string[]): string | null {
  let best: { tag: string; v: number[] } | null = null;
  for (const tag of tags) {
    const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
    if (!m) continue;
    const v = [Number(m[1]), Number(m[2]), Number(m[3])];
    const newer = !best || v[0] > best.v[0] || (v[0] === best.v[0] && (v[1] > best.v[1] || (v[1] === best.v[1] && v[2] > best.v[2])));
    if (newer) best = { tag, v };
  }
  return best?.tag ?? null;
}

/**
 * The newest tag the beta channel installs: vX.Y.Z-beta.N or vX.Y.Z, compared as versions (X.Y.Z is newer than every
 * X.Y.Z-beta.N; betas by their number). The same rule as td_newest_beta in scripts/update-channel.sh. Else null.
 */
export function betaChannelTag(tags: string[]): string | null {
  let best: { tag: string; v: number[] } | null = null;
  for (const tag of tags) {
    const m = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/.exec(tag);
    if (!m) continue;
    // A release sorts after its betas: [X, Y, Z, 1, 0] against [X, Y, Z, 0, N].
    const v = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : 0, m[4] === undefined ? 0 : Number(m[4])];
    const i = best ? v.findIndex((n, k) => n !== best!.v[k]) : 0;
    if (!best || (i >= 0 && v[i] > best.v[i])) best = { tag, v };
  }
  return best?.tag ?? null;
}

function git(...args: string[]): string | null {
  try {
    return execFileSync('git', ['-c', 'safe.directory=*', '-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim() || null;
  } catch {
    return null;
  }
}

let pkgCache: string | null | undefined;
/** package.json's version of the running checkout (read once: a new version restarts the service). */
export function pkgVersion(): string | null {
  if (pkgCache !== undefined) return pkgCache;
  try {
    const v = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    pkgCache = typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : null;
  } catch {
    pkgCache = null;
  }
  return pkgCache;
}

let runningCache: { at: number; value: Running | null } | undefined;
/**
 * The commit this service runs and its commit time, read again after a minute: an update without service code installs
 * a new commit and restarts nothing. While an install on this computer is unfinished (scripts/update-mac.sh) the copy
 * is already on the new commit and the old code still runs: the commit read before stays.
 */
export function running(now = Date.now()): Running | null {
  if (runningCache && (now - runningCache.at < 60_000 || existsSync(path.join(homeData(), 'update-unfinished')))) return runningCache.value;
  const out = git('log', '-1', '--format=%H %ct');
  const m = out ? /^([0-9a-f]{40}) (\d+)$/.exec(out) : null;
  runningCache = { at: now, value: m ? { commit: m[1], at: Number(m[2]) * 1000 } : null };
  return runningCache.value;
}

type Fetch = typeof fetch;
type Compare = { commits: number; latest: string; latestAt: number };

/** Asks GitHub how far `base` is behind `target` (a branch, tag or HEAD). Null when GitHub does not know it. */
export async function compareOnGitHub(repo: string, base: string, target: string, fetcher: Fetch = fetch): Promise<Compare | null> {
  const get = async (p: string) => {
    const res = await fetcher(`https://api.github.com/repos/${repo}${p}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'Dreamshift' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  };
  const head = (await get(`/commits/${encodeURIComponent(target)}`)) as { sha?: string; commit?: { committer?: { date?: string } } };
  const latestAt = Date.parse(head.commit?.committer?.date ?? '');
  if (!head.sha || !Number.isFinite(latestAt)) return null;
  const cmp = (await get(`/compare/${base}...${head.sha}?per_page=1`)) as { ahead_by?: number };
  if (typeof cmp.ahead_by !== 'number') return null;
  return { commits: cmp.ahead_by, latest: /^v\d/.test(target) ? target : head.sha.slice(0, 7), latestAt };
}

/** The tag list of a repository (one page, newest first as GitHub sorts them). */
async function tagsOf(repo: string, fetcher: Fetch): Promise<string[]> {
  const res = await fetcher(`https://api.github.com/repos/${repo}/tags?per_page=100`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Dreamshift' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return ((await res.json()) as { name?: string }[]).map((t) => t.name ?? '');
}

/** One check: how far `run` is behind the newest version of its channel. Null when there is nothing to compare. */
export async function checkBehind(run: Running, repo: string, channel: Channel | undefined, fetcher: Fetch = fetch, now = Date.now()): Promise<Behind | null> {
  let target = 'HEAD';
  if (channel === 'stable' || channel === 'beta') {
    const tags = await tagsOf(repo, fetcher);
    const tag = channel === 'beta' ? betaChannelTag(tags) : newestRelease(tags);
    if (!tag) return null; // no release yet: the channel stays where it is
    target = tag;
  }
  const c = await compareOnGitHub(repo, run.commit, target, fetcher);
  if (!c) return null;
  const days = Math.max(0, Math.floor((c.latestAt - run.at) / DAY));
  return { commits: c.commits, days, latest: c.latest, stale: isStale(c.commits, days), checkedAt: now };
}

const EVERY = 30 * 60_000;
let last: { key: string; at: number; behind: Behind | null } | null = null;
let inFlight: Promise<void> | null = null;

/**
 * The version that runs and, from the last check, how far it is behind. Never waits for GitHub: a due check runs in
 * the background and the next call has it.
 */
export function versionInfo(channel?: Channel): VersionInfo {
  const run = running();
  const version = pkgVersion();
  if (!run) return version ? { version } : {};
  const out: VersionInfo = { ...(version ? { version } : {}), commit: run.commit.slice(0, 12), at: run.at };
  if (process.env.TASKDESK_VERSION_CHECK === 'off') return out;
  const key = `${run.commit}:${channel ?? ''}`;
  if (last?.key === key && last.behind) out.behind = last.behind;
  if ((!last || last.key !== key || Date.now() - last.at > EVERY) && !inFlight) {
    const repo = repoOf(git('remote', 'get-url', 'origin')) ?? STAR_REPO;
    const at = Date.now();
    inFlight = checkBehind(run, repo, channel)
      .then((behind) => {
        last = { key, at, behind };
      })
      .catch(() => {
        // offline or rate-limited: keep what we had, try again later
        last = { key, at, behind: last?.key === key ? last.behind : null };
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return out;
}

/** Waits for a running check (tests, and the first GET right after a start). */
export async function versionSettled(): Promise<void> {
  await inFlight;
}
