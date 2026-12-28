#!/usr/bin/env node
// Promotes an Android build that is already in Google Play (uploaded to internal testing by android-release.yml) to
// another track: `beta` (open testing, the beta channel) or `production` (the stable channel). Run by
// .github/workflows/promote.yml with an access token of the Play service account (Workload Identity Federation, no key),
// before the service tag is made, so a refused promotion leaves no release behind that names this build.
// Play Developer API edits: the track's release becomes this build (status completed), with the release notes the
// build had on its track before. A build Play no longer has (replaced on internal by a newer upload) fails the promotion
// so the release agent can select a new candidate.
//
// Never interrupts a Google review. Play's edits.commit defaults to changesInReviewBehavior=CANCEL_IN_REVIEW_AND_SUBMIT:
// a promotion while earlier changes are in review (the app's first review, a store listing, another release) would
// cancel that review and start a new one. Every commit here passes ERROR_IF_IN_REVIEW, so Play refuses instead; the
// edit is deleted, nothing changes, and the script exits 3 with a message saying the review must end first. This is the
// automatic Android hold (docs/RELEASING.md, "Hold Android"); the variable PLAY_PROMOTE=off stays an extra manual stop.
// Env: PLAY_TOKEN (OAuth access token, scope androidpublisher), TRACK (beta or production), VERSION_NAME,
//      VERSION_CODE, PLAY_PACKAGE (default dev.dreamshift.mobile).
import { pathToFileURL } from 'node:url'
import { playBuildFor } from './release-lib.mjs'

/** Exit code when Play holds the promotion because earlier changes are in review. */
export const IN_REVIEW_EXIT = 3

/** Whether Play refused a commit because changes are in review (the answer's body, not the URL that names the flag). */
export function isInReviewRefusal(err) {
  return (err?.status === 400 || err?.status === 409) && /already have changes in review|changes in review|FAILED_PRECONDITION/i.test(String(err.body ?? ''))
}

export function explain(e, { track, versionName }) {
  if (isInReviewRefusal(e)) {
    return `Android held: Google is still reviewing earlier changes of this app (Play Console › Publishing overview › Changes in review). Nothing was changed on Google Play, so that review keeps running. Promote Android again once the review has ended, or promote this release without Android.`
  }
  if (e.status === 403 && track === 'production') {
    return `Android: Google Play refused the production release (403). The Play service account may only release to testing tracks: in Play Console › Users and permissions › the service account › App permissions (Dreamshift), add "Release to production, exclude devices, and use Play App Signing", then run the promotion again. ${e.message}`
  }
  if (e.status === 403) return `Android: Google Play refused (403): the service account needs "Release apps to testing tracks" for this app. ${e.message}`
  return `Android: ${e.message}`
}

/**
 * Puts `code` on `track`. → { done: true, already } or throws (err.inReview when Play holds it for a running review).
 * `deps.fetch` for tests.
 */
export async function promote({ token, pkg = 'dev.dreamshift.mobile', track, versionName, code }, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch
  const log = deps.log ?? console.log
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}`
  async function api(method, path, body) {
    const r = await fetchImpl(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const text = await r.text()
    if (!r.ok) { const e = new Error(`${method} ${path.replace(/\?.*/, '')}: ${r.status} ${text.slice(0, 400)}`); e.status = r.status; e.body = text; throw e }
    return text ? JSON.parse(text) : null
  }
  let edit
  try {
    edit = (await api('POST', '/edits', {})).id
    const tracks = (await api('GET', `/edits/${edit}/tracks`)).tracks ?? []
    // The release notes and stable plan name this exact build. A different build needs a new plan.
    const pick = playBuildFor(tracks, track, code)
    if (!pick || pick.fallback) throw new Error(`versionCode ${code} is no longer held by a Play track. Promote a newer commit with its own build.`)
    const name = pick.release?.name || versionName || String(pick.code)
    if (pick.already) {
      await api('DELETE', `/edits/${edit}`).catch(() => {})
      log(`Android: ${name} (${pick.code}) is already the ${track} release.`)
      return { done: true, already: true }
    }
    const release = { name, versionCodes: [String(pick.code)], status: 'completed', ...(pick.release?.releaseNotes ? { releaseNotes: pick.release.releaseNotes } : {}) }
    await api('PUT', `/edits/${edit}/tracks/${track}`, { track, releases: [release] })
    await api('POST', `/edits/${edit}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`)
    log(`Android: ${name} (versionCode ${pick.code}) is the ${track} release now${track === 'beta' ? ' (open testing)' : ''}. Google reviews it before it reaches people; it is public once scripts/play-public.mjs says so.`)
    return { done: true, already: false }
  } catch (e) {
    if (edit) await api('DELETE', `/edits/${edit}`).catch(() => {})
    e.inReview = isInReviewRefusal(e)
    throw e
  }
}

async function main() {
  const { PLAY_TOKEN, TRACK, VERSION_NAME, VERSION_CODE } = process.env
  if (!PLAY_TOKEN || !TRACK || !VERSION_CODE) { console.error('PLAY_TOKEN, TRACK and VERSION_CODE are needed.'); process.exit(1) }
  try {
    await promote({ token: PLAY_TOKEN, pkg: process.env.PLAY_PACKAGE || undefined, track: TRACK, versionName: VERSION_NAME, code: VERSION_CODE })
  } catch (e) {
    const msg = explain(e, { track: TRACK, versionName: VERSION_NAME })
    console.error(`::error::${msg}`)
    console.log(msg)
    process.exit(e.inReview ? IN_REVIEW_EXIT : 1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
