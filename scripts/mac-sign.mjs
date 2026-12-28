#!/usr/bin/env node
// Code signing and notarization of the macOS desktop app (.github/workflows/desktop-release.yml, docs/RELEASING.md).
// Takes the unsigned Taskdesk.app of `scripts/build-desktop.mjs --mac` and makes what the release publishes:
//
//   node scripts/mac-sign.mjs --app <Taskdesk.app> --entitlements electron/entitlements.mac.plist --out <dir> \
//     --version X.Y.Z --arch arm64|x64|universal [--feed-base https://github.com/<repo>/releases/download/desktop-vX.Y.Z]
//
// 1. A temporary keychain with the Developer ID Application certificate (MAC_CSC_P12_B64: base64 of a .p12 with the
//    key, the certificate and Apple's Developer ID G2 intermediate; MAC_CSC_PASSWORD: its password, or MAC_CSC_P12: a
//    file). It is the only keychain codesign is pointed at, and it is deleted at the end (also on a failure).
// 2. codesign of every piece of code inside the app, deepest first (Mach-O files, then the bundles that hold them,
//    the app last): hardened runtime, the entitlements on executables and bundles, a secure timestamp.
// 3. Notarization of the app (zip, `xcrun notarytool submit --wait` with the App Store Connect API key: ASC_KEY_P8_B64,
//    ASC_KEY_ID, ASC_ISSUER_ID), then `xcrun stapler staple` on it.
// 4. Taskdesk-<arch>.dmg (the stapled app and a link to /Applications), signed, notarized and stapled too. Its Finder
//    window is laid out (DMG_LAYOUT: "Drag Dreamshift into Applications" on assets/dmg/background.png and @2x, the app
//    left, the folder right, a fixed window) by dmgbuild (makeDmg). Not for `universal`: that app only exists as the
//    bridge for installed apps of the earlier universal releases.
// 5. Taskdesk-darwin-<arch>.zip (the stapled app, `ditto`) and its feed RELEASES-darwin-<arch>.json: the update of the
//    installed app (Electron's autoUpdater on macOS, Squirrel.Mac, `serverType: 'json'`) reads the feed of the release
//    and downloads the zip it names; Squirrel.Mac only installs a zip signed by the same Developer ID. `universal`
//    keeps the old names, Taskdesk-darwin-universal.zip and RELEASES.json (see macNames).
// 6. Checks: `codesign --verify --deep --strict`, every Mach-O file signed with the hardened runtime and a timestamp
//    by a Developer ID Application certificate, `spctl -a -t exec` (the app) and `-t open` (the dmg),
//    `xcrun stapler validate` (both). Any failure exits non-zero: nothing goes out unsigned or unnotarized.
//
// 7. The website logins helper (Resources/service/bin/TaskdeskLogins.app, docs/logins.md "Bound to the signed helper")
//    gets the Developer ID provisioning profile of its App ID (MAC_LOGINS_PROFILE_B64, made in the Apple Developer
//    account: App ID dev.taskdesk.app.logins, type Developer ID) as Contents/embedded.provisionprofile and entitlements
//    of its own: the application identifier and the one keychain group TEAM.dev.taskdesk.logins (the team is read
//    from the profile, so it never sits in this public repository). Its key then lives in that keychain group and no
//    other program can use it. Without the profile it is signed like the rest (no group: its key stays in the key
//    file, and approvals on that computer need the Computer guard). Arm64 and x64 also publish the signed helper on its
//    own, TaskdeskLogins-<stamp>-darwin-<arch>.zip (stamp: the first 12 hex of native/loginskey.swift's SHA-1, what
//    install.sh compares), so a computer that runs Dreamshift from a checkout uses the same signed helper.
//
// The pure parts (argument lists, parsers, the order, the feed) are exported and tested in scripts/mac-sign.test.mjs.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DMG_DRIVE_ICON, DMG_FORMAT, DMG_VOLUME, DMG_VOLUME_ICON } from './desktop-mac.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The files of one architecture's release. The earlier universal releases published Taskdesk-darwin-universal.zip and
 * RELEASES.json, and apps installed from them look for exactly these names: `universal` keeps publishing them (the
 * bridge, until LEGACY_UNIVERSAL_UNTIL; the app of that zip already updates by its own arch, electron/updater.cjs).
 * Pure.
 */
export function macNames(arch) {
  if (arch === 'universal') return { zip: 'Taskdesk-darwin-universal.zip', feed: 'RELEASES.json', dmg: null };
  if (arch !== 'arm64' && arch !== 'x64') throw new Error(`Unknown Mac architecture "${arch}" (arm64, x64 or universal).`);
  return { zip: `Taskdesk-darwin-${arch}.zip`, feed: `RELEASES-darwin-${arch}.json`, dmg: `Taskdesk-${arch}.dmg` };
}
/** The day the bridge for the earlier universal releases goes (set on 2026-12-10; every update moves universal installs to their own architecture build). */
export const LEGACY_UNIVERSAL_UNTIL = '2026-12-20';

/** Where to read the signing certificate and the notarization key from; throws on anything missing. */
export function signConfig(env = process.env) {
  const missing = [];
  if (!env.MAC_CSC_P12_B64 && !env.MAC_CSC_P12) missing.push('MAC_CSC_P12_B64 (or MAC_CSC_P12)');
  if (env.MAC_CSC_PASSWORD === undefined || env.MAC_CSC_PASSWORD === '') missing.push('MAC_CSC_PASSWORD');
  for (const k of ['ASC_KEY_P8_B64', 'ASC_KEY_ID', 'ASC_ISSUER_ID']) if (!env[k]) missing.push(k);
  if (missing.length) throw new Error(`macOS signing needs ${missing.join(', ')} (docs/RELEASING.md): no unsigned app goes out.`);
  return {
    p12: env.MAC_CSC_P12 ? { file: env.MAC_CSC_P12 } : { b64: env.MAC_CSC_P12_B64 },
    password: env.MAC_CSC_PASSWORD,
    asc: { p8b64: env.ASC_KEY_P8_B64, keyId: env.ASC_KEY_ID, issuer: env.ASC_ISSUER_ID },
  };
}

/** The Developer ID Application identities of `security find-identity -v -p codesigning` as [{hash, name}]. */
export function parseIdentities(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*\d+\)\s+([0-9A-F]{40})\s+"(Developer ID Application: [^"]+)"/);
    if (m) out.push({ hash: m[1], name: m[2] });
  }
  return out;
}

/** Mach-O (thin or fat, 32/64-bit, either byte order) from the first four bytes. */
export function isMachO(head) {
  if (!head || head.length < 4) return false;
  const magic = head.readUInt32BE(0);
  return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xcafebabf, 0xbebafeca].includes(magic);
}

const BUNDLE = /\.(app|framework|xpc|appex|bundle|plugin)$/;

/**
 * The order to sign in: [{path, kind: 'file' | 'bundle'}], deepest first, so every container is signed after what it
 * holds, and the app itself last. `entries`: [{path, kind}] relative or absolute, as found in the app.
 */
export function signOrder(entries, app) {
  const depth = (p) => p.split('/').length;
  const rest = entries.filter((e) => e.path !== app);
  // Deeper first; at the same depth files before bundles (a bundle's own executable sits deeper anyway).
  rest.sort((a, b) => depth(b.path) - depth(a.path) || (a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === 'file' ? -1 : 1));
  return [...rest, { path: app, kind: 'bundle' }];
}

/**
 * codesign's arguments for one item. Executables and bundles get the hardened runtime with the entitlements; plain
 * libraries (dylib, .so, .node) the hardened runtime without entitlements (entitlements only count for executables).
 */
export function codesignArgs({ identity, keychain, entitlements, target, kind, library = false }) {
  const args = ['--force', '--sign', identity, '--timestamp', '--options', 'runtime'];
  if (keychain) args.push('--keychain', keychain);
  if (entitlements && (kind === 'bundle' || !library)) args.push('--entitlements', entitlements);
  return [...args, target];
}

/** The entitlements of the logins helper (step 7): its App ID and its one keychain group. Pure. */
export function loginsEntitlements(team) {
  if (!/^[A-Z0-9]{10}$/.test(team || '')) throw new Error('The logins profile names no team.');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.application-identifier</key><string>${team}.dev.taskdesk.app.logins</string>
  <key>com.apple.developer.team-identifier</key><string>${team}</string>
  <key>keychain-access-groups</key><array><string>${team}.dev.taskdesk.logins</string></array>
</dict>
</plist>
`;
}

/** The stamp install.sh compares (its LOGINS_STAMP, cut to 12): the helper's source as built. Pure. */
export const loginsStamp = (source) => crypto.createHash('sha1').update(source).digest('hex').slice(0, 12);
export const loginsZipName = (stamp, arch) => `TaskdeskLogins-${stamp}-darwin-${arch}.zip`;

/** A plain library rather than an executable: by its name. */
export function isLibrary(file) {
  return /\.(dylib|so|node)$/.test(file) || /\.so\.\d/.test(file);
}

/**
 * What is wrong with one `codesign -dvv` answer (codesign writes it to stderr): no Developer ID Application authority,
 * no hardened runtime, no secure timestamp, or ad-hoc. [] when it is right.
 */
export function signatureProblems(text) {
  const problems = [];
  if (/Signature=adhoc/.test(text)) problems.push('ad-hoc signature');
  if (!/^Authority=Developer ID Application: /m.test(text)) problems.push('not signed by a Developer ID Application certificate');
  if (!/^Authority=Developer ID Certification Authority/m.test(text)) problems.push('no Developer ID intermediate in the chain');
  if (!/^Timestamp=/m.test(text)) problems.push('no secure timestamp');
  if (!/flags=0x[0-9a-f]*\((?:[^)]*,)?runtime(?:,[^)]*)?\)/.test(text)) problems.push('no hardened runtime');
  return problems;
}

/** `xcrun notarytool submit --output-format json` (or `info`): {id, status, ok}. */
export function parseNotary(text) {
  let j;
  try {
    j = JSON.parse(text.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop() || text);
  } catch {
    return { id: '', status: 'unreadable', ok: false };
  }
  return { id: j.id || '', status: j.status || 'unknown', ok: j.status === 'Accepted' };
}

/** notarytool's arguments for a submission that waits for Apple's answer. */
export function notaryArgs({ file, key, keyId, issuer, timeout = '1h' }) {
  return ['notarytool', 'submit', file, '--key', key, '--key-id', keyId, '--issuer', issuer, '--wait', '--timeout', timeout, '--output-format', 'json'];
}

/** Squirrel.Mac's JSON feed (`serverType: 'json'`, RELEASES.json): the one version of this release and its zip. */
export function macFeed({ version, url, notes = '', date = new Date() }) {
  const update = { version, pub_date: date.toISOString(), notes, name: version, url };
  return { currentRelease: version, releases: [{ version, updateTo: update }] };
}

/**
 * The disk image's Finder window: 660×400 pt (the background art's size), the app at the left, the Applications link at
 * the right, under the title and the arrow of assets/dmg/background.svg. Icon positions are their centres.
 *
 * Why dmgbuild: Finder keeps a folder's layout in a .DS_Store whose background is an alias record of the volume it
 * lives on (volume name, creation date, file ids). The usual way, AppleScript telling Finder to arrange the window,
 * needs a logged-in GUI session and Automation rights and times out on CI runners; a .DS_Store committed as a file
 * would carry the alias of another volume. dmgbuild writes the .DS_Store itself (ds_store, mac_alias) for the volume it
 * just made, with no Finder and no GUI, and joins background.png and background@2x.png into one HiDPI TIFF with
 * tiffutil. It is pinned with hashes (scripts/dmg-requirements.txt) and installed into a throwaway venv per run.
 */
export const DMG_LAYOUT = {
  window: { x: 200, y: 120, width: 660, height: 400 },
  iconSize: 112,
  textSize: 13,
  app: { x: 165, y: 220 },
  applications: { x: 495, y: 220 },
};

/** dmgbuild's settings (its appdmg-style JSON) for the image of `app`. Pure. */
export function dmgSpec({ app, background, icon, layout = DMG_LAYOUT }) {
  const name = path.basename(app);
  return {
    title: DMG_VOLUME,
    icon,
    background,
    'icon-size': layout.iconSize,
    'text-size': layout.textSize,
    window: { position: { x: layout.window.x, y: layout.window.y }, size: { width: layout.window.width, height: layout.window.height } },
    format: DMG_FORMAT,
    filesystem: 'HFS+',
    contents: [
      { x: layout.app.x, y: layout.app.y, type: 'file', path: app, name },
      { x: layout.applications.x, y: layout.applications.y, type: 'link', path: '/Applications', name: 'Applications' },
    ],
  };
}

/** `spctl --assess` said the code is accepted and comes from a notarized Developer ID. */
export function spctlAccepted(text) {
  return /: accepted/.test(text) && /source=Notarized Developer ID/.test(text);
}

// ---- The runs (macOS only) ----------------------------------------------------------------------------------------

function run(cmd, args, { quiet = false, input } = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (!quiet || r.status !== 0) {
    process.stdout.write(r.stdout || '');
    process.stderr.write(r.stderr || '');
  }
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]} failed (exit ${r.status ?? r.signal}).`);
  return `${r.stdout || ''}${r.stderr || ''}`;
}

function sh(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

/** Every Mach-O file and every code bundle inside `app` (symlinks skipped: a framework's Current points at a version). */
export function codeIn(app) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        walk(p);
        if (BUNDLE.test(e.name)) out.push({ path: p, kind: 'bundle' });
      } else if (e.isFile()) {
        const fd = fs.openSync(p, 'r');
        const head = Buffer.alloc(4);
        const n = fs.readSync(fd, head, 0, 4, 0);
        fs.closeSync(fd);
        if (n === 4 && isMachO(head)) out.push({ path: p, kind: 'file' });
      }
    }
  };
  walk(app);
  return out;
}

/** Step 7: the logins helper's profile into its bundle and its entitlements file; null when the app has no such helper
 *  or no profile was given (then it is signed like the rest). */
function prepareLogins(app, tmp) {
  const bundle = path.join(app, 'Contents', 'Resources', 'service', 'bin', 'TaskdeskLogins.app');
  if (!fs.existsSync(bundle)) return null;
  const b64 = process.env.MAC_LOGINS_PROFILE_B64;
  if (!b64) {
    console.log('::warning::MAC_LOGINS_PROFILE_B64 is not set: the logins helper is signed without its keychain group (approvals on the computer then need the Computer guard).');
    return null;
  }
  const profile = path.join(tmp, 'logins.provisionprofile');
  fs.writeFileSync(profile, Buffer.from(b64, 'base64'));
  const plist = path.join(tmp, 'logins-profile.plist');
  run('security', ['cms', '-D', '-i', profile, '-o', plist], { quiet: true });
  const team = run('plutil', ['-extract', 'TeamIdentifier.0', 'raw', '-o', '-', plist], { quiet: true }).trim();
  const appId = run('plutil', ['-extract', 'Entitlements.com\\.apple\\.application-identifier', 'raw', '-o', '-', plist], { quiet: true }).trim();
  if (appId !== `${team}.dev.taskdesk.app.logins`) throw new Error(`The logins profile is for ${appId || 'another App ID'}, not dev.taskdesk.app.logins.`);
  fs.copyFileSync(profile, path.join(bundle, 'Contents', 'embedded.provisionprofile'));
  const entitlements = path.join(tmp, 'logins.entitlements');
  fs.writeFileSync(entitlements, loginsEntitlements(team));
  return { bundle, exe: path.join(bundle, 'Contents', 'MacOS', 'taskdesk-logins'), entitlements };
}

/** A keychain of its own with the certificate; returns {keychain, identity, done()}. */
function makeKeychain(cfg, tmp) {
  const keychain = path.join(tmp, 'taskdesk-sign.keychain-db');
  const kcPass = crypto.randomBytes(24).toString('hex');
  const p12 = path.join(tmp, 'cert.p12');
  if (cfg.p12.file) fs.copyFileSync(cfg.p12.file, p12);
  else fs.writeFileSync(p12, Buffer.from(cfg.p12.b64, 'base64'), { mode: 0o600 });
  const before = sh('security', ['list-keychains', '-d', 'user']).out.split('\n').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
  run('security', ['create-keychain', '-p', kcPass, keychain], { quiet: true });
  const done = () => {
    spawnSync('security', ['list-keychains', '-d', 'user', '-s', ...before]);
    spawnSync('security', ['delete-keychain', keychain]);
  };
  try {
    run('security', ['set-keychain-settings', '-lut', '21600', keychain], { quiet: true });
    run('security', ['unlock-keychain', '-p', kcPass, keychain], { quiet: true });
    run('security', ['import', p12, '-k', keychain, '-f', 'pkcs12', '-P', cfg.password, '-T', '/usr/bin/codesign', '-T', '/usr/bin/security'], { quiet: true });
    run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', kcPass, keychain], { quiet: true });
    // codesign builds the chain from the search list: our keychain first, the system's roots after it.
    run('security', ['list-keychains', '-d', 'user', '-s', keychain, ...before], { quiet: true });
    fs.rmSync(p12, { force: true });
    const ids = parseIdentities(run('security', ['find-identity', '-v', '-p', 'codesigning', keychain], { quiet: true }));
    if (ids.length !== 1) throw new Error(`Expected one valid Developer ID Application identity in the certificate, found ${ids.length}.`);
    console.log(`Signing as ${ids[0].name.replace(/\(.*\)/, '').trim()} (${ids[0].hash.slice(0, 8)}…).`);
    return { keychain, identity: ids[0].hash, done };
  } catch (err) {
    done();
    throw err;
  }
}

/**
 * The volume icon: macOS's drive icon (DMG_DRIVE_ICON) with the Dreamshift icon as a sticker, drawn here by
 * scripts/dmg-volume-icon.swift. When it cannot be drawn (no swiftc, the drive icon moved) the image gets
 * DMG_VOLUME_ICON as before and the job says so as a warning.
 */
export function volumeIcon(tmp, root = ROOT, drive = DMG_DRIVE_ICON) {
  const fallback = path.join(root, DMG_VOLUME_ICON);
  try {
    if (!fs.existsSync(drive)) throw new Error(`${drive} is missing`);
    const bin = path.join(tmp, 'dmg-volume-icon');
    run('xcrun', ['swiftc', '-O', path.join(root, 'scripts', 'dmg-volume-icon.swift'), '-o', bin], { quiet: true });
    const out = path.join(tmp, 'VolumeIcon.icns');
    run(bin, [drive, fallback, out], { quiet: true });
    if (!fs.existsSync(out) || fs.statSync(out).size === 0) throw new Error('no icon written');
    return out;
  } catch (err) {
    console.log(`::warning::The disk image's drive icon could not be drawn (${err.message}); it gets the Dreamshift icon alone.`);
    return fallback;
  }
}

/**
 * The disk image of `app` at `dmg`, laid out by dmgbuild (DMG_LAYOUT). When dmgbuild cannot run (no Python 3.11+, pip
 * cannot reach PyPI), the image is made as before, plain (the app and the Applications link, Finder's default view):
 * people can still install from it, so the release does not stop for the layout; the job says so as a warning.
 */
export function makeDmg(app, dmg, tmp, root = ROOT) {
  fs.rmSync(dmg, { force: true });
  try {
    const venv = path.join(tmp, 'dmgbuild');
    run('python3', ['-m', 'venv', venv], { quiet: true });
    const py = path.join(venv, 'bin', 'python');
    run(py, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'], { quiet: true });
    run(py, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--require-hashes', '--only-binary', ':all:', '--no-deps', '-r', path.join(root, 'scripts', 'dmg-requirements.txt')], { quiet: true });
    const settings = path.join(tmp, 'dmg.json');
    const spec = dmgSpec({ app, background: path.join(root, 'assets', 'dmg', 'background.png'), icon: volumeIcon(tmp, root) });
    fs.writeFileSync(settings, JSON.stringify(spec, null, 2));
    run(py, ['-m', 'dmgbuild', '-s', settings, spec.title, dmg]);
    return { laidOut: true };
  } catch (err) {
    console.log(`::warning::The disk image's window layout failed (${err.message}); making it plain.`);
    const stage = path.join(tmp, 'dmg');
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage);
    run('ditto', [app, path.join(stage, path.basename(app))]);
    fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
    fs.rmSync(dmg, { force: true });
    run('hdiutil', ['create', '-volname', DMG_VOLUME, '-srcfolder', stage, '-fs', 'HFS+', '-format', DMG_FORMAT, '-ov', dmg]);
    return { laidOut: false };
  }
}

function notarize(file, asc, tmp) {
  const key = path.join(tmp, 'asc.p8');
  if (!fs.existsSync(key)) fs.writeFileSync(key, Buffer.from(asc.p8b64, 'base64'), { mode: 0o600 });
  console.log(`Notarizing ${path.basename(file)} (waits for Apple)…`);
  const r = sh('xcrun', notaryArgs({ file, key, keyId: asc.keyId, issuer: asc.issuer }));
  const res = parseNotary(r.out);
  console.log(`Notarization of ${path.basename(file)}: ${res.status} (${res.id || 'no id'})`);
  if (!res.ok) {
    if (res.id) process.stdout.write(sh('xcrun', ['notarytool', 'log', res.id, '--key', key, '--key-id', asc.keyId, '--issuer', asc.issuer]).out);
    else process.stdout.write(r.out);
    throw new Error(`Apple did not accept ${path.basename(file)}: ${res.status}.`);
  }
}

/** Every Mach-O file and bundle of the app carries a right signature; throws with the list otherwise. */
function checkEverySignature(app) {
  const bad = [];
  for (const e of codeIn(app)) {
    const r = sh('codesign', ['-dvv', e.path]);
    const problems = r.status === 0 ? signatureProblems(r.out) : ['not signed'];
    if (problems.length) bad.push(`${path.relative(path.dirname(app), e.path)}: ${problems.join(', ')}`);
  }
  if (bad.length) throw new Error(`Unsigned or wrongly signed code in the app:\n  ${bad.join('\n  ')}`);
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  if (process.platform !== 'darwin') throw new Error('mac-sign.mjs runs on macOS (codesign, notarytool, hdiutil).');
  const app = path.resolve(opt('--app') || '');
  const entitlements = path.resolve(opt('--entitlements') || 'electron/entitlements.mac.plist');
  const out = path.resolve(opt('--out') || 'dist-desktop/mac');
  const version = opt('--version');
  const arch = opt('--arch');
  const names = macNames(arch);
  const feedBase = opt('--feed-base');
  if (!fs.existsSync(path.join(app, 'Contents', 'Info.plist'))) throw new Error(`--app ${app} is not an app bundle.`);
  if (!fs.existsSync(entitlements)) throw new Error(`--entitlements ${entitlements} is not there.`);
  if (!version) throw new Error('--version is required (the feed names it).');
  if (!arch) throw new Error('--arch arm64|x64|universal is required.');
  const cfg = signConfig();
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdesk-macsign-'));
  const kc = makeKeychain(cfg, tmp);
  try {
    // 7 (before signing). The logins helper's profile and entitlements.
    const logins = prepareLogins(app, tmp);
    // 2. Sign, deepest first.
    const order = signOrder(codeIn(app), app);
    console.log(`Signing ${order.length} pieces of code in ${path.basename(app)}…`);
    for (const e of order) {
      const own = logins && (e.path === logins.bundle || e.path === logins.exe) ? logins.entitlements : entitlements;
      run('codesign', codesignArgs({ identity: kc.identity, keychain: kc.keychain, entitlements: own, target: e.path, kind: e.kind, library: e.kind === 'file' && isLibrary(e.path) }), { quiet: true });
    }
    run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
    checkEverySignature(app);

    // 3. Notarize the app and staple its ticket.
    const appZip = path.join(tmp, 'notarize.zip');
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, appZip]);
    notarize(appZip, cfg.asc, tmp);
    run('xcrun', ['stapler', 'staple', app]);

    // 4. The dmg around the stapled app (not for the universal bridge).
    let dmg = null;
    if (names.dmg) {
      dmg = path.join(out, names.dmg);
      const { laidOut } = makeDmg(app, dmg, tmp, ROOT);
      // In the job summary, so a release whose image fell back to the plain layout is seen (it still ships).
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${names.dmg}: ${laidOut ? 'window layout OK (dmgbuild)' : '**plain image: the dmgbuild layout failed, see the warning in the log**'}\n`);
      run('codesign', ['--force', '--sign', kc.identity, '--keychain', kc.keychain, '--timestamp', dmg]);
      notarize(dmg, cfg.asc, tmp);
      run('xcrun', ['stapler', 'staple', dmg]);
    }

    // 5. The update zip and its feed.
    const zip = path.join(out, names.zip);
    fs.rmSync(zip, { force: true });
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
    if (feedBase) fs.writeFileSync(path.join(out, names.feed), `${JSON.stringify(macFeed({ version, url: `${feedBase.replace(/\/$/, '')}/${names.zip}` }), null, 2)}\n`);

    // 6. What a person's Mac checks.
    const exec = run('spctl', ['-a', '-t', 'exec', '-vv', app]);
    if (!spctlAccepted(exec)) throw new Error('Gatekeeper does not accept the app as notarized Developer ID code.');
    if (dmg) {
      const open = run('spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-vv', dmg]);
      if (!spctlAccepted(open)) throw new Error('Gatekeeper does not accept the dmg as notarized Developer ID code.');
    }
    run('xcrun', ['stapler', 'validate', app]);
    if (dmg) run('xcrun', ['stapler', 'validate', dmg]);

    // 7. The signed logins helper on its own (one arch each), after the app's notarization covered it.
    if (logins && arch !== 'universal') {
      const ents = run('codesign', ['-d', '--entitlements', '-', '--xml', logins.bundle], { quiet: true });
      if (!/keychain-access-groups/.test(ents)) throw new Error('The logins helper was signed without its keychain group.');
      const hz = path.join(out, loginsZipName(loginsStamp(fs.readFileSync(path.join(ROOT, 'native', 'loginskey.swift'))), arch));
      fs.rmSync(hz, { force: true });
      run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', logins.bundle, hz]);
      console.log(`The signed logins helper: ${path.relative(process.cwd(), hz)}`);
    }
    console.log(`Signed, notarized and stapled: ${[dmg, zip].filter(Boolean).map((f) => path.relative(process.cwd(), f)).join(', ')}${feedBase ? `, ${names.feed}` : ''}`);
  } finally {
    kc.done();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`::error::${err.message.split('\n')[0]}`);
    console.error(err.message);
    process.exit(1);
  }
}
