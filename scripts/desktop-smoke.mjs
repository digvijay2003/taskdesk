#!/usr/bin/env node
// Three-OS desktop release smoke test (Mac, Windows, Linux; .github/workflows/desktop-smoke.yml, #1058 layer 3):
//   1. Resolves the release with the channel's build and the one with the build before it (desktop-smoke-lib.mjs
//      selectReleasePair): edge desktop-edge, beta the newest vX.Y.Z-beta.N or vX.Y.Z, stable the newest vX.Y.Z,
//      each naming its build desktop-v<version>; releases desktop-v<version> from before count too (the switch).
//   2. Starts a real local Dreamshift server on a free port with an isolated data folder (no live sockets).
//   3. Installs and starts the packaged app in TASKDESK_SMOKE=1 TASKDESK_SMOKE_SERVICE=1 mode against that server,
//      checking that it reaches the server (service page, not the start page) and reports the expected version.
//   4. Unless --skip-update is set, runs the real auto-update from the previous published build to the target build
//      (mac-update-check.sh on macOS, windows-install-check.ps1 on Windows, linux-install-check.sh on Linux) and
//      verifies the updated app reaches the server with the target version.
//
//   node scripts/desktop-smoke.mjs [--channel beta|edge|stable] [--tag <release or desktop-vX.Y.Z>] [--repo owner/repo] [--skip-update]
//   node scripts/desktop-smoke.mjs --resolve-only [--channel …] [--tag …] [--platform darwin|win32|linux] [--arch arm64|x64]
//     prints { target, previous } as JSON and stops (scripts/mac-update-check.sh uses it).
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EDGE_TAG,
  parsePointerTag,
  parseSmokeOutput,
  personDownload,
  releaseArch,
  selectReleasePair,
  verifyPackageVersion,
  verifySmokeResult,
} from './desktop-smoke-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, def = '') => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const CHANNEL = flag('--channel', 'beta');
const EXPLICIT_TAG = flag('--tag', '');
const REPO = flag('--repo', process.env.GITHUB_REPOSITORY || 'dreamshiftdev/dreamshift');
const SKIP_UPDATE = args.includes('--skip-update');
const RESOLVE_ONLY = args.includes('--resolve-only');
const PLATFORM = flag('--platform', process.platform);
const NODE_ARCH = flag('--arch', process.arch);
const ARCH = releaseArch(PLATFORM, NODE_ARCH);

const ok = (msg) => console.log(`ok: ${msg}`);
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    const detail = [r.stdout, r.stderr].filter(Boolean).join('\n').trim().slice(-4000);
    throw new Error(`${cmd} ${cmdArgs.join(' ')} exited with ${r.status ?? r.signal}${detail ? `\n${detail}` : ''}`);
  }
  return r.stdout || '';
}

function ghJson(apiPath) {
  return JSON.parse(run('gh', ['api', apiPath]));
}

/** The releases to choose from: the newest 100, and desktop-edge by its tag (old by date, it may be past the page). */
function listReleases() {
  const releases = ghJson(`repos/${REPO}/releases?per_page=100`);
  if (!releases.some((r) => r.tag_name === EDGE_TAG)) {
    try {
      releases.push(ghJson(`repos/${REPO}/releases/tags/${EDGE_TAG}`));
    } catch {}
  }
  return releases;
}

/** The old pointer's build (desktop-beta / desktop-stable), for the switch: until a v… release carries a build. */
function resolvePointerTag(channel) {
  if (channel === 'edge') return '';
  try {
    const body = run('gh', ['release', 'view', `desktop-${channel}`, '-R', REPO, '--json', 'body', '-q', '.body']);
    return parsePointerTag(body) || '';
  } catch {
    return '';
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

async function startLocalServer(workDir) {
  const port = await freePort();
  const mobilePort = await freePort();
  const dataDir = path.join(workDir, 'server-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const env = { ...process.env, TASKDESK_DATA: dataDir, TASKDESK_PORT: String(port), TASKDESK_MOBILE_PORT: String(mobilePort) };
  delete env.TASKDESK_SOCKET;
  delete env.TASKDESK_ADMIN_SOCKET;

  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  let serverVersion = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Local Dreamshift server exited early (${child.exitCode}):\n${log.slice(-2000)}`);
    }
    try {
      const res = await fetch(`${url}/api/version`, { headers: { 'x-taskdesk': '1' } });
      if (res.ok) {
        serverVersion = await res.json();
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!serverVersion) {
    child.kill('SIGTERM');
    throw new Error(`Local Dreamshift server did not answer /api/version within 60 s:\n${log.slice(-2000)}`);
  }
  ok(`local server ready at ${url} (${serverVersion.version || 'unknown'})`);
  return {
    url,
    stop() {
      if (child.exitCode === null) child.kill('SIGTERM');
    },
  };
}

function smokeAgainstServer(exe, extraArgs, { serverUrl, target, workDir, label }) {
  const home = fs.mkdtempSync(path.join(workDir, 'smoke-home-'));
  const profile = path.join(home, 'profile');
  const env = {
    ...process.env,
    HOME: home,
    TASKDESK_SMOKE: '1',
    TASKDESK_SMOKE_SERVICE: '1',
    TASKDESK_URL: serverUrl,
  };
  if (PLATFORM === 'linux') {
    env.XDG_CONFIG_HOME = path.join(home, '.config');
    env.XDG_DATA_HOME = path.join(home, '.local', 'share');
  }
  const r = spawnSync(exe, [...extraArgs, `--user-data-dir=${profile}`], {
    env,
    encoding: 'utf8',
    timeout: 150_000,
  });
  const combined = `${r.stdout || ''}\n${r.stderr || ''}`;
  const parsed = parseSmokeOutput(combined);
  const errs = verifySmokeResult(parsed, { platform: PLATFORM, technical: target.technical, label: target.label });
  if (r.status !== 0 || errs.length) {
    throw new Error(`${label} smoke failed (exit ${r.status ?? r.signal}): ${errs.join('; ')}\n${combined.slice(-3000)}`);
  }
  ok(`${label} reached server (${parsed.chars} chars, "${parsed.title}", technical ${parsed.technical}${parsed.shown ? `, shown "${parsed.shown}"` : ''})`);
}

function checkInstalledPkg(pkgPath, target, label) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const errs = verifyPackageVersion(pkg, target);
  if (errs.length) throw new Error(`${label} package.json check failed: ${errs.join('; ')}`);
  ok(`${label} package.json matches ${target.label ?? target.technical} (${target.technical})`);
}

/** The target's Dreamshift-named download (what the website links) is there and is the same file as the old name. */
function checkPersonDownload(target, workDir) {
  const d = personDownload(PLATFORM, NODE_ARCH);
  if (!d) throw new Error(`no download name for ${PLATFORM}/${ARCH}`);
  const dir = path.join(workDir, 'person-download');
  fs.mkdirSync(dir, { recursive: true });
  run('gh', ['release', 'download', target.tag, '-R', REPO, '-p', d.name, '-p', d.old, '-D', dir]);
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex');
  if (sha(d.name) !== sha(d.old)) throw new Error(`${d.name} is not the same file as ${d.old} in ${target.tag}`);
  ok(`${d.name} is in ${target.tag} and is the same file as ${d.old}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

async function runMac({ target, previous, serverUrl, workDir }) {
  const dmgDir = path.join(workDir, 'mac-target');
  fs.mkdirSync(dmgDir, { recursive: true });
  const dmgName = `Taskdesk-${ARCH}.dmg`;
  run('gh', ['release', 'download', target.tag, '-R', REPO, '-p', dmgName, '-D', dmgDir]);
  const mnt = path.join(workDir, 'mnt');
  fs.mkdirSync(mnt, { recursive: true });
  run('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mnt, path.join(dmgDir, dmgName)]);
  const appPath = path.join(workDir, 'Taskdesk.app');
  try {
    run('ditto', [path.join(mnt, 'Taskdesk.app'), appPath]);
  } finally {
    spawnSync('hdiutil', ['detach', mnt], { stdio: 'ignore' });
  }
  checkInstalledPkg(path.join(appPath, 'Contents', 'Resources', 'app', 'package.json'), target, 'macOS target');
  smokeAgainstServer(path.join(appPath, 'Contents', 'MacOS', 'Taskdesk'), [], { serverUrl, target, workDir, label: 'macOS target' });

  if (!SKIP_UPDATE && previous) {
    console.log(`--- macOS auto-update: ${previous.tag} → ${target.tag} (${CHANNEL})`);
    run('bash', [path.join(ROOT, 'scripts', 'mac-update-check.sh'), previous.tag, CHANNEL, '--expect', target.technical], {
      stdio: 'inherit',
    });
    const updatedApp = '/Applications/Taskdesk.app';
    checkInstalledPkg(path.join(updatedApp, 'Contents', 'Resources', 'app', 'package.json'), target, 'macOS updated');
    smokeAgainstServer(path.join(updatedApp, 'Contents', 'MacOS', 'Taskdesk'), [], { serverUrl, target, workDir, label: 'macOS updated' });
  }
}

async function runWindows({ target, previous, serverUrl, workDir }) {
  const checkScript = path.join(ROOT, 'scripts', 'windows-install-check.ps1');
  if (!SKIP_UPDATE && previous) {
    const prevDir = path.join(workDir, 'win-prev');
    fs.mkdirSync(prevDir, { recursive: true });
    run('gh', ['release', 'download', previous.tag, '-R', REPO, '-p', 'TaskdeskSetup.exe', '-D', prevDir]);
    const feed = `https://github.com/${REPO}/releases/download/${target.tag}`;
    console.log(`--- Windows install + auto-update: ${previous.tag} → ${target.tag}`);
    run('pwsh', ['-File', checkScript, '-A', prevDir, '-VersionA', previous.technical, '-B', feed, '-VersionB', target.technical, '-Clean'], {
      stdio: 'inherit',
    });
  } else {
    const targetDir = path.join(workDir, 'win-target');
    fs.mkdirSync(targetDir, { recursive: true });
    run('gh', ['release', 'download', target.tag, '-R', REPO, '-p', 'TaskdeskSetup.exe', '-D', targetDir]);
    run('pwsh', ['-File', checkScript, '-A', targetDir, '-VersionA', target.technical, '-Clean'], {
      stdio: 'inherit',
    });
  }

  const appDir = path.join(process.env.LOCALAPPDATA, 'taskdesk', `app-${target.technical}`);
  checkInstalledPkg(path.join(appDir, 'resources', 'app', 'package.json'), target, 'Windows installed');
  smokeAgainstServer(path.join(appDir, 'Taskdesk.exe'), [], { serverUrl, target, workDir, label: 'Windows installed' });
}

async function runLinux({ target, previous, serverUrl, workDir }) {
  const imgName = `Taskdesk-${ARCH}.AppImage`;
  const targetDir = path.join(workDir, 'linux-target');
  fs.mkdirSync(targetDir, { recursive: true });
  run('gh', ['release', 'download', target.tag, '-R', REPO, '-p', imgName, '-p', 'SHA256SUMS', '-D', targetDir]);
  run('sha256sum', ['-c', 'SHA256SUMS', '--ignore-missing', '--strict'], { cwd: targetDir });
  const targetImg = path.join(targetDir, imgName);
  fs.chmodSync(targetImg, 0o755);

  smokeAgainstServer(targetImg, ['--no-sandbox'], { serverUrl, target, workDir, label: 'Linux target AppImage' });

  if (!SKIP_UPDATE && previous) {
    const prevDir = path.join(workDir, 'linux-prev');
    fs.mkdirSync(prevDir, { recursive: true });
    run('gh', ['release', 'download', previous.tag, '-R', REPO, '-p', imgName, '-D', prevDir]);
    console.log(`--- Linux AppImage auto-update: ${previous.tag} → ${target.tag}`);
    run(
      'bash',
      [
        path.join(ROOT, 'scripts', 'linux-install-check.sh'),
        '-A',
        prevDir,
        '-VersionA',
        previous.technical,
        '-B',
        targetDir,
        '-VersionB',
        target.technical,
        '-NoDeb',
      ],
      { stdio: 'inherit' },
    );
  }
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-desktop-smoke-'));
let server = null;
try {
  const releases = listReleases();
  const pointerTag = EXPLICIT_TAG ? '' : resolvePointerTag(CHANNEL);
  const { target, previous } = selectReleasePair(releases, {
    platform: PLATFORM,
    arch: NODE_ARCH,
    channel: CHANNEL,
    targetTag: EXPLICIT_TAG,
    pointerTag,
  });
  if (RESOLVE_ONLY) {
    console.log(JSON.stringify({ target, previous }));
    fs.rmSync(workDir, { recursive: true, force: true });
    process.exit(0);
  }
  console.log(`Desktop smoke (${PLATFORM}/${ARCH}): target ${target.tag} (${target.label ?? target.technical}), previous ${previous ? previous.tag : 'none'}`);

  checkPersonDownload(target, workDir);
  server = await startLocalServer(workDir);
  if (PLATFORM === 'darwin') await runMac({ target, previous, serverUrl: server.url, workDir });
  else if (PLATFORM === 'win32') await runWindows({ target, previous, serverUrl: server.url, workDir });
  else if (PLATFORM === 'linux') await runLinux({ target, previous, serverUrl: server.url, workDir });
  else fail(`unsupported platform ${PLATFORM}`);

  console.log(`Desktop smoke passed on ${PLATFORM}/${ARCH} (${target.tag}).`);
} catch (err) {
  fail(err?.message || String(err));
} finally {
  server?.stop();
  try {
    fs.rmSync(workDir, { recursive: true, force: true });
  } catch {}
}
