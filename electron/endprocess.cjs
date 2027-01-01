'use strict'
// Ending a child process: the one way the service, the kit, the scripts and the desktop app stop a process they
// started.
//
// - `signalGroup` signals a child spawned `detached` together with its process group (a child of it holds its pipes
//   too), else, where there is none (a group already gone), the child alone. On Windows, which has no process groups,
//   any signal ends the child's whole tree (`taskkill /T /F`, the system's own taskkill.exe; if that fails, the child
//   alone); a child that already ended gets nothing there, so the tree of a reused pid is never hit. A bare saved pid
//   (`{ pid }`, no `kill`: a dev server started before a restart) gets the group only, never the pid alone, which may
//   be another program's by now; on Windows it gets nothing. A pid below 2 is never signalled (`kill(-1)` would reach
//   every process of the user). Signal 0 only asks whether the group is still there. True when the signal went out (on
//   Windows: taskkill was started); never throws.
// - `endProcess` asks first and kills later: SIGTERM, then SIGKILL once `graceMs` passed without its end (`graceMs: 0`:
//   SIGKILL at once; `asked`: the child was already asked its own way, Browser.close, stdin closed, a stop message, so
//   only the SIGKILL follows). `group`: through `signalGroup`, and the end is the end of the whole group: when the
//   leader exits while others of its group still run (one that ignored the SIGTERM), the SIGKILL still comes, and a
//   leader that already exited with its group still there gets the same steps. It resolves when the child (with
//   `group`, its group) is gone, at once for one that already is, and `graceMs` + 1 s after the stop at the latest: a
//   wrapper that never says it ended, or a process that never started, never holds up its caller for long. 'killed'
//   when it needed the SIGKILL, else 'ended'.
//
// One copy for the kit, the service and the scripts (kit/lib) and one for the desktop app (electron/endprocess.cjs,
// the app ships only electron/): the two files are the same, byte for byte (kit/test/endprocess.test.mjs). No
// dependencies, CommonJS so both can load it.

const childProcess = require('node:child_process')

const ended = (child) => child.exitCode != null || child.signalCode != null

const taskkill = () => `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\taskkill.exe`

function signalGroup(child, signal, opts = {}) {
  const pid = child && child.pid
  const canKill = !!(child && typeof child.kill === 'function')
  const alone = () => {
    try {
      return child.kill(signal)
    } catch {
      return false // gone
    }
  }
  if ((opts.platform || process.platform) === 'win32') {
    if (!canKill || signal === 0 || ended(child)) return false
    if (!(pid > 1)) return alone()
    try {
      ;(opts.execFile || childProcess.execFile)(taskkill(), ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, (err) => {
        if (err && !ended(child)) alone()
      })
      return true
    } catch {
      return alone()
    }
  }
  try {
    if (!(pid > 1)) throw new Error('no group')
    process.kill(-pid, signal)
    return true
  } catch (err) {
    // macOS answers EPERM while the last process of the group is ending: it is there until ESRCH.
    if (signal === 0) return err.code === 'EPERM'
    return canKill ? alone() : false
  }
}

function endProcess(child, opts) {
  const groupLeft = () => !!opts.group && signalGroup(child, 0, opts)
  if (ended(child) && !groupLeft()) return Promise.resolve('ended')
  let killed = false
  const send = (signal) => {
    if (opts.group) signalGroup(child, signal, opts)
    else if (!ended(child)) child.kill(signal)
  }
  return new Promise((resolve) => {
    let poll = null
    const done = () => {
      clearTimeout(hard)
      clearTimeout(cap)
      clearInterval(poll)
      child.off('exit', onExit)
      resolve(killed ? 'killed' : 'ended')
    }
    const onExit = () => {
      if (!groupLeft()) return done()
      // The leader is gone, others of its group still run: the SIGKILL still comes; the end waits for the group.
      if (!poll) poll = setInterval(() => groupLeft() || done(), 50)
    }
    const hard = setTimeout(() => {
      killed = true
      send('SIGKILL')
    }, opts.graceMs)
    const cap = setTimeout(done, opts.graceMs + 1000)
    child.once('exit', onExit)
    if (opts.graceMs > 0 && !opts.asked) send('SIGTERM')
    if (ended(child)) onExit()
  })
}

module.exports = { signalGroup, endProcess }
