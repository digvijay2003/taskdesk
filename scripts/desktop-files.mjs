#!/usr/bin/env node
// The files of a desktop build and where they go (docs/RELEASING.md, "The desktop app"). There is no GitHub release
// per build: desktop-release.yml tags each build desktop-v<version> (an annotated tag whose message names the run,
// the fingerprint and whether the macOS files are there), keeps its files as the run's artifact `desktop-build`, and
// puts them on the one rolling pre-release `desktop-edge`. promote.yml puts the build of the promoted commit on the
// service's own release (vX.Y.Z-beta.N, vX.Y.Z) through desktop-channel.yml. Every release that carries a build names
// it in its body (<!-- desktop: desktop-v<version> -->), which the installed apps read (electron/updater.cjs).
//
//   node scripts/desktop-files.mjs info --tag desktop-vX.Y.Z           what a build tag says, as JSON
//   node scripts/desktop-files.mjs newest [--minor X.Y]                the newest build tag (of one minor)
//   node scripts/desktop-files.mjs fetch --tag desktop-vX.Y.Z --out <dir>   its files (the artifact, else a release of it)
//   node scripts/desktop-files.mjs put --release <tag> --tag desktop-vX.Y.Z --dir <dir> [--replace]
//        the files onto a release, with the macOS update feeds made for that release, then the body's build line
//
// The macOS update feeds (RELEASES-darwin-<arch>.json, Squirrel.Mac's JSON) hold the address of their zip, so they
// are made here for each release that gets the files, never kept with the build, and are not in SHA256SUMS.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { macFeed } from './mac-sign.mjs';

export const REPO = process.env.GITHUB_REPOSITORY || 'taskdeskdev/taskdesk';
export const TAG = /^desktop-v(\d+)\.(\d+)\.(\d+)$/;
export const EDGE = 'desktop-edge';
export const ARTIFACT = 'desktop-build';
// The bridge for apps from before the v… releases carried the desktop files (they read desktop-v<version> releases
// and the pointer releases desktop-beta / desktop-stable; electron/updater.cjs LEGACY_UNTIL, the same date). Until
// then desktop-channel.yml keeps one release desktop-v<version> (the bridge) and the pointers' build lines. After it:
// remove the bridge and pointer steps of desktop-channel.yml and this constant.
export const LEGACY_UNTIL = '2027-03-31';

// The files of one build, by platform. The macOS feeds are made per release (feedsFor), not listed here.
export const WINDOWS = ['TaskdeskSetup.exe', 'Taskdesk-win32-x64.zip', 'RELEASES'];
export const LINUX = ['Taskdesk-x86_64.AppImage', 'Taskdesk-aarch64.AppImage', 'taskdesk_amd64.deb', 'taskdesk_arm64.deb', 'taskdesk-x86_64.rpm', 'taskdesk-aarch64.rpm'];
export const MAC = ['Taskdesk-arm64.dmg', 'Taskdesk-x64.dmg', 'Taskdesk-darwin-arm64.zip', 'Taskdesk-darwin-x64.zip'];
// Until 2026-12-20 (LEGACY_UNIVERSAL_UNTIL in mac-sign.mjs) a build also has the universal zip for apps from before.
export const MAC_ZIPS = { 'Taskdesk-darwin-arm64.zip': 'RELEASES-darwin-arm64.json', 'Taskdesk-darwin-x64.zip': 'RELEASES-darwin-x64.json', 'Taskdesk-darwin-universal.zip': 'RELEASES.json' };

/** "desktop-v0.5.200" → "0.5.200", else null. */
export const versionOf = (tag) => (TAG.exec(String(tag || '')) ? String(tag).slice('desktop-v'.length) : null);

const nums = (v) => v.split('.').map(Number);
/** Whether version a is newer than b (X.Y.Z). */
export function newer(a, b) {
  const x = nums(a);
  const y = nums(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The newest build tag among `names` (of minor "X.Y" when given), else null. */
export function newestTag(names, minor = null) {
  let best = null;
  for (const n of names) {
    const v = versionOf(n);
    if (!v || (minor && !v.startsWith(`${minor}.`))) continue;
    if (!best || newer(v, versionOf(best))) best = n;
  }
  return best;
}

/** The message of a build's annotated tag (desktop-release.yml): what a person reads and what the scripts read. */
export function tagMessage({ shown, commit, run, fingerprint, mac, branch = '' }) {
  return [`Dreamshift desktop ${shown}`, '', `Commit: ${commit}`, `Run: ${run}`, `Fingerprint: ${fingerprint}`, `macOS: ${mac ? 'yes' : 'no'}`, ...(branch ? [`Branch: ${branch}`] : [])].join('\n') + '\n';
}

/**
 * What a build says about itself: { tag, version, shown, commit, run, fingerprint, mac, branch }. From its tag's
 * message, else (the builds from before, which had a release of their own) from that release's title, notes and files.
 */
export function parseInfo(tag, { message = '', release = null } = {}) {
  const line = (text, key) => new RegExp(`^${key}: ?\`?([^\`\\n]*)\`?`, 'm').exec(text)?.[1]?.trim() || null;
  const version = versionOf(tag);
  if (/^Run: \d+/m.test(message)) {
    return {
      tag,
      version,
      shown: /^Dreamshift desktop (.+)$/m.exec(message)?.[1] || version,
      commit: line(message, 'Commit'),
      run: Number(line(message, 'Run')),
      fingerprint: line(message, 'Fingerprint'),
      mac: line(message, 'macOS') === 'yes',
      branch: line(message, 'Branch'),
      release: false,
    };
  }
  if (!release) return null;
  const body = String(release.body || '');
  const names = (release.assets || []).map((a) => a.name ?? a);
  return {
    tag,
    version,
    shown: /^Dreamshift desktop (.+)$/.exec(String(release.name || ''))?.[1] || version,
    commit: line(body, 'Commit'),
    run: null,
    fingerprint: line(body, 'Fingerprint'),
    mac: names.some((n) => /\.dmg$/.test(n)),
    branch: line(body, 'Branch'),
    release: true,
  };
}

/** The body of a release with its build line set to `tag` (one line, replaced when there is one). */
export function withBuildLine(body, tag) {
  const line = `<!-- desktop: ${tag} -->`;
  const text = String(body || '');
  if (/<!--\s*desktop:\s*desktop-v[\d.]+\s*-->/.test(text)) return text.replace(/<!--\s*desktop:\s*desktop-v[\d.]+\s*-->/, line);
  return `${text.replace(/\s+$/, '')}\n\n${line}\n`;
}

/** The macOS feeds for a release: { name: json } for each Mac zip among `files`, pointing into `base`. */
export function feedsFor(files, { base, version, date = new Date() }) {
  const out = {};
  for (const [zip, feed] of Object.entries(MAC_ZIPS)) {
    if (files.includes(zip)) out[feed] = `${JSON.stringify(macFeed({ version, url: `${base.replace(/\/$/, '')}/${zip}`, date }), null, 2)}\n`;
  }
  return out;
}

/**
 * The order files go onto a release so an app never reads a half-done one: the big files first, then the checksums
 * and the Windows package's list (RELEASES names the new .nupkg, which is there by then), the macOS feeds last. The
 * body's build line is set after all of them (`put`), and the apps take nothing newer before it.
 */
export function uploadOrder(files) {
  const rank = (f) => (/^RELEASES.*\.json$/.test(f) ? 3 : f === 'RELEASES' ? 2 : /^SHA256SUMS/.test(f) ? 1 : 0);
  return [...files].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** The files of a build that are missing in `have` (the macOS ones only when `mac`). */
export function missing(have, { mac }) {
  const want = [...WINDOWS, ...LINUX, 'SHA256SUMS', ...(mac ? MAC : [])];
  const nupkg = have.some((f) => /-full\.nupkg$/.test(f)) ? [] : ['taskdesk-<version>-full.nupkg'];
  return [...want.filter((f) => !have.includes(f)), ...nupkg];
}

// ---- GitHub (gh) --------------------------------------------------------------------------------------------------

function gh(args, { json = false, input } = {}) {
  const out = execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 64 << 20 });
  return json ? JSON.parse(out || 'null') : out;
}
const ghOk = (args) => {
  try {
    return gh(args, { json: true });
  } catch {
    return null;
  }
};

/** Every build tag of the repository (git tags desktop-v*). */
export function buildTags(repo = REPO) {
  const refs = ghOk(['api', '--paginate', `repos/${repo}/git/matching-refs/tags/desktop-v`]) || [];
  return refs.map((r) => r.ref.replace('refs/tags/', '')).filter((t) => TAG.test(t));
}

/** What a build tag says (parseInfo), read from GitHub; null when the tag is unknown. */
export function info(tag, repo = REPO) {
  const ref = ghOk(['api', `repos/${repo}/git/ref/tags/${tag}`]);
  if (!ref) return null;
  const message = ref.object.type === 'tag' ? ghOk(['api', `repos/${repo}/git/tags/${ref.object.sha}`])?.message || '' : '';
  const release = /^Run: \d+/m.test(message) ? null : ghOk(['api', `repos/${repo}/releases/tags/${tag}`]);
  const i = parseInfo(tag, { message, release });
  if (i && !i.commit) i.commit = ref.object.type === 'commit' ? ref.object.sha : ghOk(['api', `repos/${repo}/git/tags/${ref.object.sha}`])?.object?.sha || null;
  return i;
}

/** The build's files into `out`: the run's artifact, else (a build from before) its own release; checked against SHA256SUMS. */
export function fetchFiles(tag, out, repo = REPO) {
  const i = info(tag, repo);
  if (!i) throw new Error(`${tag} is no desktop build tag of ${repo}.`);
  fs.mkdirSync(out, { recursive: true });
  if (i.run) {
    try {
      gh(['run', 'download', String(i.run), '-R', repo, '-n', ARTIFACT, '-D', out]);
    } catch {
      throw new Error(`The files of ${tag} (run ${i.run}, artifact ${ARTIFACT}) are gone: GitHub keeps them 90 days. Promote a newer build.`);
    }
  } else {
    gh(['release', 'download', tag, '-R', repo, '-D', out, '--pattern', 'Dreamshift*', '--pattern', 'taskdesk*', '--pattern', 'SHA256SUMS*', '--pattern', 'RELEASES']);
  }
  // Feeds of an old release point into that release; they are made again for wherever the files go.
  for (const f of fs.readdirSync(out)) if (/^RELEASES.*\.json$/.test(f)) fs.rmSync(path.join(out, f));
  execFileSync('sha256sum', ['-c', 'SHA256SUMS', '--ignore-missing', '--strict', '--quiet'], { cwd: out, stdio: 'inherit' });
  const gone = missing(fs.readdirSync(out), { mac: i.mac });
  if (gone.length) throw new Error(`${tag} lacks ${gone.join(', ')}.`);
  return i;
}

/**
 * The files of `dir` onto `release` (uploadOrder; macOS feeds made for that release), then its body's build line.
 * `replace`: files of another build already there go (the rolling desktop-edge: older .nupkg files).
 */
/** The files of a rolling release that are not the new build's (`now`), except the logins helper zips. */
export function stale(have, now) {
  return have.filter((name) => !now.has(name) && !/^TaskdeskLogins-.*\.zip$/.test(name));
}

export function put({ release, tag, dir, replace = false, repo = REPO }) {
  const version = versionOf(tag);
  if (!version) throw new Error(`${tag} is no desktop build tag.`);
  const files = fs.readdirSync(dir).filter((f) => !/^RELEASES.*\.json$/.test(f) && fs.statSync(path.join(dir, f)).isFile());
  const feeds = feedsFor(files, { base: `https://github.com/${repo}/releases/download/${release}`, version });
  for (const [name, json] of Object.entries(feeds)) fs.writeFileSync(path.join(dir, name), json);
  const order = uploadOrder([...files, ...Object.keys(feeds)]);
  for (const f of order) gh(['release', 'upload', release, '-R', repo, '--clobber', path.join(dir, f)]);
  if (replace) {
    // The rolling release holds one build: every file the new build does not have goes (a macOS zip and feed of an
    // earlier build when this build's macOS job failed, an old .nupkg), before the build line names the new build.
    // The logins helper zips stay: each names its helper source, and a checkout asks for its own (scripts/install.sh).
    const now = new Set(order);
    const have = gh(['release', 'view', release, '-R', repo, '--json', 'assets'], { json: true }).assets.map((a) => a.name);
    for (const old of stale(have, now)) gh(['release', 'delete-asset', release, old, '-R', repo, '--yes']);
  }
  const body = gh(['release', 'view', release, '-R', repo, '--json', 'body', '--jq', '.body']);
  gh(['release', 'edit', release, '-R', repo, '--notes-file', '-'], { input: withBuildLine(body, tag) });
  return order;
}

// ---- command line -------------------------------------------------------------------------------------------------

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (name) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest[i + 1] : null;
  };
  try {
    if (cmd === 'info') console.log(JSON.stringify(info(opt('tag'))));
    else if (cmd === 'newest') console.log(newestTag(buildTags(), opt('minor')) || '');
    else if (cmd === 'fetch') console.log(JSON.stringify(fetchFiles(opt('tag'), opt('out'))));
    else if (cmd === 'put') console.log(put({ release: opt('release'), tag: opt('tag'), dir: opt('dir'), replace: rest.includes('--replace') }).join('\n'));
    else throw new Error('usage: desktop-files.mjs info|newest|fetch|put (see the head of the file)');
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
