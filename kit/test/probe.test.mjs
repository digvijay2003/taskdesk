// How a remote server wants you to log in (lib/probe.mjs loginMethod), read from its public OAuth metadata.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LOGIN_TEXT, loginMethod } from '../lib/probe.mjs'

/** Answers the authorization-server metadata the probe asks for; everything else 404s (not an open server). */
function stub(meta) {
  const real = globalThis.fetch
  globalThis.fetch = async (u) => {
    const p = new URL(u).pathname
    if (p.startsWith('/.well-known/oauth-authorization-server') || p.startsWith('/.well-known/openid-configuration')) return Response.json(meta)
    return new Response('', { status: 404 })
  }
  return () => {
    globalThis.fetch = real
  }
}

const server = (extra = {}) => ({
  issuer: 'https://mcp.example.com',
  authorization_endpoint: 'https://mcp.example.com/authorize',
  token_endpoint: 'https://mcp.example.com/token',
  ...extra,
})

test('probe: registration means a browser login', async (t) => {
  t.after(stub(server({ registration_endpoint: 'https://mcp.example.com/register' })))
  assert.equal(await loginMethod('https://mcp.example.com/mcp'), 'login')
})

test('probe: no registration and no client metadata document means an OAuth app of your own', async (t) => {
  t.after(stub(server()))
  assert.equal(await loginMethod('https://mcp.example.com/mcp'), 'own-app')
})

test('probe: a client metadata document (CIMD) is not an OAuth app of your own', async (t) => {
  t.after(stub(server({ client_id_metadata_document_supported: true })))
  assert.equal(await loginMethod('https://mcp.example.com/mcp'), 'cimd')
  assert.equal(LOGIN_TEXT.cimd, 'needs a client metadata document')
})
