import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isBrowserTest, modeTests, orderTestFiles, parseShard, planTestBatches, runtimeImportsOf, shardTestFiles, splitBrowserTests, testConcurrency, testGlobs, testRunArgs } from './mode-tests.mjs'

// Paths are made with node:path, so the cases run the same on every OS (CI is Linux; people run the selectors on
// Windows and macOS too).
const ROOT = path.resolve('/r')
const at = (p) => path.resolve(ROOT, p)
/** Repo-relative names with "/", the way a person reads them. */
const names = (list) => list.map((f) => path.relative(ROOT, f).split(path.sep).join('/')).sort()

const rawFiles = {
  'server/mode.ts': 'export const MODE = 1',
  'server/a.ts': "import { MODE } from './mode.ts'",
  'server/b.ts': "import './a.ts'",
  'server/envreader.ts': "export const srv = process.env.TASKDESK_MODE === 'server'",
  'server/typeonly.ts': "import type { MODE } from './mode.ts'; export type X = import('./a.ts').Y; export const ok = 1",
  'server/namedtypeonly.ts': "import { type MODE } from './mode.ts'; export const y = 2",
  'server/pure.ts': 'export const x = 1',
  'server/cycle1.ts': "import './cycle2.ts'",
  'server/cycle2.ts': "import './cycle1.ts'; import './pure.ts'",
  'server/direct.test.ts': "import './a.ts'",
  'server/deep.test.ts': "import './b.ts'",
  'server/envreader.test.ts': "import './envreader.ts'",
  'server/typeonly.test.ts': "import './typeonly.ts'; import './namedtypeonly.ts'",
  'server/pure.test.ts': "import './pure.ts'",
  'server/cycle.test.ts': "import './cycle1.ts'",
  'server/env.test.ts': "process.env.TASKDESK_MODE = 'server'",
  'server/spawn-mode.test.ts': "import { spawn } from 'node:child_process'; spawn('node', ['server/b.ts'])",
  'server/spawn-pure.test.ts': "import { spawn } from 'node:child_process'; spawn('git', ['status']); spawn('node', ['server/pure.ts'])",
}
const files = Object.fromEntries(Object.entries(rawFiles).map(([f, text]) => [at(f), text]))
const opts = { read: (f) => files[f], exists: (f) => f in files, modeFile: at('server/mode.ts'), root: ROOT }

test('a test depends on the mode when its runtime imports or spawned scripts reach mode.ts/TASKDESK_MODE (ignoring type-only imports and unrelated child_process)', () => {
  const tests = Object.keys(files).filter((f) => f.endsWith('.test.ts'))
  assert.deepEqual(names(modeTests(tests, opts)), ['server/deep.test.ts', 'server/direct.test.ts', 'server/env.test.ts', 'server/envreader.test.ts', 'server/spawn-mode.test.ts'])
  assert.deepEqual([...runtimeImportsOf(at('server/typeonly.ts'), opts.read, opts.exists)], [])
  assert.deepEqual([...runtimeImportsOf(at('server/namedtypeonly.ts'), opts.read, opts.exists)], [])
  assert.deepEqual(names([...runtimeImportsOf(at('server/a.ts'), opts.read, opts.exists)]), ['server/mode.ts'])
})

test('the test globs are the ones of `pnpm test`', () => {
  const globs = testGlobs({ scripts: { test: 'X=1 node --test --test-force-exit server/*.test.ts web/ui/*.test.ts site-reports/*.test.mjs' } })
  assert.deepEqual(globs, ['server/*.test.ts', 'web/ui/*.test.ts', 'site-reports/*.test.mjs'])
  assert.ok(testGlobs().length > 5)
})

test('real-Chrome and Xvfb tests are detected without misclassifying mode-tests.test.mjs itself', () => {
  const rawFake = {
    'server/pure.test.ts': "import './pure.ts'",
    'electron/platform.test.cjs': "p.findChrome('win32', env, () => false)",
    'scripts/mode-tests.test.mjs': 'const BIN = findChrome(); new ServerBrowser({})',
    'server/browser.test.ts': 'const BIN = findChrome(); new ServerBrowser({})',
    'server/realinput.test.ts': "spawn('Xvfb', ['-displayfd', '3'])",
  }
  const fake = Object.fromEntries(Object.entries(rawFake).map(([f, text]) => [at(f), text]))
  const read = (f) => fake[f]
  assert.equal(isBrowserTest(at('server/pure.test.ts'), read), false)
  assert.equal(isBrowserTest(at('electron/platform.test.cjs'), read), false)
  assert.equal(isBrowserTest(at('scripts/mode-tests.test.mjs'), read), false)
  assert.equal(isBrowserTest(at('server/browser.test.ts'), read), true)
  assert.equal(isBrowserTest(at('server/realinput.test.ts'), read), true)
  assert.deepEqual(
    splitBrowserTests(['server/pure.test.ts', 'electron/platform.test.cjs', 'scripts/mode-tests.test.mjs', 'server/browser.test.ts', 'server/realinput.test.ts'], { read, root: ROOT }),
    { main: ['server/pure.test.ts', 'electron/platform.test.cjs', 'scripts/mode-tests.test.mjs'], browser: ['server/browser.test.ts', 'server/realinput.test.ts'] },
  )
})

test('planTestBatches interleaves browser tests into one pass on large suites and caps concurrency on small ones', () => {
  const browserFiles = ['server/b1.test.ts', 'server/b2.test.ts', 'server/b3.test.ts']
  const manyMain = Array.from({ length: 60 }, (_, i) => `server/m${i}.test.ts`)
  const read = (f) => (path.basename(f).startsWith('b') ? 'new ServerBrowser({})' : 'export const x = 1')

  // Large suite: one single batch with browser tests spaced apart starting at index 0 (no trailing barrier).
  const largePlan = planTestBatches([...manyMain, ...browserFiles], { read, root: ROOT, cpus: 4, env: {} })
  assert.equal(largePlan.length, 1)
  assert.equal(largePlan[0].concurrency, 4)
  assert.equal(largePlan[0].files.length, 63)
  assert.equal(largePlan[0].files[0], 'server/b1.test.ts')
  const positions = browserFiles.map((b) => largePlan[0].files.indexOf(b))
  assert.ok(positions[1] - positions[0] >= 15, `expected spaced browser tests, got ${positions}`)
  assert.ok(positions[2] - positions[1] >= 15, `expected spaced browser tests, got ${positions}`)
  assert.ok(positions[2] < 50, `last browser test should not sit at the tail, got ${positions[2]}`)

  // Small browser-heavy batch: two batches so Chrome tests stay capped at concurrency 2.
  const smallPlan = planTestBatches(['server/m0.test.ts', 'server/m1.test.ts', ...browserFiles], { read, root: ROOT, cpus: 4, env: {} })
  assert.equal(smallPlan.length, 2)
  assert.deepEqual(smallPlan[0], { files: ['server/m0.test.ts', 'server/m1.test.ts'], concurrency: 4 })
  assert.deepEqual(smallPlan[1], { files: browserFiles, concurrency: 2 })

  // Single browser test: no Chrome-vs-Chrome contention possible, runs in one batch with browser test first.
  const oneBrowser = planTestBatches(['server/m0.test.ts', 'server/b1.test.ts'], { read, root: ROOT, cpus: 4, env: {} })
  assert.deepEqual(oneBrowser, [{ files: ['server/b1.test.ts', 'server/m0.test.ts'], concurrency: 4 }])

  assert.deepEqual(orderTestFiles(['m1', 'm2'], []), ['m1', 'm2'])
  assert.deepEqual(orderTestFiles([], ['b1', 'b2']), ['b1', 'b2'])
})

test('test concurrency scales up on 8-CPU runners while keeping 4-CPU runners at 4', () => {
  assert.equal(testConcurrency(2, {}), 4)
  assert.equal(testConcurrency(4, {}), 4)
  assert.equal(testConcurrency(8, {}), 7)
  assert.equal(testConcurrency(16, {}), 7)
  assert.equal(testConcurrency(8, { TASKDESK_TEST_CONCURRENCY: '5' }), 5)
})

test('parseShard validates 1-based i/n specs and shardTestFiles partitions files evenly with browser tests spread out', () => {
  assert.equal(parseShard(null), null)
  assert.equal(parseShard(''), null)
  assert.deepEqual(parseShard('2/4'), { index: 2, total: 4 })
  for (const bad of ['0/4', '5/4', '1/0', 'abc', '1/2/3']) {
    assert.throws(() => parseShard(bad), /Invalid --shard/)
  }

  const rawFake = {
    'server/b1.test.ts': 'new ServerBrowser({}); ' + 'x'.repeat(50000),
    'server/b2.test.ts': 'new ServerBrowser({}); ' + 'x'.repeat(20000),
    'server/b3.test.ts': 'findChrome(); ' + 'x'.repeat(10000),
    'server/heavy1.test.ts': 'a'.repeat(80000),
    'server/heavy2.test.ts': 'b'.repeat(60000),
    'server/heavy3.test.ts': 'c'.repeat(40000),
    'server/small1.test.ts': 'd'.repeat(1000),
    'server/small2.test.ts': 'e'.repeat(1000),
    'server/small3.test.ts': 'f'.repeat(1000),
  }
  const fake = Object.fromEntries(Object.entries(rawFake).map(([f, text]) => [at(f), text]))
  const rel = Object.keys(rawFake)
  const read = (f) => fake[f]
  const shards = [1, 2, 3].map((i) => shardTestFiles(rel, i, 3, { read, root: ROOT }))

  // Complete disjoint partition
  assert.deepEqual(shards.flat().sort(), [...rel].sort())
  // Each of the 3 shards gets exactly 1 browser test
  for (const s of shards) {
    assert.equal(s.filter((f) => isBrowserTest(at(f), read)).length, 1)
  }
  // Heaviest browser test (b1) and heaviest main test (heavy1) do not land on the same shard
  const shardOf = (name) => shards.findIndex((s) => s.includes(name))
  assert.notEqual(shardOf('server/b1.test.ts'), shardOf('server/heavy1.test.ts'))
})

// #4865: with --test-force-exit a test file's process could end before the end of its report reached the runner (on
// Linux and macOS the pipe is written asynchronously; nodejs/node#64833), so a failing test went unnamed and the counts
// changed from run to run. server/testenv.ts makes those writes blocking. Runs the exact arguments of `pnpm test`.
test('pnpm test reports every test of a file and names the one that fails, run after run', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mode-tests-forceexit-'))
  after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const file = path.join(tmp, 'many.test.mjs')
  fs.writeFileSync(file, "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nfor (let i = 1; i <= 300; i++) test(`case ${i}`, () => assert.ok(i !== 300, `case ${i} fails`))\n")
  const env = { ...process.env, TASKDESK_KIT_SECRETS: 'file' }
  delete env.NODE_TEST_CONTEXT // a runner of its own, as `pnpm test` is, not a child of this one
  const root = path.resolve(import.meta.dirname, '..')
  const runs = Array.from({ length: 5 }, () => {
    // TAP: its `# tests` line reads the same on Node 22 and on newer Node, whose default reporter is spec.
    const r = spawnSync(process.execPath, ['--test-reporter=tap', ...testRunArgs([file], 4)], { cwd: root, env, encoding: 'utf8' })
    const named = /^\s*not ok \d+ - case 300$/m.test(r.stdout)
    return `exit ${r.status}, ${/^# tests (\d+)/m.exec(r.stdout)?.[1]} tests, case 300 ${named ? 'named' : 'not named'}`
  })
  assert.deepEqual(runs, Array(5).fill('exit 1, 300 tests, case 300 named'))
})
