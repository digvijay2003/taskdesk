// The move from the layout before the rename (lib/migrate.mjs): a home with every old piece, one `_migrate`.
// Never macOS's real `security`: every child gets the file store and a fake first on the PATH that notes its calls.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { COMPAT_UNTIL, renameStore, rewriteText, shimText } from '../lib/migrate.mjs'

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BIN = path.join(KIT, 'bin', 'dreamshift')
/** The command's old name (kit/lib/cliname.mjs): the links named taskdesk lead to it. */
const TD_BIN = path.join(KIT, 'bin', 'taskdesk')
const OLD = 'claude-kit'
const OLD_ENV = 'CLAUDE_KIT_'
const FAKE = fs.mkdtempSync(path.join(os.tmpdir(), 'td-migrate-bin-'))
fs.writeFileSync(path.join(FAKE, 'security'), '#!/bin/sh\necho "$1" >> "$SECURITY_CALLS"\nexit 44\n', { mode: 0o755 })
/** env, once its PATH finds the fake `security` and never the real one. The fake notes each subcommand in SECURITY_CALLS. */
function withFake(env) {
  assert.equal(spawnSync('/bin/sh', ['-c', 'command -v security'], { env, encoding: 'utf8' }).stdout.trim(), path.join(FAKE, 'security'))
  return env
}
const calls = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [])
const CALLS = path.join(FAKE, 'calls')
/** Every child's environment: the file store, and the fake first on the PATH. */
const ENV = withFake({ ...process.env, PATH: `${FAKE}:${process.env.PATH}`, SECURITY_CALLS: CALLS, TASKDESK_KIT_SECRETS: 'file' })
test.after(() => fs.rmSync(FAKE, { recursive: true, force: true }))

test('rewriteText and renameStore (pure)', () => {
  assert.equal(rewriteText(`@~/Source/${OLD}/assets/server-claude.md`, '/opt/taskdesk/kit'), '@/opt/taskdesk/kit/assets/server-claude.md')
  assert.equal(rewriteText(`'/usr/bin/node' '/opt/taskdesk/kit/bin/${OLD}' headers x`), `'/usr/bin/node' '/opt/taskdesk/kit/bin/taskdesk' headers x`)
  assert.equal(rewriteText(`\${HOME}/.config/${OLD}/google`), '${HOME}/.config/taskdesk/google')
  assert.equal(rewriteText(`<!-- ${OLD}:start -->`), '<!-- taskdesk:start -->')
  assert.equal(rewriteText(`${OLD_ENV}GATEWAY_PORT=7392`), 'TASKDESK_KIT_GATEWAY_PORT=7392')
  assert.deepEqual(renameStore({ [OLD]: { A: '1', [`${OLD_ENV}GATEWAY_TOKEN`]: 't' }, other: { b: '2' }, taskdesk: { A: 'new' } }), {
    taskdesk: { A: 'new', TASKDESK_KIT_GATEWAY_TOKEN: 't' },
    other: { b: '2' },
  })
})

test('_migrate moves an old home and is a no-op the second time', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-migrate-'))
  const old = path.join(home, '.config', OLD)
  fs.mkdirSync(path.join(old, 'google'), { recursive: true })
  fs.writeFileSync(path.join(old, 'connectors.json'), JSON.stringify({ g: { env: { DIR: `\${HOME}/.config/${OLD}/google` } } }))
  fs.writeFileSync(path.join(old, 'secrets.json'), JSON.stringify({ [OLD]: { LINEAR_API_KEY: 'k', [`${OLD_ENV}GATEWAY_TOKEN`]: 'gw' }, acme: { x: 'y' } }))
  fs.writeFileSync(path.join(old, 'gateway.env'), `${OLD_ENV}GATEWAY_PORT=7392\n`)
  fs.writeFileSync(path.join(old, 'google', 'a@example.com.json'), '{}')
  fs.mkdirSync(path.join(home, '.config', 'taskdesk'), { recursive: true })
  fs.writeFileSync(path.join(home, '.config', 'taskdesk', 'private-denylist.txt'), 'x\n')
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true })
  fs.mkdirSync(path.join(home, 'Source'))
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true })
  fs.symlinkSync(KIT, path.join(home, 'Source', OLD))
  fs.symlinkSync(path.join(KIT, 'bin', 'taskdesk'), path.join(home, '.local', 'bin', OLD))
  fs.symlinkSync(path.join(home, 'Source', OLD, 'coordinator', 'skills', 'subagents'), path.join(home, '.claude', 'skills', 'subagents'))
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { x: { headersHelper: `'/usr/bin/node' '${KIT}/bin/${OLD}' headers x` } } }))
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), `# Mine\n@~/Source/${OLD}/assets/server-claude.md\nConnectors: \`${OLD} add x\`\n`)

  const env = { ...ENV, HOME: home }
  delete env.TASKDESK_KIT_HOME
  const r = spawnSync(process.execPath, [BIN, '_migrate'], { env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /\.config\/taskdesk/)

  const cdir = path.join(home, '.config', 'taskdesk')
  assert.equal(fs.lstatSync(old).isSymbolicLink(), true, 'old folder moved (only the link is left)')
  assert.equal(fs.readFileSync(path.join(cdir, 'private-denylist.txt'), 'utf8'), 'x\n', 'what was there stays')
  assert.equal(JSON.parse(fs.readFileSync(path.join(cdir, 'connectors.json'), 'utf8')).g.env.DIR, '${HOME}/.config/taskdesk/google')
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cdir, 'secrets.json'), 'utf8')), { taskdesk: { LINEAR_API_KEY: 'k', TASKDESK_KIT_GATEWAY_TOKEN: 'gw' }, acme: { x: 'y' } })
  assert.equal(fs.readFileSync(path.join(cdir, 'gateway.env'), 'utf8'), 'TASKDESK_KIT_GATEWAY_PORT=7392\n')
  assert.ok(fs.existsSync(path.join(cdir, 'google', 'a@example.com.json')))
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')).mcpServers.x.headersHelper, `'/usr/bin/node' '${KIT}/bin/taskdesk' headers x`)
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8'), `# Mine\n@${KIT}/assets/server-claude.md\nConnectors: \`taskdesk add x\`\n`)
  assert.equal(fs.readlinkSync(path.join(home, '.claude', 'skills', 'subagents')), path.join(KIT, 'coordinator', 'skills', 'subagents'))
  assert.equal(fs.existsSync(path.join(home, 'Source', OLD)), false)
  assert.equal(fs.readlinkSync(path.join(home, '.local', 'bin', 'taskdesk')), TD_BIN)
  // The command's new name next to it, to the same kit (cliname.mjs).
  assert.equal(fs.readlinkSync(path.join(home, '.local', 'bin', 'dreamshift')), BIN)
  // The old names stay as links for people's own scripts: the folder as a link, the command as a shim.
  assert.equal(fs.readlinkSync(old), cdir, 'old folder is a link to the new one')
  assert.equal(fs.readFileSync(path.join(old, 'gateway.env'), 'utf8'), 'TASKDESK_KIT_GATEWAY_PORT=7392\n', 'old paths still read')
  const shim = path.join(home, '.local', 'bin', OLD)
  assert.equal(fs.lstatSync(shim).isFile(), true, 'old command is a shim, not the old link')
  assert.match(fs.readFileSync(shim, 'utf8'), new RegExp(COMPAT_UNTIL))

  const again = spawnSync(process.execPath, [BIN, '_migrate'], { env, encoding: 'utf8' })
  assert.equal(again.status, 0, again.stderr)
  assert.equal(again.stdout, '', 'nothing left to move')
  assert.equal(fs.readlinkSync(old), cdir, 'the link stays')

  // The shim runs taskdesk (the one next to it), with the arguments.
  const run = spawnSync('sh', [shim, 'help'], { env, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /taskdesk/)
  assert.deepEqual(calls(CALLS), [], 'no security with the file store')
  fs.rmSync(home, { recursive: true, force: true })
})

test('the move runs `security` on macOS with the Keychain, never with the file store (TASKDESK_KIT_SECRETS=file)', () => {
  for (const [store, want] of [[undefined, ['dump-keychain']], ['file', []]]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-migrate-kc-'))
    fs.mkdirSync(path.join(home, '.config', OLD), { recursive: true })
    fs.writeFileSync(path.join(home, '.config', OLD, 'secrets.json'), JSON.stringify({ [OLD]: { A: 'k' } }))
    // macOS on every platform, and only the fake on the PATH: the real tool cannot run, also without the file store.
    const env = withFake({ HOME: home, PATH: FAKE, SECURITY_CALLS: path.join(home, 'calls'), ...(store && { TASKDESK_KIT_SECRETS: store }) })
    const code = `Object.defineProperty(process, 'platform', { value: 'darwin' }); (await import(${JSON.stringify(path.join(KIT, 'lib', 'migrate.mjs'))})).migrate()`
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.config', 'taskdesk', 'secrets.json'), 'utf8')), { taskdesk: { A: 'k' } })
    assert.deepEqual(calls(env.SECURITY_CALLS), want, `security calls with TASKDESK_KIT_SECRETS=${store}`)
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('an install that moved before the links existed gets them; none overwrites a file of the person; gone after the date', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-compat-'))
  const cdir = path.join(home, '.config', 'taskdesk')
  fs.mkdirSync(cdir, { recursive: true })
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true })
  fs.symlinkSync(TD_BIN, path.join(home, '.local', 'bin', 'taskdesk'))
  const env = { ...ENV, HOME: home }
  delete env.TASKDESK_KIT_HOME
  const r = spawnSync(process.execPath, [BIN, '_migrate'], { env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readlinkSync(path.join(home, '.config', OLD)), cdir)
  assert.ok(fs.readFileSync(path.join(home, '.local', 'bin', OLD), 'utf8').includes('taskdesk-compat-shim'))

  // A claude-kit of the person's own stays as it is.
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'td-compat-'))
  fs.mkdirSync(path.join(home2, '.config', 'taskdesk'), { recursive: true })
  fs.mkdirSync(path.join(home2, '.local', 'bin'), { recursive: true })
  fs.writeFileSync(path.join(home2, '.local', 'bin', OLD), '#!/bin/sh\necho mine\n', { mode: 0o755 })
  spawnSync(process.execPath, [BIN, '_migrate'], { env: { ...env, HOME: home2 }, encoding: 'utf8' })
  assert.equal(fs.readFileSync(path.join(home2, '.local', 'bin', OLD), 'utf8'), '#!/bin/sh\necho mine\n')

  // After the date the next start takes ours away again.
  const after = spawnSync(process.execPath, ['--input-type=module', '-e', `import { ensureCompat } from ${JSON.stringify(path.join(KIT, 'lib', 'migrate.mjs'))}; console.log(String(ensureCompat(new Date('2099-01-01')).length))`], { env, encoding: 'utf8' })
  assert.equal(after.status, 0, after.stderr)
  assert.equal(after.stdout.trim(), '2')
  assert.equal(fs.existsSync(path.join(home, '.config', OLD)), false)
  assert.equal(fs.existsSync(path.join(home, '.local', 'bin', OLD)), false)
  assert.ok(fs.existsSync(cdir), 'the real folder stays')
  assert.deepEqual(calls(CALLS), [], 'no security with the file store')
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(home2, { recursive: true, force: true })
})

test('shimText quotes the path', () => {
  assert.match(shimText("/opt/it's/bin/taskdesk", '2027-06-30'), /exec '\/opt\/it'\\''s\/bin\/taskdesk' "\$@"/)
})

test('a desktop app install that never had claude-kit gets no claude-kit shim (#5760)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-compat-fresh-'))
  fs.mkdirSync(path.join(home, '.config', 'taskdesk'), { recursive: true })
  const env = { ...ENV, HOME: home }
  delete env.TASKDESK_KIT_HOME
  // Twice: the folder link the first start makes must not count as an old install at the next.
  for (let i = 0; i < 2; i++) {
    const r = spawnSync(process.execPath, [BIN, '_migrate'], { env, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
  }
  assert.equal(fs.existsSync(path.join(home, '.local', 'bin', OLD)), false)
  fs.rmSync(home, { recursive: true, force: true })
})
