// Entry points run through a linked folder: since the move to the Dreamshift folders (#4763), /opt/taskdesk,
// /srv/taskdesk and ~/.taskdesk are links to their new names, and units, hooks and scripts still name the old paths.
// Node resolves import.meta.url through the link, so a "am I the main module?" check against path.resolve(argv[1])
// was false there: every kit hook did nothing and the server browser's host exited at once (#5168).
// scans: server/* scripts/* scripts/server/* deploy/* kit/hooks/* kit/lib/* kit/bin/*
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO = path.resolve(KIT, '..')
const CLAUDE = ['Cla', 'ude'].join('') // keeps this file itself free of the literal phrase

test('a hook started through a linked folder still runs (no-ai-attribution blocks)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mainlink-'))
  try {
    const link = path.join(tmp, 'kit')
    fs.symlinkSync(KIT, link)
    const call = { tool_name: 'Bash', tool_input: { command: `git commit -m "Fix\n\nCo-Authored-By: ${CLAUDE} <x@y>"` } }
    const r = spawnSync(process.execPath, [path.join(link, 'hooks', 'no-ai-attribution.mjs')], { input: JSON.stringify(call), encoding: 'utf8' })
    assert.equal(r.status, 2, `the hook must block through the link too (stderr: ${r.stderr})`)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('entry points compare filesystem paths and resolve links where required', () => {
  const linkDirs = ['server', 'scripts/server', 'kit/hooks', 'kit/lib', 'kit/bin']
  const rawFileUrl = /import\.meta\.url\s*===\s*`file:\/\/\$\{process\.argv\[1\]\}`/
  const unresolvedPath = /path\.resolve\(process\.argv\[1\]\)\s*===\s*fileURLToPath\(import\.meta\.url\)|fileURLToPath\(import\.meta\.url\)\s*===\s*path\.resolve\(process\.argv\[1\]\)/
  const hits = []
  for (const d of [...linkDirs, 'scripts', 'deploy']) {
    const dir = path.join(REPO, d)
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f)
      if (!fs.statSync(p).isFile() || !/\.(mjs|ts|cjs|js)$|^[a-z-]+$/.test(f)) continue
      const source = fs.readFileSync(p, 'utf8')
      if (rawFileUrl.test(source) || (linkDirs.includes(d) && unresolvedPath.test(source))) hits.push(path.relative(REPO, p))
    }
  }
  assert.deepEqual(hits, [], 'use fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)')
})
