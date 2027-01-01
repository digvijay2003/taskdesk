#!/usr/bin/env node
// The package repositories of the Linux desktop app, so an installed .deb or .rpm updates through apt or dnf
// (SETUP.md 6b3, docs/RELEASING.md). The packages themselves stay on GitHub Releases (desktop-v<version>); only the
// signed indexes are made here:
//
//   - apt: a flat repository ("deb <uri> desktop/") whose index is on the release `desktop`:
//     https://github.com/<repo>/releases/download/desktop/{InRelease,Release,Release.gpg,Packages,Packages.gz}.
//     Its `Filename:` lines are relative to .../releases/download/, so they point into the versioned release
//     (desktop-v<version>/taskdesk_amd64.deb), which never changes after it is published. apt checks InRelease's
//     signature and every file's SHA-256.
//   - dnf: repodata (createrepo_c) on the website (https://taskdesk.dev/rpm/repodata/, the deploy of dreamshiftdev/website puts it there); every
//     package's location has the versioned release as its xml:base. repomd.xml is signed (repo_gpgcheck), the .rpm
//     files themselves too (rpmsign, gpgcheck).
//
// The signing key lives only in the secrets of the release workflow (LINUX_SIGNING_KEY); its public half is
// deploy/linux/taskdesk.asc, which every .deb/.rpm carries with the repository's file (scripts/desktop-linux.mjs).
// CI makes the same repositories with a throwaway key (scripts/linux-repo-check.sh).
//
//   node scripts/linux-repo.mjs sign-rpm --key <fpr> <file.rpm>...       sign the packages in place
//   node scripts/linux-repo.mjs sign --key <fpr> <file>...               <file>.asc, a detached armored signature
//   node scripts/linux-repo.mjs apt --key <fpr> --tag <tag> --out <dir> <file.deb>...
//   node scripts/linux-repo.mjs rpm --key <fpr> --baseurl <url> --out <dir> <file.rpm>...
//   node scripts/linux-repo.mjs key-check --key <fpr> <public key file>  the file is that key and nothing else
//
// Tools: gpg, dpkg-deb, rpmsign (the `rpm` package) and createrepo_c, each the system's (the workflow installs
// createrepo-c at an exact version). GNUPGHOME says which keyring signs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.error || r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.error?.message || (r.stderr || '').trim() || `exit ${r.status}`}`);
  return r.stdout;
};
const hash = (algo, buf) => createHash(algo).update(buf).digest('hex');
const GPG = ['--batch', '--yes', '--no-tty', '--pinentry-mode', 'loopback', '--passphrase', ''];

/** A detached armored signature of `file` next to it (<file>.asc). */
export function signFile(file, key) {
  run('gpg', [...GPG, '--local-user', key, '--armor', '--detach-sign', '--output', `${file}.asc`, file]);
  return `${file}.asc`;
}

/** Signs .rpm files in place (their header signature, what dnf's gpgcheck verifies). */
export function signRpms(files, key) {
  if (!files.length) return;
  run('rpmsign', ['--addsign', '--define', `_gpg_name ${key}`, '--define', `__gpg ${run('sh', ['-c', 'command -v gpg']).trim()}`, '--define', '_gpg_sign_cmd_extra_args --batch --pinentry-mode loopback --passphrase ""', ...files]);
}

/** One stanza of apt's Packages file for a .deb at `filename` (relative to the repository's URI). */
export function packageStanza(control, { filename, size, sha256, md5 }) {
  const fields = String(control).replace(/\n+$/, '');
  return `${fields}\nFilename: ${filename}\nSize: ${size}\nMD5sum: ${md5}\nSHA256: ${sha256}\n`;
}

/** apt's Release text for the index files (name → Buffer). `suite` is the flat repository's directory ("desktop/"). */
export function releaseText(files, { suite, date = new Date(), archs = 'amd64 arm64' }) {
  const lines = [
    'Origin: Dreamshift',
    'Label: Dreamshift',
    `Suite: ${suite}`,
    `Codename: ${suite}`,
    `Architectures: ${archs}`,
    `Date: ${date.toUTCString().replace('GMT', 'UTC')}`,
    'Description: Dreamshift desktop app',
  ];
  for (const [algo, field] of [['md5', 'MD5Sum'], ['sha256', 'SHA256']]) {
    lines.push(`${field}:`);
    for (const [name, buf] of Object.entries(files)) lines.push(` ${hash(algo, buf)} ${String(buf.length).padStart(10)} ${name}`);
  }
  return `${lines.join('\n')}\n`;
}

/** The apt index for these .deb files, published under `<tag>/<file name>`, signed with `key`, into `out`. */
export function aptRepo({ debs, tag, out, key, suite = 'desktop/' }) {
  fs.mkdirSync(out, { recursive: true });
  const stanzas = debs.map((deb) => {
    const buf = fs.readFileSync(deb);
    return packageStanza(run('dpkg-deb', ['-f', deb]), { filename: `${tag}/${path.basename(deb)}`, size: buf.length, sha256: hash('sha256', buf), md5: hash('md5', buf) });
  });
  const packages = Buffer.from(stanzas.join('\n'));
  const index = { Packages: packages, 'Packages.gz': zlib.gzipSync(packages, { level: 9 }) };
  for (const [name, buf] of Object.entries(index)) fs.writeFileSync(path.join(out, name), buf);
  const release = path.join(out, 'Release');
  fs.writeFileSync(release, releaseText(index, { suite }));
  run('gpg', [...GPG, '--local-user', key, '--clearsign', '--output', path.join(out, 'InRelease'), release]);
  run('gpg', [...GPG, '--local-user', key, '--armor', '--detach-sign', '--output', path.join(out, 'Release.gpg'), release]);
  return ['InRelease', 'Release', 'Release.gpg', 'Packages', 'Packages.gz'].map((f) => path.join(out, f));
}

/** dnf's repodata for these .rpm files, downloaded from `baseurl`, with repomd.xml signed, into `out`/repodata. */
export function rpmRepo({ rpms, baseurl, out, key }) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const f of rpms) fs.copyFileSync(f, path.join(out, path.basename(f)));
  const base = baseurl.endsWith('/') ? baseurl : `${baseurl}/`;
  run('createrepo_c', ['--quiet', '--no-database', '--baseurl', base, out]);
  for (const f of rpms) fs.rmSync(path.join(out, path.basename(f)));
  signFile(path.join(out, 'repodata', 'repomd.xml'), key);
  return path.join(out, 'repodata');
}

/** The fingerprints in a public key file. */
export function fingerprints(file) {
  const out = run('gpg', ['--batch', '--with-colons', '--show-keys', file]);
  return out.split('\n').filter((l) => l.startsWith('fpr:')).map((l) => l.split(':')[9]);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const opts = {};
  const files = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) opts[rest[i].slice(2)] = rest[++i];
    else files.push(rest[i]);
  }
  const need = (...names) => {
    for (const n of names) if (!opts[n]) throw new Error(`${cmd} needs --${n}`);
  };
  if (cmd === 'sign-rpm') {
    need('key');
    signRpms(files, opts.key);
  } else if (cmd === 'sign') {
    need('key');
    for (const f of files) console.log(signFile(f, opts.key));
  } else if (cmd === 'apt') {
    need('key', 'tag', 'out');
    for (const f of aptRepo({ debs: files, tag: opts.tag, out: opts.out, key: opts.key })) console.log(f);
  } else if (cmd === 'rpm') {
    need('key', 'baseurl', 'out');
    console.log(rpmRepo({ rpms: files, baseurl: opts.baseurl, out: opts.out, key: opts.key }));
  } else if (cmd === 'key-check') {
    need('key');
    const got = fingerprints(files[0]);
    // The first fingerprint is the primary key's; a subkey's may follow.
    if (got[0] !== opts.key) throw new Error(`${files[0]} is key ${got[0] || 'none'}, not ${opts.key}`);
    console.log(`${files[0]}: ${opts.key}`);
  } else {
    throw new Error('usage: linux-repo.mjs sign-rpm|sign|apt|rpm|key-check …');
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
