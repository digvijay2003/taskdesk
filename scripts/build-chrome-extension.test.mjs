import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromeStoreVersion } from './release-lib.mjs'

const root = join(import.meta.dirname, '..')
const buildAt = (...args) => {
  const out = mkdtempSync(join(tmpdir(), 'cx-'))
  execFileSync(process.execPath, [join(root, 'scripts/build-chrome-extension.mjs'), '--out', out, ...args], { stdio: 'ignore' })
  return join(out, readdirSync(out)[0])
}
const manifestOf = (file) => JSON.parse(execFileSync('unzip', ['-p', file, 'manifest.json'], { encoding: 'utf8' }))

test('one version: the package carries Dreamshift\'s version (package.json by default), the store number comes from it', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  const file = buildAt()
  assert.ok(file.endsWith(`chrome-extension-${pkg}.zip`))
  assert.deepEqual(manifestOf(file), { ...manifestOf(file), version: chromeStoreVersion(pkg), version_name: pkg })
  const beta = manifestOf(buildAt('--taskdesk-version', '0.5.1-beta.2'))
  assert.equal(beta.version, '0.5.1.2')
  assert.equal(beta.version_name, '0.5.1-beta.2')
  assert.equal(manifestOf(buildAt('--taskdesk-version', '0.5.1')).version, '0.5.1.999', 'a release is above all its betas')
  assert.throws(() => buildAt('--taskdesk-version', '0.5'))
  assert.throws(() => buildAt('--taskdesk-version', '0.5.1-beta.999'))
})

test('the same files and version give the same bytes; the beta item\'s package has its own name', () => {
  assert.ok(readFileSync(buildAt('--taskdesk-version', '0.5.0')).equals(readFileSync(buildAt('--taskdesk-version', '0.5.0'))))
  assert.ok(!readFileSync(buildAt('--taskdesk-version', '0.5.0')).equals(readFileSync(buildAt('--taskdesk-version', '0.6.0'))))
  const file = buildAt('--taskdesk-version', '0.5.1-beta.1', '--channel', 'beta')
  assert.ok(file.endsWith('chrome-extension-beta-0.5.1-beta.1.zip'))
  assert.equal(manifestOf(file).name, 'Dreamshift Beta')
  assert.throws(() => buildAt('--channel', 'edge'))
})
