import assert from 'node:assert/strict'
import { test } from 'node:test'
import { envXml } from '../lib/launchd.mjs'

test('envXml: entries become key/string pairs', () => {
  assert.equal(
    envXml({ A: '1', B: 'two' }),
    '<key>EnvironmentVariables</key><dict><key>A</key><string>1</string><key>B</key><string>two</string></dict>',
  )
  assert.equal(envXml({ N: 42 }), '<key>EnvironmentVariables</key><dict><key>N</key><string>42</string></dict>')
})

test('envXml: & and < are escaped in keys and values', () => {
  assert.equal(envXml({ 'A&B': 'x & y <z>' }), '<key>EnvironmentVariables</key><dict><key>A&amp;B</key><string>x &amp; y &lt;z></string></dict>')
})

test('envXml: an empty env is an empty dict', () => {
  assert.equal(envXml({}), '<key>EnvironmentVariables</key><dict></dict>')
})
