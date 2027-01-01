// The move to the Dreamshift folder names (lib/dreamshift-paths.cjs): every state a folder pair can be in, the failures
// (another file system, no permission, a link that cannot be made, a folder made again mid-move), the Claude Code
// session folders, the resolver `pick` and its shell twin, and the CLI on a throwaway home. Only temp folders.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import dsp from '../lib/dreamshift-paths.cjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const LIB = path.join(ROOT, 'kit', 'lib', 'dreamshift-paths.cjs')
const SH = path.join(ROOT, 'scripts', 'dreamshift-paths.sh')

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ds-paths-')))
const pairOf = (dir) => ({ what: 'data', old: path.join(dir, '.taskdesk'), new: path.join(dir, '.dreamshift') })
const write = (f, text = 'x', mode = 0o600) => {
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text, { mode })
}
/** A data folder as a Mac or server has it: files, a sub folder, a link inside, a SQLite pair, private modes. */
function fill(dir) {
  write(path.join(dir, 'tasks.json'), '[{"id":"t1"}]')
  write(path.join(dir, 'uploads', 'a.png'), 'png')
  write(path.join(dir, 'db.sqlite'), 'db')
  write(path.join(dir, 'db.sqlite-wal'), 'wal')
  fs.symlinkSync('tasks.json', path.join(dir, 'tasks.link'))
  fs.chmodSync(dir, 0o700)
}
const isRelLinkTo = (p, target) => fs.lstatSync(p).isSymbolicLink() && !path.isAbsolute(fs.readlinkSync(p)) && fs.realpathSync(p) === fs.realpathSync(target)
/** The shell twin of pick (scripts/dreamshift-paths.sh). */
const shPick = (o, n) => spawnSync('bash', ['-c', `. "${SH}"; td_pick "$1" "$2"`, 'x', o, n], { encoding: 'utf8' }).stdout.trim()

test('pick: the new name only once the old one is our link to it; the shell rule says the same', () => {
  const d = tmp()
  const p = pairOf(d)
  const both = (want, why) => {
    assert.equal(dsp.pick(p.old, p.new), want, why)
    assert.equal(shPick(p.old, p.new), want, `shell: ${why}`)
  }
  both(p.old, 'neither: the old name (whatever makes it first makes what the move takes along)')
  fs.mkdirSync(p.old)
  both(p.old, 'only the old folder')
  fs.mkdirSync(p.new)
  write(path.join(p.new, 'x'))
  both(p.old, 'both real: the old one stays in use, never flips to the other')
  fs.rmSync(p.new, { recursive: true })
  fs.renameSync(p.old, p.new)
  both(p.new, 'only the new folder')
  fs.symlinkSync('.dreamshift', p.old)
  both(p.new, 'moved')
  fs.unlinkSync(p.old)
  fs.mkdirSync(path.join(d, 'elsewhere'))
  fs.symlinkSync('elsewhere', p.old)
  both(p.old, 'a link of the person to somewhere else')
  assert.equal(dsp.homeDataDir(d), p.old)
  fs.rmSync(d, { recursive: true })
})

test('old folder only: renamed, the old name a relative link, every file and mode the same', () => {
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  const before = dsp.treeDiff(p.old, p.old)
  assert.equal(before, null)
  const snapshot = fs.mkdtempSync(path.join(d, 'snap-'))
  spawnSync('cp', ['-pPR', `${p.old}/.`, snapshot])
  const ino = fs.statSync(p.old).ino
  assert.equal(dsp.inspect(p), 'todo')
  const r = dsp.moveOne(p)
  assert.equal(r.result, 'moved', r.error)
  assert.equal(fs.statSync(p.new).ino, ino, 'a rename: the same folder, open files keep working')
  assert.ok(isRelLinkTo(p.old, p.new))
  assert.equal(fs.readlinkSync(p.old), '.dreamshift')
  assert.equal(dsp.treeDiff(snapshot, p.new), null)
  assert.equal(fs.statSync(p.new).mode & 0o777, 0o700)
  assert.equal(fs.readFileSync(path.join(p.old, 'tasks.json'), 'utf8'), '[{"id":"t1"}]', 'the old path still reads')
  assert.equal(dsp.inspect(p), 'moved')
  assert.equal(dsp.moveOne(p).result, 'kept', 'a second run changes nothing')
  assert.equal(dsp.homeDataDir(d), p.new)
  fs.rmSync(d, { recursive: true })
})

test('fresh (neither), a symlink already there, the new folder only (an earlier run stopped before the link)', () => {
  const d = tmp()
  const p = pairOf(d)
  assert.equal(dsp.moveOne(p).result, 'kept')
  assert.ok(!fs.existsSync(p.old) && !fs.existsSync(p.new), 'nothing is made for a fresh install')
  fs.mkdirSync(p.new)
  write(path.join(p.new, 'f'))
  assert.equal(dsp.inspect(p), 'link-missing')
  assert.equal(dsp.moveOne(p).result, 'linked')
  assert.ok(isRelLinkTo(p.old, p.new))
  assert.equal(dsp.moveOne(p).result, 'kept')
  fs.rmSync(d, { recursive: true })
})

test('both present: nothing moves, both stay as they are; an empty new folder or a reverse link does not count', () => {
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  write(path.join(p.new, 'other.txt'), 'theirs')
  assert.equal(dsp.inspect(p), 'conflict')
  const r = dsp.moveOne(p)
  assert.equal(r.result, 'kept')
  assert.ok(fs.lstatSync(p.old).isDirectory() && !fs.lstatSync(p.old).isSymbolicLink())
  assert.equal(fs.readFileSync(path.join(p.new, 'other.txt'), 'utf8'), 'theirs')
  assert.match(dsp.describe(r).join('\n'), /both are there/)
  assert.equal(dsp.pick(p.old, p.new), p.old)
  fs.rmSync(p.new, { recursive: true })
  fs.mkdirSync(p.new)
  assert.equal(dsp.inspect(p), 'empty-new')
  assert.equal(dsp.moveOne(p).result, 'moved')
  assert.ok(isRelLinkTo(p.old, p.new))
  // The other way round (someone linked the new name to the old folder): the link goes, the folder moves.
  const e = pairOf(path.join(d, 'e'))
  fill(e.old)
  fs.symlinkSync('.taskdesk', e.new)
  assert.equal(dsp.inspect(e), 'reverse')
  assert.equal(dsp.moveOne(e).result, 'moved')
  assert.ok(isRelLinkTo(e.old, e.new) && !fs.lstatSync(e.new).isSymbolicLink())
  fs.rmSync(d, { recursive: true })
})

test('a link or file of the person at the old name, and a mount point, are left alone', () => {
  const d = tmp()
  const p = pairOf(d)
  fs.mkdirSync(path.join(d, 'disk'))
  fs.symlinkSync('disk', p.old)
  assert.equal(dsp.inspect(p), 'foreign')
  assert.equal(dsp.moveOne(p).result, 'kept')
  assert.equal(fs.readlinkSync(p.old), 'disk')
  assert.ok(!fs.existsSync(p.new))
  fs.unlinkSync(p.old)
  write(p.old, 'a file')
  assert.equal(dsp.inspect(p), 'foreign')
  // A mount point: its device differs from its parent's (faked through the fs).
  fs.rmSync(p.old)
  fs.mkdirSync(p.old)
  const fake = { ...fs, statSync: (f, o) => (f === p.old ? { ...fs.statSync(f, o), dev: -1 } : fs.statSync(f, o)) }
  fake.realpathSync = fs.realpathSync
  assert.equal(dsp.inspect(p, fake), 'mount')
  assert.equal(dsp.moveOne(p, { fs: fake }).result, 'kept')
  assert.ok(fs.lstatSync(p.old).isDirectory())
  fs.rmSync(d, { recursive: true })
})

/** fs with renameSync of the old folder to the new name failing with `code` (other renames work). */
const failingRename = (p, code) => {
  const f = { ...fs }
  f.realpathSync = fs.realpathSync
  f.renameSync = (a, b) => {
    if (a === p.old && b === p.new) throw Object.assign(new Error(`${code}: rename`), { code })
    return fs.renameSync(a, b)
  }
  return f
}

test('another file system: copied, every file compared, the original kept aside, the old name linked', () => {
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  const r = dsp.moveOne(p, { fs: failingRename(p, 'EXDEV') })
  assert.equal(r.result, 'moved', r.error)
  assert.ok(isRelLinkTo(p.old, p.new))
  const kept = `${p.old}.before-dreamshift`
  assert.ok(fs.statSync(kept).isDirectory(), 'the original stays until a person deletes it')
  assert.equal(dsp.treeDiff(kept, p.new), null)
  assert.ok(!fs.existsSync(`${p.new}.dreamshift-partial`))
  assert.match(r.notes.join('\n'), /another file system/)
  fs.rmSync(d, { recursive: true })
})

test('another file system, the copy differs: our copy goes, the old folder stays untouched and in use', () => {
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  const bad = (from, to) => {
    spawnSync('cp', ['-pPR', from, to])
    fs.writeFileSync(path.join(to, 'tasks.json'), 'changed')
  }
  const r = dsp.moveOne(p, { fs: failingRename(p, 'EXDEV'), copy: bad })
  assert.equal(r.result, 'failed')
  assert.match(r.error, /copy differs/)
  assert.ok(fs.lstatSync(p.old).isDirectory() && !fs.lstatSync(p.old).isSymbolicLink())
  assert.equal(fs.readFileSync(path.join(p.old, 'tasks.json'), 'utf8'), '[{"id":"t1"}]')
  assert.ok(!fs.existsSync(p.new) && !fs.existsSync(`${p.new}.dreamshift-partial`))
  // A copy left halfway by a crashed run is ours: the next run takes it away.
  fs.mkdirSync(`${p.new}.dreamshift-partial`)
  assert.equal(dsp.moveOne(p).result, 'moved')
  assert.ok(!fs.existsSync(`${p.new}.dreamshift-partial`))
  fs.rmSync(d, { recursive: true })
})

test('permission denied: nothing changes, tried again next time', () => {
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  const r = dsp.moveOne(p, { fs: failingRename(p, 'EACCES') })
  assert.equal(r.result, 'failed')
  assert.ok(fs.lstatSync(p.old).isDirectory() && !fs.existsSync(p.new))
  assert.match(dsp.describe(r).join('\n'), /old folder stays in use/)
  if (process.getuid?.() !== 0) {
    // The real thing: the parent folder is read-only.
    const q = pairOf(path.join(d, 'ro'))
    fill(q.old)
    fs.chmodSync(path.dirname(q.old), 0o555)
    try {
      assert.equal(dsp.moveOne(q).result, 'failed')
      assert.ok(fs.lstatSync(q.old).isDirectory() && !fs.existsSync(q.new))
    } finally {
      fs.chmodSync(path.dirname(q.old), 0o755)
    }
  }
  fs.rmSync(d, { recursive: true })
})

test('the link cannot be made: the folder is renamed back, the old path stays intact', () => {
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  const f = { ...fs, realpathSync: fs.realpathSync, symlinkSync: () => { throw Object.assign(new Error('EPERM: symlink'), { code: 'EPERM' }) } }
  const r = dsp.moveOne(p, { fs: f })
  assert.equal(r.result, 'failed')
  assert.ok(fs.lstatSync(p.old).isDirectory() && !fs.lstatSync(p.old).isSymbolicLink())
  assert.ok(!fs.existsSync(p.new))
  assert.equal(fs.readFileSync(path.join(p.old, 'tasks.json'), 'utf8'), '[{"id":"t1"}]')
  fs.rmSync(d, { recursive: true })
})

test('a process makes the old folder again in the instant between rename and link: its files join the new folder', () => {
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  const f = { ...fs, realpathSync: fs.realpathSync }
  f.renameSync = (a, b) => {
    fs.renameSync(a, b)
    if (a === p.old && b === p.new) {
      write(path.join(p.old, 'update.lock', 'pid'), '42')
      write(path.join(p.old, 'tasks.json'), 'late')
    }
  }
  const r = dsp.moveOne(p, { fs: f })
  assert.equal(r.result, 'moved', r.error)
  assert.ok(isRelLinkTo(p.old, p.new))
  assert.equal(fs.readFileSync(path.join(p.new, 'update.lock', 'pid'), 'utf8'), '42')
  assert.equal(fs.readFileSync(path.join(p.new, 'tasks.json'), 'utf8'), '[{"id":"t1"}]', 'the moved file wins')
  const left = fs.readdirSync(d).find((n) => n.startsWith('.taskdesk.left-'))
  assert.ok(left, 'the clashing one is kept aside')
  assert.equal(fs.readFileSync(path.join(d, left, 'tasks.json'), 'utf8'), 'late')
  fs.rmSync(d, { recursive: true })
})

test('Claude Code session folders that started in a moved folder follow it; others stay', () => {
  const home = tmp()
  const proj = path.join(home, '.claude', 'projects')
  const session = (name, cwd, file = 's1.jsonl') => write(path.join(proj, name, file), `${JSON.stringify({ type: 'user', cwd, sessionId: 's1' })}\n`)
  const old = path.join(home, '.taskdesk')
  session(dsp.projectName(`${old}/app`), `${old}/app`)
  session(dsp.projectName(old), old)
  session(dsp.projectName(`${old}-mirror/x`), `${old}-mirror/x`) // a sibling folder: same prefix, not ours
  session(dsp.projectName(`${home}/Source/app`), `${home}/Source/app`)
  session(dsp.projectName(`${old}/taken`), `${old}/taken`)
  session(dsp.projectName(`${old}/taken`), `${old}/taken`, 'same.jsonl')
  write(path.join(proj, dsp.projectName(`${home}/.dreamshift/taken`), 'same.jsonl'), 'newer')
  fill(old)
  const later = new Date(Date.now() + 10 * 60 * 1000) // the transcripts are not being written any more by then
  const { results, sessions } = dsp.movePerson(home, { now: later })
  assert.equal(results.find((r) => r.what === 'data').result, 'moved')
  const names = fs.readdirSync(proj)
  assert.ok(names.includes(dsp.projectName(`${home}/.dreamshift/app`)))
  assert.ok(names.includes(dsp.projectName(`${home}/.dreamshift`)))
  assert.ok(!names.includes(dsp.projectName(`${old}/app`)))
  assert.ok(names.includes(dsp.projectName(`${old}-mirror/x`)), 'the sibling keeps its name')
  assert.ok(names.includes(dsp.projectName(`${home}/Source/app`)))
  // The new name taken: what it lacks joins it, a file of the same name stays where it was.
  const taken = path.join(proj, dsp.projectName(`${home}/.dreamshift/taken`))
  assert.ok(fs.existsSync(path.join(taken, 's1.jsonl')))
  assert.equal(fs.readFileSync(path.join(taken, 'same.jsonl'), 'utf8'), 'newer')
  assert.ok(fs.existsSync(path.join(proj, dsp.projectName(`${old}/taken`), 'same.jsonl')))
  assert.match(sessions.join('\n'), /1 of the same name kept/)
  // And Claude Code's own rule names the physical path: what it computes from the new folder is what we renamed to.
  assert.ok(fs.existsSync(path.join(proj, dsp.projectName(fs.realpathSync(path.join(old, 'uploads')).replace(/\/uploads$/, '')), 's1.jsonl')))
  fs.rmSync(home, { recursive: true })
})

test('a session folder written to just now waits; a later start moves it (the folder itself moved already)', () => {
  const home = tmp()
  const proj = path.join(home, '.claude', 'projects')
  const old = path.join(home, '.taskdesk')
  const name = dsp.projectName(`${old}/app`)
  write(path.join(proj, name, 's1.jsonl'), `${JSON.stringify({ cwd: `${old}/app` })}\n`)
  fill(old)
  const first = dsp.movePerson(home)
  assert.equal(first.results.find((r) => r.what === 'data').result, 'moved')
  assert.match(first.sessions.join('\n'), /kept for now/)
  assert.ok(fs.existsSync(path.join(proj, name)))
  // The next start: the data folder is a link already (kept), its session folder follows now.
  const second = dsp.movePerson(home, { now: new Date(Date.now() + 10 * 60 * 1000) })
  assert.equal(second.results.find((r) => r.what === 'data').result, 'kept')
  assert.ok(fs.existsSync(path.join(proj, dsp.projectName(`${home}/.dreamshift/app`), 's1.jsonl')))
  assert.ok(!fs.existsSync(path.join(proj, name)))
  fs.rmSync(home, { recursive: true })
})

test('the links stay: LINKS_UNTIL is the earliest a later change may remove them, nothing here does', () => {
  assert.equal(dsp.LINKS_UNTIL, '2027-06-30')
  const d = tmp()
  const p = pairOf(d)
  fill(p.old)
  dsp.moveOne(p)
  for (const now of [new Date('2027-07-01T00:00:00Z'), new Date('2030-01-01T00:00:00Z')]) {
    assert.equal(dsp.moveOne(p, { now }).result, 'kept')
    assert.ok(isRelLinkTo(p.old, p.new))
  }
  assert.doesNotMatch(fs.readFileSync(LIB, 'utf8').replace(/^\s*\/\/.*$/gm, ''), /LINKS_UNTIL\s*[<>]/, 'no code compares the date to take links away')
  fs.rmSync(d, { recursive: true })
})

test('TASKDESK_MOVE_PATHS=0 keeps everything at the old names; undo takes a move back', () => {
  const home = tmp()
  fill(path.join(home, '.taskdesk'))
  write(path.join(home, '.config', 'taskdesk', 'secrets.json'), '{}')
  const off = dsp.movePerson(home, { env: { TASKDESK_MOVE_PATHS: '0' } })
  assert.ok(off.results.every((r) => r.result === 'kept'))
  assert.ok(!fs.existsSync(path.join(home, '.dreamshift')))
  const on = dsp.movePerson(home, { env: {} })
  assert.deepEqual(on.results.map((r) => `${r.what}:${r.result}`), ['data:moved', 'config:moved', 'cache:kept', 'share:kept', 'hosting:kept'])
  assert.ok(isRelLinkTo(path.join(home, '.config', 'taskdesk'), path.join(home, '.config', 'dreamshift')))
  assert.equal(fs.readlinkSync(path.join(home, '.config', 'taskdesk')), 'dreamshift')
  for (const p of dsp.personPairs(home).reverse()) dsp.undoOne(p)
  assert.ok(fs.lstatSync(path.join(home, '.taskdesk')).isDirectory() && !fs.lstatSync(path.join(home, '.taskdesk')).isSymbolicLink())
  assert.ok(!fs.existsSync(path.join(home, '.dreamshift')) && !fs.existsSync(path.join(home, '.config', 'dreamshift')))
  assert.equal(fs.readFileSync(path.join(home, '.config', 'taskdesk', 'secrets.json'), 'utf8'), '{}')
  fs.rmSync(home, { recursive: true })
})

test('the CLI on a throwaway home: pending, person, status', () => {
  const home = tmp()
  fill(path.join(home, '.taskdesk'))
  const run = (...a) => spawnSync(process.execPath, [LIB, ...a, '--home', home], { encoding: 'utf8', env: { ...process.env, TASKDESK_MOVE_PATHS: '' } })
  assert.equal(run('pending').status, 0)
  const r = run('person')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /~\/\.taskdesk → ~\/\.dreamshift: moved; the old name stays a link to it/)
  assert.equal(run('pending').status, 1)
  assert.match(run('status').stdout, /^moved\s+\S+\/\.taskdesk → /m)
  fs.rmSync(home, { recursive: true })
})

test('server folders: /etc, /srv and /opt under a test root; root never moves anything in a person\'s home', () => {
  const root = tmp()
  for (const d of ['etc', 'srv', 'opt']) fill(path.join(root, d, 'taskdesk'))
  fs.mkdirSync(path.join(root, 'srv', 'taskdesk-shared'))
  const home = path.join(root, 'home', 'td-alice')
  fill(path.join(home, '.taskdesk'))
  const cli = (...a) => spawnSync(process.execPath, [LIB, ...a], { encoding: 'utf8', env: { ...process.env, TASKDESK_MOVE_PATHS: '' } })
  assert.equal(cli('pending', '--server', '--root', root).status, 0)
  // The home is pending too (pending and status read every home), but `server` moves only the server's folders.
  const r = cli('server', '--root', root, '--homes', home)
  assert.equal(r.status, 0, r.stderr)
  assert.equal((r.stdout.match(/: moved;/g) || []).length, 3, r.stdout)
  for (const d of ['etc', 'srv', 'opt']) assert.equal(fs.readlinkSync(path.join(root, d, 'taskdesk')), 'dreamshift')
  assert.ok(fs.existsSync(path.join(root, 'srv', 'taskdesk-shared')), 'neighbours with the same start stay')
  assert.ok(!fs.lstatSync(path.join(home, '.taskdesk')).isSymbolicLink(), 'the home is left to its person')
  assert.equal(cli('pending', '--server', '--root', root).status, 1)
  assert.equal(cli('pending', '--server', '--root', root, '--homes', home).status, 0)
  // The person's own run takes their folder and the sessions that started in the server's moved folders.
  const proj = path.join(home, '.claude', 'projects')
  const work = path.join(root, 'srv', 'taskdesk', 'work', 'repo')
  const name = dsp.projectName(work)
  write(path.join(proj, name, 's.jsonl'), `${JSON.stringify({ cwd: work })}\n`)
  fs.utimesSync(path.join(proj, name, 's.jsonl'), new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3))
  const p = cli('person', '--home', home, '--root', root, '--server-moves')
  assert.equal(p.status, 0, p.stderr)
  assert.ok(fs.lstatSync(path.join(home, '.taskdesk')).isSymbolicLink())
  assert.ok(fs.existsSync(path.join(proj, dsp.projectName(path.join(root, 'srv', 'dreamshift', 'work', 'repo')), 's.jsonl')), p.stdout)
  // undo --server takes back only the server's folders.
  assert.equal(cli('undo', '--server', '--root', root, '--homes', home).status, 0)
  assert.ok(!fs.lstatSync(path.join(root, 'srv', 'taskdesk')).isSymbolicLink())
  assert.ok(fs.lstatSync(path.join(home, '.taskdesk')).isSymbolicLink())
  fs.rmSync(root, { recursive: true })
})

test('td_canon: a path under the old server name as the folder it is now, only through the move\'s own link', () => {
  const root = tmp()
  const canon = (p) => spawnSync('bash', ['-c', `. "${SH}"; td_canon "$1"`, 'x', p], { encoding: 'utf8', env: { ...process.env, TD_ROOT: root } }).stdout.trim()
  fill(path.join(root, 'srv', 'taskdesk'))
  fs.mkdirSync(path.join(root, 'etc'))
  assert.equal(canon(`${root}/srv/taskdesk/data`), `${root}/srv/taskdesk/data`, 'not moved: as it is')
  dsp.moveServer({ root })
  assert.equal(canon(`${root}/srv/taskdesk/data`), `${root}/srv/dreamshift/data`)
  assert.equal(canon(`${root}/srv/taskdesk`), `${root}/srv/dreamshift`)
  assert.equal(canon(`${root}/srv/taskdesk-shared/x`), `${root}/srv/taskdesk-shared/x`)
  // A link of someone else's to another folder is no move: it stays, and the caller's link check refuses it.
  fs.mkdirSync(path.join(root, 'elsewhere'))
  fs.symlinkSync('../elsewhere', path.join(root, 'etc', 'taskdesk'))
  assert.equal(canon(`${root}/etc/taskdesk/env`), `${root}/etc/taskdesk/env`)
  fs.rmSync(root, { recursive: true })
})

test('the desktop app carries the same file, byte for byte', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'electron', 'dreamshift-paths.cjs'), 'utf8'), fs.readFileSync(LIB, 'utf8'))
})

test('Claude Code sessions migrate for link-missing state and Windows subfolders', () => {
  const home = fs.realpathSync(tmp())
  const later = new Date(Date.now() + 10 * 60 * 1000)
  const proj = path.join(home, '.claude', 'projects')
  fill(path.join(home, '.dreamshift'))
  write(path.join(proj, dsp.projectName(`${home}/.taskdesk/app`), 's1.jsonl'), `${JSON.stringify({ cwd: `${home}/.taskdesk/app` })}\n`)
  dsp.movePerson(home, { now: later })
  assert.ok(fs.existsSync(path.join(proj, dsp.projectName(`${home}/.dreamshift/app`), 's1.jsonl')))
  write(path.join(proj, dsp.projectName('C:\\Users\\alice\\.taskdesk\\app'), 's2.jsonl'), `${JSON.stringify({ cwd: 'C:\\Users\\alice\\.taskdesk\\app' })}\n`)
  dsp.moveClaudeProjects(home, [{ from: 'C:\\Users\\alice\\.taskdesk', to: 'C:\\Users\\alice\\.dreamshift' }], { now: later })
  assert.ok(fs.existsSync(path.join(proj, dsp.projectName('C:\\Users\\alice\\.dreamshift\\app'), 's2.jsonl')))
  fs.rmSync(home, { recursive: true, force: true })
})
