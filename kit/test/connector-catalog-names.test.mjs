// taskdesk add <registry name> (lib/connectors.mjs): a registry server named like a recipe gets a name of its own
// instead of being saved over the recipe's connector. HOME is a temp folder, the MCP Registry answered here.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckcatnames-')))
process.env.HOME = root
process.env.USERPROFILE = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { addConnector, loadConnectors, saveConnectors } = await import('../lib/connectors.mjs')

test('a registry server named like a recipe gets slack-2; the recipe connector stays', async t => {
  const server = { name: 'io.github.alice/slack-mcp', title: 'Slack', packages: [{ registryType: 'npm', identifier: '@example/slack-mcp', version: '1.0.0', environmentVariables: [{ name: 'SLACK_TOKEN', isSecret: true }] }] }
  t.mock.method(globalThis, 'fetch', async url => Response.json({ servers: new URL(url).hostname.startsWith('registry.') ? [{ server }] : [], metadata: {} }))
  const slack = { source: 'recipe', recipe: 'slack', type: 'stdio', command: 'npx', args: ['-y', 'slack-mcp-server@1.3.0'] }
  saveConnectors({ slack })
  assert.equal(await addConnector(server.name, { noPrompt: true, quiet: true }), 'slack-2')
  assert.deepEqual(loadConnectors().slack, slack)
})
