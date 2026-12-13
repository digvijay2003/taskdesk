// Which GitHub App the sign-in uses (lib/githubapp.mjs): the default app, the install link, and the check of
// a person's own app (slug + client ID). Pure functions, so nothing to set up.
// Run: node --test kit/test/githubapp.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_APP, appProblem, installUrl } from '../lib/githubapp.mjs'

const OLD_ID = 'Iv1.0123456789abcdef' // `Iv1.` + 16 hex digits
const NEW_ID = 'Iv23AbCdEfGhIjKlMn01' // `Iv23` + 16 letters and digits
const ok = (slug, clientId = OLD_ID) => appProblem({ slug, clientId })

test('the default app is frozen and passes its own check', () => {
  assert.equal(DEFAULT_APP.slug, 'taskdesk-agents')
  assert.ok(Object.isFrozen(DEFAULT_APP), 'nobody can change the default by accident')
  assert.equal(appProblem(DEFAULT_APP), null)
})

test('installUrl points at the install page of an app, the default when none is given', () => {
  assert.equal(installUrl(), 'https://github.com/apps/taskdesk-agents/installations/new')
  assert.equal(installUrl({ slug: 'my-agents', clientId: OLD_ID }), 'https://github.com/apps/my-agents/installations/new')
})

test('appProblem accepts a valid slug with either client ID format', () => {
  assert.equal(ok('my-taskdesk-agents', OLD_ID), null)
  assert.equal(ok('my-taskdesk-agents', NEW_ID), null)
  assert.equal(ok('a'), null, 'one character is enough')
  assert.equal(ok('app2'), null, 'digits are fine')
})

test('appProblem trims spaces around the slug and the client ID', () => {
  assert.equal(appProblem({ slug: '  my-app  ', clientId: `  ${OLD_ID}  ` }), null)
})

test('appProblem asks for the slug first when it is missing', () => {
  for (const app of [null, undefined, {}, { clientId: OLD_ID }, { slug: '', clientId: OLD_ID }, { slug: '   ', clientId: OLD_ID }]) {
    assert.match(appProblem(app), /slug is missing/, JSON.stringify(app))
  }
})

test('appProblem refuses a slug with capitals, double dashes, edge dashes, spaces or symbols', () => {
  for (const slug of ['My-App', 'my--app', '-my-app', 'my-app-', 'my app', 'my_app', 'my.app', 'mÿ-app']) {
    assert.match(ok(slug), /lowercase letters, digits and single dashes/, slug)
  }
})

test('appProblem allows a slug of 34 characters and refuses 35', () => {
  assert.equal(ok('a'.repeat(34)), null)
  assert.match(ok('a'.repeat(35)), /lowercase letters, digits and single dashes/)
})

test('appProblem asks for the client ID when it is missing', () => {
  for (const clientId of [undefined, null, '', '   ']) {
    assert.match(appProblem({ slug: 'my-app', clientId }), /client ID is missing/, String(clientId))
  }
})

test('appProblem says what is wrong with a client ID that starts right', () => {
  assert.match(ok('my-app', 'Iv1.0123456789abcde'), /too short/)
  assert.match(ok('my-app', 'Iv23AbCdEfGhIjKlM'), /too short/)
  assert.match(ok('my-app', 'Iv1.0123456789abcdef0'), /too long/)
  assert.match(ok('my-app', 'Iv23AbCdEfGhIjKlMn012'), /too long/)
  assert.match(ok('my-app', 'Iv1.0123456789abcdeG'), /character a GitHub App's does not have/, 'old IDs are lowercase hex')
  assert.match(ok('my-app', 'Iv23AbCdEfGhIjKlM-01'), /character a GitHub App's does not have/)
})

test('appProblem explains that a number or a random string is not a client ID', () => {
  for (const clientId of ['12345678', 'abcdef', 'iv1.0123456789abcdef', 'Iv2.0123456789abcdef']) {
    assert.match(ok('my-app', clientId), /starts with Iv1\. or Iv23/, clientId)
  }
})

test('appProblem reports the slug before the client ID when both are wrong', () => {
  assert.match(appProblem({ slug: 'Bad Slug', clientId: 'nope' }), /slug/)
})

test('appProblem turns non-string values into text instead of throwing', () => {
  assert.equal(appProblem({ slug: 42, clientId: OLD_ID }), null, '42 reads as the slug "42"')
  assert.match(appProblem({ slug: 'my-app', clientId: 12345 }), /Iv1\. or Iv23/)
  assert.match(appProblem({ slug: {}, clientId: OLD_ID }), /lowercase letters, digits and single dashes/)
})
