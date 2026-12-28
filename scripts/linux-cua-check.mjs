// CI (Desktop app (Linux)): Cua Driver's real install as the desktop app does it (electron/cuadriver.cjs), like
// scripts/windows-cua-check.mjs: the newest stable release out for 3 days from GitHub, checked against SHA256SUMS and
// GitHub's digests, the tarball's listing checked, unpacked by the system's tar into Dreamshift's own folder in a home
// of its own, and `cua-driver --version` answers. Then a second check updates nothing.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createKeeper, linuxRoot } = require('../electron/cuadriver.cjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cua-ci-'));
// A home of its own and a PATH without one of the runner's: the app's own install, never a driver found elsewhere.
const env = { ...process.env, HOME: home, PATH: '/usr/bin:/bin' };
const token = process.env.GH_TOKEN;
const fetchImpl = (url, opts = {}) => (token && String(url).startsWith('https://api.github.com/') ? fetch(url, { ...opts, headers: { ...opts.headers, authorization: `Bearer ${token}` } }) : fetch(url, opts));
const keeper = createKeeper({ platform: 'linux', env, home, stateFile: path.join(home, 'state.json'), fetchImpl, log: (m) => console.log(`cua: ${m}`) });
const r = await keeper.check();
console.log(JSON.stringify(r));
if (r.did !== 'installed') throw new Error(`expected an install, got ${JSON.stringify(r)}`);
const exe = keeper.path();
if (!exe || !exe.startsWith(linuxRoot(home) + path.sep)) throw new Error(`driver not in Dreamshift's folder: ${exe}`);
const again = await keeper.check();
if (again.did !== 'nothing' || again.version !== r.version) throw new Error(`second check: ${JSON.stringify(again)}`);
const left = fs.readdirSync(linuxRoot(home)).filter((d) => d !== r.version && d !== 'current');
if (left.length) throw new Error(`left behind: ${left.join(', ')}`);
console.log(`ok: ${exe} (${r.version})`);
