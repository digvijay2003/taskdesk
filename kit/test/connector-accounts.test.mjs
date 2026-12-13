// taskdesk add <service> --account <name> (lib/connectors.mjs): an account never replaces another connector.
// HOME / TASKDESK_KIT_HOME are temp folders, keys in a file.
// Run: node --test test/connector-accounts.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckacct-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { addConnector, loadConnectors, saveConnectors } = await import('../lib/connectors.mjs')

test('an --account name with no Latin letter or digit is refused, and the existing connector stays as it was', async () => {
  const linear = { source: 'recipe', recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' }, email: 'first@example.com' }
  saveConnectors({ linear })
  await assert.rejects(addConnector('linear', { account: 'Работа', noPrompt: true, quiet: true }), /--account Работа: .*Latin letter or digit/)
  assert.deepEqual(loadConnectors(), { linear })
})
