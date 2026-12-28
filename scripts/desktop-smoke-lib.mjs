// Pure helpers for the three-OS desktop smoke test (scripts/desktop-smoke.mjs, .github/workflows/desktop-smoke.yml).
// Tested by scripts/desktop-smoke.test.mjs.

import { DOWNLOAD_NAMES } from './desktop-files.mjs';

const DESKTOP_TAG_RE = /^desktop-v(\d+\.\d+\.\d+)$/;
const POINTER_RE = /<!--\s*desktop:\s*(desktop-v\d+\.\d+\.\d+)\s*-->/;
const TITLE_RE = /^Dreamshift desktop (\d+\.\d+\.\d+)(?:\s*\(build\s+(\d+)\))?$/;
const RELEASE_TAG_RE = /^v(\d+\.\d+\.\d+)(-beta\.\d+)?$/;
const SHOWN_RE = /(\d+\.\d+\.\d+)(?:-beta\.\d+)?\s*\(build\s+\d+\)/;
export const EDGE_TAG = 'desktop-edge';
const SMOKE_OK_RE = /^\[smoke\] ok:\s*([^,]+),\s*([^,]+),\s*page drawn \((\d+) chars,\s*([^,]+),\s*"([^"]*)"\)(?:,\s*version "([^"]*)")?\s*$/;

/** Parses a dotted numeric version ("0.4.118") into a tuple of integers, or null. */
export function parseVersionTuple(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Numeric comparator for dotted X.Y.Z versions. */
export function compareVersions(a, b) {
  const ta = parseVersionTuple(a);
  const tb = parseVersionTuple(b);
  if (!ta || !tb) return String(a || '').localeCompare(String(b || ''));
  for (let i = 0; i < 3; i++) {
    if (ta[i] !== tb[i]) return ta[i] - tb[i];
  }
  return 0;
}

/** Extracts the desktop-vX.Y.Z tag from a pointer release body (desktop-beta / desktop-stable). */
export function parsePointerTag(body) {
  const m = POINTER_RE.exec(String(body || ''));
  return m ? m[1] : null;
}

/** Normalizes Node's os.arch() to the release asset architecture name for the given platform. */
export function releaseArch(platform, arch) {
  if (platform === 'darwin') return arch === 'arm64' ? 'arm64' : 'x64';
  if (platform === 'linux') return arch === 'arm64' || arch === 'aarch64' ? 'aarch64' : 'x86_64';
  return 'x64';
}

/**
 * Where a desktop build's files are (docs/RELEASING.md, "The desktop app"). Builds themselves are git tags
 * desktop-v<version> without a release; their files are on:
 *   - the rolling pre-release desktop-edge (kind "edge"),
 *   - the service releases vX.Y.Z-beta.N ("beta") and vX.Y.Z ("stable"),
 * each naming its build in the body (<!-- desktop: desktop-v<version> -->, electron/updater.cjs buildOf). Releases
 * desktop-v<version> from before carry their own build's files ("legacy"; pre-releases among them are not builds). A
 * bridge release (desktop-v<version> marked <!-- bridge -->, desktop-channel.yml) is such a release of a new build: its
 * app reads the v… releases, so it is kind "bridge" (an app installed from it updates like a new one).
 * The pointers desktop-beta / desktop-stable / desktop hold fixed-name copies and are never a source here.
 * Returns { tag (the release to download from), technical, version, build, label, assets, kind } or null.
 */
export function parseReleaseInfo(release) {
  if (!release || typeof release.tag_name !== 'string' || release.draft) return null;
  const tag = release.tag_name;
  const assets = Array.isArray(release.assets) ? release.assets.map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean) : [];
  const tm = DESKTOP_TAG_RE.exec(tag);
  if (tm) {
    if (release.prerelease) return null;
    const technical = tm[1];
    const nm = TITLE_RE.exec(String(release.name || '').trim());
    const version = nm ? nm[1] : technical;
    const build = nm && nm[2] !== undefined ? Number(nm[2]) : null;
    // A bridge's title names no shown version ("Dreamshift desktop bridge (0.5.225)"): its app shows the beta's or
    // stable's name, so there is no label to compare (verifySmokeResult skips it).
    const label = !nm ? null : build === null ? version : `${version} (build ${build})`;
    return { tag, technical, version, build, label, assets, kind: /<!--\s*bridge\s*-->/.test(String(release.body || '')) ? 'bridge' : 'legacy' };
  }
  const rt = RELEASE_TAG_RE.exec(tag);
  if (tag !== EDGE_TAG && !rt) return null;
  const named = parsePointerTag(release.body);
  if (!named) return null;
  const technical = named.slice('desktop-v'.length);
  // "Dreamshift edge 0.5.0 (build 210)"; a v… release says its version in its tag.
  const shown = SHOWN_RE.exec(String(release.name || ''));
  const version = shown ? shown[1] : rt ? rt[1] : null;
  const build = version ? parseVersionTuple(technical)[2] : null;
  return {
    tag,
    technical,
    version: version ?? technical,
    build,
    label: version ? `${version} (build ${build})` : technical,
    assets,
    kind: tag === EDGE_TAG ? 'edge' : rt[2] ? 'beta' : 'stable',
  };
}

/**
 * The file a person downloads for this platform and arch: `old` is the name the updaters and install checks use,
 * `name` its Dreamshift-named copy (scripts/desktop-files.mjs DOWNLOAD_NAMES, the name the website and README link).
 * The smoke checks that the target release carries `name` and that it is the same file as `old`.
 */
export function personDownload(platform, arch) {
  const a = releaseArch(platform, arch);
  const old = platform === 'darwin' ? `Taskdesk-${a}.dmg` : platform === 'win32' ? 'TaskdeskSetup.exe' : platform === 'linux' ? `Taskdesk-${a}.AppImage` : null;
  if (!old || !DOWNLOAD_NAMES[old]) return null;
  return { old, name: DOWNLOAD_NAMES[old] };
}

/** Returns true when the release carries the required downloadable/update assets for this platform and arch. */
export function hasPlatformAssets(release, platform, arch) {
  const info = release && Array.isArray(release.assets) && typeof release.technical === 'string' ? release : parseReleaseInfo(release);
  if (!info) return false;
  const names = new Set(info.assets);
  const a = releaseArch(platform, arch);
  if (platform === 'darwin') {
    return names.has(`Taskdesk-${a}.dmg`) && names.has(`Taskdesk-darwin-${a}.zip`) && names.has(`RELEASES-darwin-${a}.json`);
  }
  if (platform === 'win32') {
    return names.has('TaskdeskSetup.exe') && names.has('RELEASES') && info.assets.some((n) => n === `taskdesk-${info.technical}-full.nupkg`);
  }
  if (platform === 'linux') {
    return names.has(`Taskdesk-${a}.AppImage`) && names.has('SHA256SUMS');
  }
  return false;
}

/** A desktop-v<version> release of its own (from before, or a bridge). */
const ownRelease = (r) => r.kind === 'legacy' || r.kind === 'bridge';

/** The kinds of release a channel's build comes from (electron/updater.cjs releaseSource). */
const CHANNEL_KINDS = { edge: ['edge'], beta: ['beta', 'stable'], stable: ['stable'] };

/**
 * Selects { target, previous } for a platform+arch from a list of GitHub releases (parseReleaseInfo), counting only
 * releases with this platform's files.
 *   target: `targetTag` when given (a release tag, or a build desktop-v<version>: the release carrying it, a v… or
 *   desktop-edge before one from before); else the channel's newest build: edge desktop-edge, beta the newest
 *   vX.Y.Z-beta.N or vX.Y.Z, stable the newest vX.Y.Z. Before the first such release (the switch): the build the old
 *   pointer names (`pointerTag`, desktop-beta / desktop-stable), or for edge the newest desktop-v release.
 *   previous: the newest release with an older build, from the channel's own kinds first, else any (one from before
 *   included), so the update runs from a build a person on that channel had.
 */
export function selectReleasePair(releases, { platform, arch, channel = 'beta', targetTag = '', pointerTag = '' }) {
  const eligible = (releases || [])
    .map(parseReleaseInfo)
    .filter((r) => r && hasPlatformAssets(r, platform, arch))
    // Oldest first; of one build, a release from before ahead of the new ones, so the newest pick is a new one.
    .sort((a, b) => compareVersions(a.technical, b.technical) || (ownRelease(a) ? -1 : 0) - (ownRelease(b) ? -1 : 0));
  const where = `${platform}/${releaseArch(platform, arch)}`;
  if (!eligible.length) throw new Error(`No published desktop releases with ${where} assets found.`);
  const newest = (list) => (list.length ? list[list.length - 1] : null);
  const kinds = CHANNEL_KINDS[channel];
  if (!kinds) throw new Error(`Unknown channel ${channel}.`);

  let target;
  if (targetTag) {
    const build = DESKTOP_TAG_RE.exec(targetTag)?.[1];
    target = eligible.find((r) => r.tag === targetTag) || (build ? newest(eligible.filter((r) => r.technical === build)) : null);
    if (!target) throw new Error(`Release ${targetTag} does not exist or has no ${where} assets.`);
  } else {
    target = newest(eligible.filter((r) => kinds.includes(r.kind)));
    if (!target && channel !== 'edge' && pointerTag) target = eligible.find((r) => r.tag === pointerTag) || null;
    if (!target && channel === 'edge') target = newest(eligible.filter(ownRelease));
    if (!target) throw new Error(`No ${channel} build with ${where} assets found${pointerTag ? ` (the pointer names ${pointerTag})` : ''}.`);
  }

  const older = eligible.filter((r) => compareVersions(r.technical, target.technical) < 0);
  const previous = newest(older.filter((r) => kinds.includes(r.kind))) || newest(older);
  return { target, previous };
}

/** Parses the `[smoke] ok: ...` line printed by electron/main.cjs in TASKDESK_SMOKE=1 mode. */
export function parseSmokeOutput(output) {
  const lines = String(output || '').split(/\r?\n/);
  for (const line of lines) {
    const m = SMOKE_OK_RE.exec(line.trim());
    if (m) {
      return {
        platform: m[1],
        technical: m[2],
        chars: Number(m[3]),
        mode: m[4],
        title: m[5],
        shown: m[6] || null,
      };
    }
  }
  return null;
}

/** Validates parsed smoke output against the expected platform, technical version, service mode, and optional shown label. */
export function verifySmokeResult(parsed, { platform, technical, label }) {
  const errors = [];
  if (!parsed) return ['missing "[smoke] ok:" line'];
  if (parsed.platform !== platform) errors.push(`platform "${parsed.platform}" !== "${platform}"`);
  if (parsed.technical !== technical) errors.push(`technical version "${parsed.technical}" !== "${technical}"`);
  if (!parsed.chars || parsed.chars <= 0) errors.push(`page drew ${parsed.chars} chars`);
  if (!parsed.mode.startsWith('service')) errors.push(`expected service page, got "${parsed.mode}"`);
  if (parsed.shown && label && parsed.shown !== label) {
    errors.push(`shown version "${parsed.shown}" !== "${label}"`);
  }
  return errors;
}

/** Verifies an installed app's package.json matches the expected release version and build. */
export function verifyPackageVersion(pkg, { technical, version, build }) {
  const errors = [];
  if (!pkg || typeof pkg !== 'object') return ['missing app package.json'];
  if (technical && pkg.version !== technical) {
    errors.push(`package.json version "${pkg.version}" !== "${technical}"`);
  }
  const t = pkg.taskdesk && typeof pkg.taskdesk === 'object' ? pkg.taskdesk : null;
  if (build !== null && build !== undefined) {
    if (!t) {
      errors.push('package.json missing taskdesk version metadata');
    } else {
      if (version && String(t.version) !== String(version)) {
        errors.push(`taskdesk.version "${t.version}" !== "${version}"`);
      }
      if (Number(t.build) !== Number(build)) {
        errors.push(`taskdesk.build "${t.build}" !== "${build}"`);
      }
    }
  }
  return errors;
}
