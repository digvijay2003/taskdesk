#!/usr/bin/env node
// The Chrome extension's step of a promotion (docs/RELEASING.md, "The Chrome extension"), run by chrome-store.yml:
//   status [--item stable|beta]            the store's state of an item: live version, submitted version and its review
//   send --items stable,beta --taskdesk-version <X.Y.Z[-beta.N]> [--sha <commit>] [--release <tag>] [--dry-run]
//                                          builds each item's package (build-chrome-extension.mjs, store version from
//                                          Dreamshift's), then does what release-lib chromeStoreSteps says: upload and
//                                          submit (live once approved). Tags the commit chrome-<item>-v<store version>
//                                          (what the next promotion compares with) and puts the file on the release.
//   attach --release <tag>                 only the file on the release (a promotion that sends no item a package):
//                                          every beta and stable release carries the extension.
// Needs CWS_TOKEN (an access token with the scope https://www.googleapis.com/auth/chromewebstore, from the service
// account the workflow signs in as, no key), CWS_PUBLISHER_ID, and gh (GH_TOKEN) for the release and the tags.
// The item ids are CHROME_STORE_ID and CHROME_BETA_ID in server/chromestore.ts.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromeStoreSteps, chromeStoreVersion } from './release-lib.mjs'

const root = resolve(import.meta.dirname, '..')
const argv = process.argv.slice(2)
const cmd = argv[0]
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined }
const dryRun = argv.includes('--dry-run')
const REPO = process.env.GITHUB_REPOSITORY || 'dreamshiftdev/dreamshift'
const summary = (text) => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`) }
const say = (text) => { console.log(text); summary(text) }

const API = 'https://chromewebstore.googleapis.com'
/** The store id of an item (`stable` or `beta`) from server/chromestore.ts; '' when it has none. */
export const itemIdOf = (item, text = readFileSync(join(root, 'server/chromestore.ts'), 'utf8')) =>
  new RegExp(`${item === 'beta' ? 'CHROME_BETA_ID' : 'CHROME_STORE_ID'}(?:\\s*:\\s*string)?\\s*=\\s*'([a-p]{32})'`).exec(text)?.[1] ?? ''
function itemPath(item) {
  const publisher = (process.env.CWS_PUBLISHER_ID || '').trim()
  const id = itemIdOf(item)
  if (!process.env.CWS_TOKEN || !publisher || !id) throw new Error(`CWS_TOKEN, CWS_PUBLISHER_ID and the ${item} item id (server/chromestore.ts) are needed (docs/RELEASING.md, "The Chrome extension").`)
  return `publishers/${publisher}/items/${id}`
}

async function call(method, path, { body, zip } = {}) {
  const res = await fetch(`${API}/${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.CWS_TOKEN}`, ...(zip ? { 'content-type': 'application/zip' } : body ? { 'content-type': 'application/json' } : {}) },
    body: zip ?? (body ? JSON.stringify(body) : undefined),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : {} } catch { /* not JSON */ }
  if (!res.ok) throw new Error(`Chrome Web Store ${method} ${path.replace(/publishers\/[^/]+/, 'publishers/…')}: HTTP ${res.status} ${json?.error?.message ?? text.slice(0, 300)}`)
  return json ?? {}
}

/** fetchStatus in the shape chromeStoreSteps reads: { published, submitted: { version, state }, uploadState }. */
export function storeState(s) {
  const version = (r) => r?.distributionChannels?.map((d) => d.crxVersion).find(Boolean) ?? null
  const pub = s.publishedItemRevisionStatus
  const sub = s.submittedItemRevisionStatus
  return {
    published: pub?.state === 'PUBLISHED' ? version(pub) : null,
    publishedState: pub?.state ?? null,
    submitted: sub ? { version: version(sub), state: sub.state } : null,
    uploadState: s.lastAsyncUploadState ?? null,
    takenDown: !!s.takenDown,
    warned: !!s.warned,
  }
}

const fetchState = async (item) => storeState(await call('GET', `v2/${itemPath(item)}:fetchStatus`))

function stateText(s) {
  return [
    `Live: ${s.published ?? (s.publishedState ? `- (${s.publishedState})` : '-')}`,
    `Submitted: ${s.submitted ? `${s.submitted.version ?? '?'} (${s.submitted.state})` : '-'}`,
    ...(s.takenDown ? ['TAKEN DOWN for a policy violation: see the developer dashboard.'] : []),
    ...(s.warned ? ['Warned for a policy violation: see the developer dashboard.'] : []),
  ].join('. ')
}

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] }).trim()

const sha256Of = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

/** Builds the package of an item for a Dreamshift version: { file, name, sha256 }. */
function build(item, dreamshiftVersion) {
  const out = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'chrome-'))
  execFileSync(process.execPath, [join(root, 'scripts/build-chrome-extension.mjs'), '--out', out, '--taskdesk-version', dreamshiftVersion, '--channel', item], { stdio: 'inherit' })
  const name = `chrome-extension-${item === 'beta' ? 'beta-' : ''}${dreamshiftVersion}.zip`
  return { file: join(out, name), name, sha256: sha256Of(join(out, name)) }
}

const versionOfRelease = (tag) => tag.replace(/^v/, '')

async function attach() {
  const release = opt('release')
  if (!release) throw new Error('--release <tag>')
  const pkg = build('stable', versionOfRelease(release))
  if (dryRun) { say(`Dry run: ${pkg.name} would go on ${release}.`); return }
  gh(['release', 'upload', release, pkg.file, '--clobber', '--repo', REPO])
  say(`The file ${pkg.name} is on the release ${release}.`)
}

async function sendItem(item, dreamshiftVersion, sha) {
  const version = chromeStoreVersion(dreamshiftVersion)
  const { file, name, sha256 } = build(item, dreamshiftVersion)
  const before = await fetchState(item)
  say(`${item} item before: ${stateText(before)}`)
  if (before.takenDown) throw new Error(`The ${item} item is taken down in the Chrome Web Store: nothing is sent.`)
  const plan = chromeStoreSteps({ item, version, status: before })
  say(`${plan.note}${plan.steps.length ? ` Steps: ${plan.steps.join(', ')}.` : ''}`)
  if (dryRun) return
  const path = itemPath(item)
  for (const step of plan.steps) {
    if (step === 'cancel') await call('POST', `v2/${path}:cancelSubmission`)
    if (step === 'upload') {
      let r = await call('POST', `upload/v2/${path}:upload`, { zip: readFileSync(file) })
      for (let i = 0; r.uploadState === 'IN_PROGRESS' && i < 60; i++) {
        await new Promise((ok) => setTimeout(ok, 5000))
        const s = await call('GET', `v2/${path}:fetchStatus`)
        r = { ...r, uploadState: s.lastAsyncUploadState }
      }
      if (r.uploadState !== 'SUCCEEDED') throw new Error(`The upload of ${name} ended ${r.uploadState ?? 'without a state'}${r.itemError ? `: ${JSON.stringify(r.itemError)}` : ''}.`)
      say(`Uploaded ${name} (sha256 ${sha256.slice(0, 16)}).`)
    }
    if (step.startsWith('publish:')) {
      const r = await call('POST', `v2/${path}:publish`, { body: { publishType: step.slice('publish:'.length) } })
      for (const w of r.warningInfo?.warnings ?? []) say(`Warning from the store: ${w.reason}: ${w.description}`)
      say(`Submitted ${version} (goes live once approved): ${r.state ?? 'no state'}.`)
    }
  }
  say(`${item} item now: ${stateText(await fetchState(item))}`)
  if (sha) {
    const tag = `chrome-${item}-v${version}`
    try {
      gh(['api', '-X', 'POST', `repos/${REPO}/git/refs`, '-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`])
      say(`Tagged ${tag} on ${sha.slice(0, 8)}: the next promotion sends this item a package only when the extension changed since.`)
    } catch (e) {
      if (!/Reference already exists/.test(String(e.stderr || e.message))) throw e
      say(`${tag} exists already.`)
    }
  }
}

async function send() {
  const items = (opt('items') ?? '').split(',').filter(Boolean)
  const dreamshiftVersion = versionOfRelease(opt('taskdesk-version') ?? '')
  const sha = opt('sha')
  if (!items.length || items.some((i) => i !== 'stable' && i !== 'beta')) throw new Error('--items stable,beta (one or both)')
  chromeStoreVersion(dreamshiftVersion)
  for (const item of items) await sendItem(item, dreamshiftVersion, sha)
  if (dryRun) { say('Dry run: nothing sent.'); return }
  if (opt('release')) await attach()
}

async function status() {
  const s = await fetchState(opt('item') ?? 'stable')
  console.log(stateText(s))
}

const steps = { send, status, attach }
if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  if (!steps[cmd]) { console.error('Usage: chrome-store.mjs status [--item stable|beta] | send --items stable,beta --taskdesk-version X.Y.Z[-beta.N] [--sha <commit>] [--release <tag>] [--dry-run] | attach --release <tag> [--dry-run]'); process.exit(2) }
  try { await steps[cmd]() } catch (e) {
    console.error(`::error::${e.message}`)
    summary(`**Failed:** ${e.message}`)
    process.exit(1)
  }
}
