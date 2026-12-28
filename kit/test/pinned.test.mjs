// Supply chain: every connector the kit starts itself runs an exact package version, never "latest". A version bump
// is a reviewed change here (the security check lists newer versions once they are 3 days old); `refreshFromRecipes` in
// connectors.mjs then brings every saved connector to it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { builtinManifests, savedServer } from '../lib/manifest.mjs'

const KIT = path.resolve(import.meta.dirname, '..')

/** The package spec of an npx/uvx start, or null for other commands. */
export function packageSpec(server) {
  if (!server || !['npx', 'uvx'].includes(server.command)) return null
  return (server.args ?? []).find(a => !a.startsWith('-')) ?? ''
}
/** Exact version: name@1.2.3 (npx, uvx) or name==1.2.3 (uvx). */
export const pinned = spec => /^(@[\w.-]+\/)?[\w.-]+(@|==)\d+\.\d+\.\d+([\w.+-]*)?$/.test(spec)

test('every npx/uvx built-in manifest names an exact version', () => {
  const loose = []
  for (const m of builtinManifests()) {
    const spec = packageSpec(savedServer(m.server))
    if (spec !== null && !pinned(spec)) loose.push(`${m.id}: ${spec}`)
  }
  assert.deepEqual(loose, [], 'pin these (name@x.y.z), see the comment at the top')
})

test('the protected Google and Microsoft servers are pinned too', () => {
  const src = fs.readFileSync(path.join(KIT, 'lib', 'protected.mjs'), 'utf8')
  for (const m of src.matchAll(/args: \['(?:-y', ')?'?([^']+)'/g)) assert.ok(pinned(m[1]), `protected.mjs: ${m[1]}`)
})

test('the pin check itself', () => {
  for (const ok of ['workspace-mcp@2.7.1', '@hubspot/mcp-server@0.4.0', 'x==1.2.3', 'a@1.2.3-beta.1']) assert.ok(pinned(ok), ok)
  for (const bad of ['workspace-mcp', 'x@latest', 'x@^1.2.0', 'x@1', '@scope/x']) assert.ok(!pinned(bad), bad)
})
