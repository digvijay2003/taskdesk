// Pure helpers for the three-OS desktop smoke test (scripts/desktop-smoke.mjs, .github/workflows/desktop-smoke.yml).
// Tested by scripts/desktop-smoke.test.mjs.

const DESKTOP_TAG_RE = /^desktop-v(\d+\.\d+\.\d+)$/;
const POINTER_RE = /<!--\s*desktop:\s*(desktop-v\d+\.\d+\.\d+)\s*-->/;
const TITLE_RE = /^Taskdesk desktop (\d+\.\d+\.\d+)(?:\s*\(build\s+(\d+)\))?$/;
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

/** Extracts the shown version info from a GitHub desktop release's title ("Taskdesk desktop 0.4.0 (build 118)"). */
export function parseReleaseInfo(release) {
  if (!release || typeof release.tag_name !== 'string') return null;
  const tm = DESKTOP_TAG_RE.exec(release.tag_name);
  if (!tm) return null;
  const technical = tm[1];
  const nm = TITLE_RE.exec(String(release.name || '').trim());
  const version = nm ? nm[1] : technical;
  const build = nm && nm[2] !== undefined ? Number(nm[2]) : null;
  const label = build === null ? version : `${version} (build ${build})`;
  return {
    tag: release.tag_name,
    technical,
    version,
    build,
    label,
    assets: Array.isArray(release.assets) ? release.assets.map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean) : [],
  };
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

/**
 * Selects { target, previous } desktop releases for a platform+arch from a list of GitHub releases.
 * Skips drafts, prereleases, non-desktop tags, and releases missing this platform's assets.
 */
export function selectReleasePair(releases, { platform, arch, channel = 'beta', targetTag = '', pointerTag = '' }) {
  const eligible = (releases || [])
    .filter((r) => r && !r.draft && !r.prerelease)
    .map(parseReleaseInfo)
    .filter((r) => r && hasPlatformAssets(r, platform, arch))
    .sort((a, b) => compareVersions(a.technical, b.technical));

  if (!eligible.length) {
    throw new Error(`No published desktop releases with ${platform}/${releaseArch(platform, arch)} assets found.`);
  }

  const wantedTag = targetTag || (channel !== 'edge' ? pointerTag : '');
  let target;
  if (wantedTag) {
    target = eligible.find((r) => r.tag === wantedTag);
    if (!target) {
      throw new Error(`Release ${wantedTag} does not exist or has no ${platform}/${releaseArch(platform, arch)} assets.`);
    }
  } else {
    target = eligible[eligible.length - 1];
  }

  const older = eligible.filter((r) => compareVersions(r.technical, target.technical) < 0);
  const previous = older.length ? older[older.length - 1] : null;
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
