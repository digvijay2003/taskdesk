import { test } from 'node:test'
import assert from 'node:assert/strict'
import { promote, explain, isInReviewRefusal } from './play-promote.mjs'
import { checkStore, checkWebsite, declaredPublic, verdict, websitePageState } from './play-public.mjs'

const internal = { track: 'internal', releases: [{ name: '0.6.1 (build 459)', versionCodes: ['459'], status: 'completed', releaseNotes: [{ language: 'en-US', text: '- Fixes' }] }] }

function mockPlay({ tracks = [internal], commit = { status: 200, body: {} } } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const method = init.method || 'GET'
    calls.push({ method, url, body: init.body })
    if (method === 'POST' && url.endsWith('/edits')) return new Response(JSON.stringify({ id: 'e1' }), { status: 200 })
    if (method === 'GET' && url.endsWith('/edits/e1/tracks')) return new Response(JSON.stringify({ tracks }), { status: 200 })
    if (method === 'PUT' && url.includes('/edits/e1/tracks/')) return new Response('{}', { status: 200 })
    if (method === 'POST' && url.includes('/edits/e1:commit')) return new Response(JSON.stringify(commit.body), { status: commit.status })
    if (method === 'DELETE' && url.endsWith('/edits/e1')) return new Response('', { status: 204 })
    throw new Error(`unexpected ${method} ${url}`)
  }
  return { calls, fetch }
}

const opts = { token: 't', track: 'beta', versionName: '0.6.1', code: '459' }

test('a promotion commits with ERROR_IF_IN_REVIEW, never the default that cancels a running review', async () => {
  const { calls, fetch } = mockPlay()
  const res = await promote(opts, { fetch, log: () => {} })
  assert.deepEqual(res, { done: true, already: false })
  const commit = calls.find((c) => c.url.includes(':commit'))
  assert.match(commit.url, /:commit\?changesInReviewBehavior=ERROR_IF_IN_REVIEW$/)
  const put = calls.find((c) => c.method === 'PUT')
  assert.deepEqual(JSON.parse(put.body).releases[0].versionCodes, ['459'])
  assert.equal(JSON.parse(put.body).releases[0].status, 'completed')
})

test('a running review holds the promotion: the edit is deleted, nothing changes, and the error says held', async () => {
  const { calls, fetch } = mockPlay({ commit: { status: 400, body: { error: { code: 400, status: 'FAILED_PRECONDITION', message: 'You already have changes in review. Cancel this review or wait for it to complete before you try again.' } } } })
  await assert.rejects(promote(opts, { fetch, log: () => {} }), (e) => {
    assert.equal(e.inReview, true)
    assert.match(explain(e, { track: 'beta' }), /^Android held: Google is still reviewing/)
    return true
  })
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/edits/e1')))
})

test('only the answer body counts as a review refusal, not the URL that names ERROR_IF_IN_REVIEW', () => {
  const e = Object.assign(new Error('POST /edits/e1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW: 400 bad apk'), { status: 400, body: '{"error":{"message":"APK has a wrong signature"}}' })
  assert.equal(isInReviewRefusal(e), false)
  assert.match(explain(e, { track: 'beta' }), /^Android: /)
})

test('a build already on the track is not committed again', async () => {
  const { calls, fetch } = mockPlay({ tracks: [internal, { track: 'beta', releases: [{ name: '0.6.1 (build 459)', versionCodes: ['459'], status: 'completed' }] }] })
  const res = await promote(opts, { fetch, log: () => {} })
  assert.equal(res.already, true)
  assert.equal(calls.some((c) => c.url.includes(':commit')), false)
})

test('a build Play no longer holds fails without committing', async () => {
  const { calls, fetch } = mockPlay({ tracks: [{ track: 'internal', releases: [{ versionCodes: ['470'], status: 'completed' }] }] })
  await assert.rejects(promote(opts, { fetch, log: () => {} }), /no longer held/)
  assert.equal(calls.some((c) => c.url.includes(':commit')), false)
})

test('production 403 explains the missing service-account right', () => {
  const e = Object.assign(new Error('x'), { status: 403, body: '{}' })
  assert.match(explain(e, { track: 'production' }), /Release to production/)
})

const answer = (status) => async () => new Response('', { status })

test('the store page decides whether the app is public: 200 yes, 404 no, anything else no verdict', async () => {
  assert.deepEqual(await checkStore('dev.example', { fetch: answer(200) }), { public: true, status: 200 })
  assert.deepEqual(await checkStore('dev.example', { fetch: answer(404) }), { public: false, status: 404 })
  assert.deepEqual(await checkStore('dev.example', { fetch: answer(503), retryMs: 0 }), { public: null, status: 503 })
})

test('PLAY_PUBLIC is read from web/phoneapp.ts and a mismatch with the store page fails', async () => {
  const { readFileSync } = await import('node:fs')
  assert.equal(typeof declaredPublic(readFileSync(new URL('../web/phoneapp.ts', import.meta.url), 'utf8')), 'boolean')
  assert.equal(declaredPublic('export const PLAY_PUBLIC = true;'), true)
  assert.throws(() => declaredPublic('const X = 1'))
  const pkg = 'dev.example'
  assert.equal(verdict({ pkg, store: { public: false, status: 404 }, declared: false }).ok, true)
  assert.equal(verdict({ pkg, store: { public: true, status: 200 }, declared: true }).ok, true)
  assert.match(verdict({ pkg, store: { public: true, status: 200 }, declared: false }).message, /set it to true/)
  assert.equal(verdict({ pkg, store: { public: false, status: 404 }, declared: true }).ok, false)
  assert.equal(verdict({ pkg, store: { public: null, status: 429 }, declared: true }).ok, true)
})

test('the website check reads the Google Play badges of download.html, mobile.html and site.js', async () => {
  const pkg = 'dev.example'
  const store = `https://play.google.com/store/apps/details?id=${pkg}`
  const liveHtml = `<a class="badge" href="${store}" data-store><img src="media/badge-google-play.png" alt="Get it on Google Play"></a>`
  const soonHtml = '<a class="badge soon" aria-disabled="true" data-store><img src="media/badge-google-play.png" alt="Google Play, coming soon"><em>Coming soon</em></a>'
  const js = (href) => `android: CH === 'beta' ? { phone: 1, logo: 'android', label: 'Get the Android beta', short: 'Get the beta', href: '' }\n        : { phone: 1, logo: 'android', label: 'Get it on Google Play', short: 'Google Play', href: '${href}' }`
  assert.equal(websitePageState('download.html', liveHtml, pkg), 'live')
  assert.equal(websitePageState('mobile.html', soonHtml, pkg), 'soon')
  assert.equal(websitePageState('download.html', '<p>nothing</p>', pkg), null)
  assert.equal(websitePageState('site.js', js(store), pkg), 'live')
  assert.equal(websitePageState('site.js', js(''), pkg), 'soon')
  const site = (pages) => ({ fetch: async (url) => { const name = url.split('/').pop(); return name in pages ? { ok: true, text: async () => pages[name] } : { ok: false } }, website: 'https://example.com' })
  const live = await checkWebsite(pkg, site({ 'download.html': liveHtml, 'mobile.html': liveHtml, 'site.js': js(store) }))
  assert.equal(live.public, true)
  const soon = await checkWebsite(pkg, site({ 'download.html': soonHtml, 'mobile.html': soonHtml, 'site.js': js('') }))
  assert.equal(soon.public, false)
  const mixed = await checkWebsite(pkg, site({ 'download.html': soonHtml, 'mobile.html': liveHtml, 'site.js': js(store) }))
  assert.equal(mixed.public, 'mixed')
  assert.equal((await checkWebsite(pkg, site({ 'download.html': liveHtml }))).public, null)
  const pub = { public: true, status: 200 }
  assert.equal(verdict({ pkg, store: pub, declared: true, website: live }).ok, true)
  assert.match(verdict({ pkg, store: pub, declared: true, website: soon }).message, /website's Google Play badges disagree/)
  assert.equal(verdict({ pkg, store: pub, declared: true, website: mixed }).ok, false)
  assert.equal(verdict({ pkg, store: { public: false, status: 404 }, declared: false, website: soon }).ok, true)
  assert.equal(verdict({ pkg, store: { public: false, status: 404 }, declared: false, website: live }).ok, false)
  // An unreachable website gives no verdict on it.
  assert.equal(verdict({ pkg, store: pub, declared: true, website: { public: null, pages: {} } }).ok, true)
})
