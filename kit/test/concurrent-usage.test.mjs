import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('concurrent terminal and desktop reports retain every session', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdesk-usage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const moduleUrl = new URL('../lib/usage.mjs', import.meta.url).href
  const run = async i => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { recordUsage, reportUsage } from ${JSON.stringify(moduleUrl)}
      process.send('ready')
      process.once('message', () => {
        if (${i} % 2) reportUsage([{ label: 'weekly', percentUsed: 50 }])
        else recordUsage({ session_id: '${i}', rate_limits: { five_hour: { used_percentage: 50 } } })
        process.disconnect()
      })
    `], {
      env: { ...process.env, TASKDESK_KIT_HOME: dir, CLAUDE_CODE_SESSION_ID: String(i) },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    t.after(() => child.kill())
    const exit = once(child, 'exit')
    await Promise.race([once(child, 'message'), exit.then(() => { throw new Error('child exited before ready') })])
    return { child, exit }
  }
  const workers = await Promise.all(Array.from({ length: 12 }, (_, i) => run(i)))
  for (const { child } of workers) child.send('go')
  for (const { exit } of workers) assert.deepEqual(await exit, [0, null])
  const { sessions } = JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8'))
  for (let i = 0; i < workers.length; i++) {
    assert.ok(sessions[i % 2 ? `desktop:${i}` : String(i)])
  }
  // A writer killed after acquiring the lock leaves its marker behind.
  const lock = path.join(dir, 'usage.json.lock')
  fs.mkdirSync(lock)
  fs.writeFileSync(path.join(lock, workers[0].child.pid + '-fixture'), '')
  execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { forgetUsage } from ${JSON.stringify(moduleUrl)}; forgetUsage()`], {
    env: { ...process.env, TASKDESK_KIT_HOME: dir },
  })
  assert.equal(fs.existsSync(path.join(dir, 'usage.json')), false)
  assert.equal(fs.existsSync(lock), false)
})
