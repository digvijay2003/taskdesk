#!/usr/bin/env node
// Moves the pins of deploy/acp-agents.json to the newest version of each agent that the public ACP registry
// (github.com/agentclientprotocol/registry, one <id>/agent.json per agent) has listed for at least 3 days: the
// supply chain rule (CLAUDE.md), and the reason the agents' own updaters stay off (server/acpagents.ts). Each agent's
// file history there says when the registry listed a version, also for agents that release every day and whose
// downloads carry no date. A binary gets the registry's sha256, or ours of the archive as downloaded; an npm package its
// registry integrity, and it must be published 3 days before the day checked like the installer demands
// (scripts/install-acp-agent.sh). The command, settings files, PATH bins and notes stay as they are; an agent whose
// command or distribution changed, or that is not pinned yet (published null), is left for a person to look at.
//   node scripts/acp-pins.mjs            prints what would change
//   node scripts/acp-pins.mjs --write    writes deploy/acp-agents.json and prints the changes as Markdown
// .github/workflows/acp-pins.yml runs it every week and opens a pull request. Tests: scripts/acp-pins.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
export const PIN_FILE = path.join(ROOT, 'deploy/acp-agents.json');
const REGISTRY = 'agentclientprotocol/registry';
const TARGETS = ['linux-x86_64', 'linux-aarch64'];
const DAY = 86_400_000;

/** -1, 0 or 1: numeric parts compared as numbers (3000.18.13 > 3000.18.2, 2026.12.23 > 2026.12.04). */
export function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/);
  const pb = String(b).split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0';
    const y = pb[i] ?? '0';
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    const c = Number.isNaN(nx) || Number.isNaN(ny) ? x.localeCompare(y) : nx - ny;
    if (c) return c < 0 ? -1 : 1;
  }
  return 0;
}

/** The newest listing that is 3 days old on `today` (history newest first: { date, entry }). */
export function listedBefore(history, today) {
  const cutoff = Date.parse(today) - 3 * DAY;
  return history.find((h) => Date.parse(h.date) <= cutoff) ?? null;
}

const npmName = (spec) => spec.replace(/^(@?[^@]+)@.*$/, '$1');
const npmVersion = (spec) => (/^@?[^@]+@(.+)$/.exec(spec) || [])[1] ?? null;
const bareCmd = (c) => String(c ?? '').replace(/^\.\//, '');
/** An archive on the npm registry (a platform package, like Grok's): its package name. */
export const npmTarballPackage = (url) => (/^https:\/\/registry\.npmjs\.org\/((?:@[^/]+\/)?[^/]+)\/-\//.exec(url) || [])[1] ?? null;

/**
 * The next pin of one agent, or { skip: why } when nothing changes. `listed` is the registry's agent.json as it was
 * 3 days ago and the day it got that version; `look` answers what needs the network:
 *   look.sha256(url) → hex of the download, look.npm(pkg, version) → { integrity, tarball, time }.
 */
export async function nextPin(id, pin, listed, today, look) {
  if (!listed) return { skip: 'no version listed for 3 days yet' };
  const reg = listed.entry;
  if (pin.published === null) return { skip: 'not pinned yet: a person decides its first pin (its note)' };
  if (compareVersions(reg.version, pin.version) <= 0) return { skip: `up to date (${pin.version})` };
  const published = listed.date.slice(0, 10);
  const next = { ...pin, version: reg.version, published };
  const dist = reg.distribution ?? {};
  if (pin.npm?.length) {
    const top = pin.npm[0];
    if (!dist.npx || npmName(dist.npx.package) !== top.package) return { skip: `the registry no longer starts it with npx ${top.package}: check by hand` };
    const version = npmVersion(dist.npx.package) ?? reg.version;
    const meta = await look.npm(top.package, version);
    if (!meta?.integrity) return { skip: `${top.package}@${version} is not on npm` };
    if (!meta.time || Date.parse(meta.time) >= Date.parse(today) - 3 * DAY) return { skip: `${top.package}@${version} was published ${meta.time ?? 'at an unknown time'}, less than 3 days ago` };
    // The packages after the first (an adapter can start another agent's CLI) keep their pins: they are that agent's
    // versions, moved on their own.
    next.npm = [{ ...top, version, integrity: meta.integrity }, ...pin.npm.slice(1)];
    return { next };
  }
  const binary = {};
  if (pin.brotli) {
    // A binary out of an npm platform package (Grok Build): the registry names the npx wrapper, whose version the
    // platform packages share.
    if (!dist.npx) return { skip: 'the registry no longer starts it with npx: check by hand' };
    const version = npmVersion(dist.npx.package) ?? reg.version;
    for (const [t, b] of Object.entries(pin.binary ?? {})) {
      const pkg = npmTarballPackage(b.archive);
      if (!pkg) return { skip: `${t}: ${b.archive} is not an npm package` };
      const meta = await look.npm(pkg, version);
      if (!meta?.tarball || !meta.integrity) return { skip: `${pkg}@${version} is not on npm` };
      if (!meta.time || Date.parse(meta.time) >= Date.parse(today) - 3 * DAY) return { skip: `${pkg}@${version} was published less than 3 days ago` };
      binary[t] = { archive: meta.tarball, sha256: await look.sha256(meta.tarball, meta.integrity) };
    }
  } else {
    if (!dist.binary) return { skip: 'the registry no longer has a binary for it: check by hand' };
    for (const t of TARGETS) {
      const b = dist.binary[t];
      if (!b) continue;
      if (bareCmd(b.cmd) !== pin.cmd) return { skip: `${t}: its command is now ${b.cmd}, pinned ${pin.cmd}: check by hand` };
      if (!/^https:\/\//.test(b.archive)) return { skip: `${t}: ${b.archive} is not https` };
      binary[t] = { archive: b.archive, sha256: /^[0-9a-f]{64}$/.test(b.sha256 ?? '') ? b.sha256 : await look.sha256(b.archive) };
    }
  }
  if (!Object.keys(binary).length) return { skip: 'no Linux build in the registry' };
  // A target the new version lacks drops out: the installer refuses it there.
  next.binary = binary;
  return { next };
}

// ---- The network (only what the pure part above asks for).

const ghHeaders = () => {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  return { accept: 'application/vnd.github+json', 'user-agent': 'dreamshift-acp-pins', ...(token ? { authorization: `Bearer ${token}` } : {}) };
};

/** A GET that tries again on a busy answer (429, 5xx) or a dropped connection: raw.githubusercontent.com answers 503
 *  now and then, and one such answer would hold an agent back for a week. */
export async function get(url, headers = {}, { tries = 4, pause = (n) => new Promise((r) => setTimeout(r, 2000 * n)), fetchFn = fetch } = {}) {
  for (let n = 1; ; n++) {
    let r;
    try {
      r = await fetchFn(url, { headers: { 'user-agent': 'dreamshift-acp-pins', ...headers } });
    } catch (e) {
      if (n >= tries) throw new Error(`${url}: ${e.message}`);
      await pause(n);
      continue;
    }
    if (r.ok) return r;
    if (n >= tries || !(r.status === 429 || r.status >= 500)) throw new Error(`${url}: HTTP ${r.status}`);
    await pause(n);
  }
}

async function json(url, headers = {}) {
  return (await get(url, headers)).json();
}

/** The registry's versions of an agent, newest first: the commits of its agent.json and the file at each. */
async function registryHistory(id) {
  const commits = await json(`https://api.github.com/repos/${REGISTRY}/commits?path=${encodeURIComponent(`${id}/agent.json`)}&per_page=30`, ghHeaders());
  return commits.map((c) => ({ date: c.commit.committer.date, sha: c.sha }));
}

async function entryAt(id, sha) {
  return json(`https://raw.githubusercontent.com/${REGISTRY}/${sha}/${id}/agent.json`);
}

/** The listing 3 days old: walks the history newest first and reads only the file it needs. */
async function listedFor(id, today) {
  const history = await registryHistory(id);
  const h = listedBefore(history, today);
  return h ? { date: h.date, entry: await entryAt(id, h.sha) } : null;
}

const look = {
  async npm(pkg, version) {
    const doc = await json(`https://registry.npmjs.org/${pkg.replace('/', '%2F')}`);
    const v = doc.versions?.[version];
    return v ? { integrity: v.dist?.integrity, tarball: v.dist?.tarball, time: doc.time?.[version] } : null;
  },
  /** sha256 of the download; with `integrity` (npm's sha512) the download must match it first. */
  async sha256(url, integrity) {
    const r = await get(url);
    const buf = Buffer.from(await r.arrayBuffer());
    if (integrity) {
      const [alg, want] = integrity.split('-');
      if (crypto.createHash(alg).update(buf).digest('base64') !== want) throw new Error(`${url}: does not match ${integrity}`);
    }
    return crypto.createHash('sha256').update(buf).digest('hex');
  },
};

async function main() {
  const write = process.argv.includes('--write');
  const today = new Date().toISOString().slice(0, 10);
  const pins = JSON.parse(fs.readFileSync(PIN_FILE, 'utf8'));
  const changes = [];
  const held = [];
  for (const [id, pin] of Object.entries(pins.agents)) {
    try {
      const r = await nextPin(id, pin, await listedFor(id, today), today, look);
      if (r.next) {
        changes.push(`- **${id}** ${pin.version} → ${r.next.version} (listed ${r.next.published})`);
        pins.agents[id] = r.next;
      } else if (!/^up to date/.test(r.skip)) held.push(`- ${id}: ${r.skip}`);
    } catch (e) {
      held.push(`- ${id}: ${e.message}`);
    }
  }
  if (changes.length) pins.checked = today;
  if (write && changes.length) fs.writeFileSync(PIN_FILE, `${JSON.stringify(pins, null, 2)}\n`);
  const out = [changes.length ? `New pins (each listed in the ACP registry for 3 days or more):\n\n${changes.join('\n')}` : 'Every pin is on the newest version listed for 3 days.'];
  if (held.length) out.push(`Not moved:\n\n${held.join('\n')}`);
  console.log(out.join('\n\n'));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
