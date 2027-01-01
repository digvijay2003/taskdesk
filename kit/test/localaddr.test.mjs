// The one table of local addresses (lib/localaddr.mjs): the shared cases, and the PAC script says the same.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLocalNetwork, isLoopbackName, isThisMachine, localPacFunction, staysDirect } from '../lib/localaddr.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'localaddr.cases.json'), 'utf8'))

test('isThisMachine, isLocalNetwork, staysDirect and isLoopbackName: the shared cases', () => {
  for (const c of cases.thisMachine) assert.equal(isThisMachine(c.host), c.is, c.host)
  for (const c of cases.localNetwork) assert.equal(isLocalNetwork(c.host), c.is, c.host)
  for (const c of cases.browserDirect) assert.equal(staysDirect(c.host), c.is, c.host)
  for (const c of cases.loopbackName) assert.equal(isLoopbackName(c.host), c.is, c.host)
})

test('the PAC function says the same as staysDirect for every host', () => {
  const isLocal = new Function(`${localPacFunction()}; return isLocal;`)()
  for (const c of [...cases.thisMachine, ...cases.localNetwork, ...cases.browserDirect]) assert.equal(isLocal(c.host), staysDirect(c.host), c.host)
})
