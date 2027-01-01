// "Create my server": the servers this app created and this computer has not joined yet (created-servers.json in the
// app's user data, mode 600). A server costs money until it is deleted, so it is listed here as soon as the provider
// gives its id (createflow.cjs onMade) and leaves the list only when this computer joined it (main.cjs, the join that
// copies it into server.json) or the person says they deleted it. setup.json is not enough: Esc on the watch page, a
// watcher that ends (tampered, gone, expired) or a crash forget it. main.cjs shows a notice at start and a menu item
// per entry. Never a token in here: provider, id, name, console address, when, and Hostinger's script id (it holds the
// setup token until it is deleted). Tested in createdlist.test.cjs.
'use strict';

const fs = require('node:fs');

const FIELDS = ['provider', 'id', 'name', 'consoleUrl', 'at', 'ip', 'scriptId', 'scriptDropped'];

function clean(e) {
  if (!e || typeof e !== 'object' || typeof e.provider !== 'string' || !e.provider || e.id == null || String(e.id) === '') return null;
  const out = {};
  for (const k of FIELDS) if (e[k] !== undefined && e[k] !== null && e[k] !== '') out[k] = k === 'id' || k === 'scriptId' ? String(e[k]) : e[k];
  if (out.consoleUrl && !/^https:\/\//.test(String(out.consoleUrl))) delete out.consoleUrl;
  return out;
}

const same = (a, b) => a.provider === b.provider && String(a.id) === String(b.id);

/** The list in `file`: read() → entries, add(entry), update(provider, id, patch), remove(provider, id). */
function createdList(file) {
  function read() {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(list) ? list.map(clean).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  function write(list) {
    if (!list.length) return void fs.rmSync(file, { force: true });
    // Loaded here, not at the top: the phone apps run this file without it and keep
    // their data in memory (scripts/phonesetup-bundle.mjs).
    require('./writeatomic.cjs').writeFileAtomic(file, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
  }
  return {
    read,
    add(entry) {
      const e = clean(entry);
      if (!e) return;
      const list = read();
      const i = list.findIndex((x) => same(x, e));
      if (i >= 0) list[i] = { ...list[i], ...e, at: list[i].at || e.at };
      else list.push(e);
      write(list);
    },
    update(provider, id, patch) {
      const list = read();
      const i = list.findIndex((x) => same(x, { provider, id }));
      if (i < 0) return;
      list[i] = clean({ ...list[i], ...patch, provider, id }) || list[i];
      write(list);
    },
    remove(provider, id) {
      const list = read();
      const rest = list.filter((x) => !same(x, { provider, id }));
      if (rest.length !== list.length) write(rest);
    },
  };
}

/** In memory (tests, and a flow without a file). */
function memoryList() {
  let list = [];
  return {
    read: () => list.map((e) => ({ ...e })),
    add(entry) {
      const e = clean(entry);
      if (!e) return;
      const i = list.findIndex((x) => same(x, e));
      if (i >= 0) list[i] = { ...list[i], ...e, at: list[i].at || e.at };
      else list.push(e);
    },
    update(provider, id, patch) {
      const i = list.findIndex((x) => same(x, { provider, id }));
      if (i >= 0) list[i] = clean({ ...list[i], ...patch, provider, id }) || list[i];
    },
    remove(provider, id) {
      list = list.filter((x) => !same(x, { provider, id }));
    },
  };
}

module.exports = { createdList, memoryList };
