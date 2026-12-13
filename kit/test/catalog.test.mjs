// Connector names and trust labels from the official MCP registry (lib/catalog.mjs: registryId, trustOf). Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registryId, trustOf } from '../lib/catalog.mjs'

test('registryId: the title without mcp/server words', () => {
  assert.equal(registryId('com.figma.mcp/mcp', 'figma-mcp-server'), 'figma')
  assert.equal(registryId('com.netlify/mcp', 'netlify-mcp'), 'netlify')
  assert.equal(registryId('io.github.zoom/zoom-meetings', 'Zoom Meetings MCP Server'), 'zoom-meetings')
  assert.equal(registryId('com.posthog/mcp', 'PostHog'), 'posthog')
})

test('registryId: a title that is only "mcp" takes the publisher (never a bare "mcp")', () => {
  assert.equal(registryId('com.cloudflare.mcp/mcp', 'mcp'), 'cloudflare')
  assert.equal(registryId('com.notion/mcp', 'mcp'), 'notion')
  assert.equal(registryId('com.stripe/mcp', 'MCP Server'), 'stripe')
  assert.equal(registryId('io.github.acme/mcp', 'mcp'), 'acme')
})

test('trustOf: the service itself, on its own domain', () => {
  assert.deepEqual(trustOf('com.notion/mcp', 'Notion', 'https://mcp.notion.com/mcp'), { trust: 'vendor', vendor: 'notion' })
  assert.deepEqual(trustOf('com.slack.mcp/mcp', 'Slack', 'https://mcp.slack.com/mcp'), { trust: 'vendor', vendor: 'slack' })
})

test('trustOf: another domain, or unnamed by server name and title, stays community', () => {
  assert.deepEqual(trustOf('com.notion/mcp', 'Notion', 'https://notion.example.com/mcp'), { trust: 'community', vendor: null })
  assert.deepEqual(trustOf('com.acme/widgets', 'Widgets', 'https://widgets.acme.com/mcp'), { trust: 'community', vendor: null })
})

test('trustOf: proxies, hosting subdomains and single-label namespaces', () => {
  assert.deepEqual(trustOf('ai.smithery/notion', 'Notion', 'https://mcp.notion.com/mcp'), { trust: 'proxy', vendor: null })
  assert.deepEqual(trustOf('com.pulsemcp.acme/mcp', 'MCP', 'https://example.com/mcp'), { trust: 'proxy', vendor: null })
  assert.deepEqual(trustOf('app.vercel.acme/mcp', 'Acme', 'https://acme.vercel.app/mcp'), { trust: 'community', vendor: null })
  assert.deepEqual(trustOf('notion/mcp', 'Notion', 'https://mcp.notion.com/mcp'), { trust: 'community', vendor: null })
})

test('trustOf: a GitHub org entry is vendor only on a host that contains the org', () => {
  assert.deepEqual(trustOf('io.github.zoom/zoom-meetings', 'Zoom Meetings', 'https://zoom.us/mcp'), { trust: 'vendor', vendor: 'zoom' })
  assert.deepEqual(trustOf('io.github.zoom/zoom-meetings', 'Zoom Meetings', 'https://example.com/mcp'), { trust: 'community', vendor: null })
})

test('trustOf: an unparseable URL stays community', () => {
  assert.deepEqual(trustOf('com.notion/mcp', 'Notion', 'not a url'), { trust: 'community', vendor: null })
})
