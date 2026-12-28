import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'dreamshift')

function run(args) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-help-'))
  const env = { ...process.env, HOME: home, TASKDESK_KIT_HOME: path.join(home, '.config', 'taskdesk'), TASKDESK_KIT_SECRETS: 'file' }
  const r = spawnSync(process.execPath, [BIN, ...args], { env, encoding: 'utf8' })
  return { ...r, home }
}

test('<command> --help and -h print the help and run nothing', () => {
  for (const args of [['setup', '--help'], ['setup', '-h'], ['account', 'add', '--help']]) {
    const r = run(args)
    assert.equal(r.status, 0, args.join(' '))
    assert.match(r.stdout, /dashboard \[serve\]/)
    assert.deepEqual(fs.readdirSync(r.home), [], `${args.join(' ')} wrote into HOME`)
  }
})

test('run keeps --help for the command it starts', () => {
  const r = run(['run', '--', process.execPath, '-e', 'console.log(process.argv.slice(1).join())', '--help'])
  assert.doesNotMatch(r.stdout, /dashboard \[serve\]/)
})
