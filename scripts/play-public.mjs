#!/usr/bin/env node
// Whether the Android app is really on Google Play for everyone, seen from outside (no Google account, no Play key).
// The store page https://play.google.com/store/apps/details?id=<package> answers 404 until Google has approved a
// public release (open testing or production) and 200 after. The open testing opt-in page cannot be read without a
// Google sign-in, so the store page is the one public signal.
//
// "Live on Google Play" means this check passed, never a Play Console status: the Console says "Published" for a
// submission whose track can still be paused, and an approval takes a while to reach the store.
// It also compares the result with PLAY_PUBLIC in web/phoneapp.ts (the apps send people to the store and the opt-in
// page only when it is true): a mismatch exits 2, so .github/workflows/play-public.yml turns red and says which way
// to flip it (and the website's Google Play badges with it, dreamshiftdev/website site.js, mobile.html, download.html).
// It reads those three pages on the live website too: their Google Play badges must link to the store (public) or say
// "Coming soon" (not public), the same way as the store page; a mismatch also exits 2.
// Env: PLAY_PACKAGE (default dev.dreamshift.mobile), WEBSITE (default https://dreamshift.dev). Prints JSON on the last line.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const storeUrl = (pkg) => `https://play.google.com/store/apps/details?id=${pkg}&hl=en`

/** → { public: true|false|null, status } (null when Google answered something else, e.g. a 429 or 5xx). */
export async function checkStore(pkg, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch
  for (let attempt = 0; attempt < 3; attempt++) {
    let status = 0
    try {
      const r = await fetchImpl(storeUrl(pkg), { redirect: 'follow', headers: { 'accept-language': 'en' } })
      status = r.status
    } catch { status = 0 }
    if (status === 200) return { public: true, status }
    if (status === 404) return { public: false, status }
    if (attempt < 2) await new Promise((r) => setTimeout(r, deps.retryMs ?? 3000))
    else return { public: null, status }
  }
}

/** PLAY_PUBLIC as written in web/phoneapp.ts. */
export function declaredPublic(source) {
  const m = /export const PLAY_PUBLIC\s*=\s*(true|false)\b/.exec(source)
  if (!m) throw new Error('web/phoneapp.ts has no `export const PLAY_PUBLIC = true|false`.')
  return m[1] === 'true'
}

/** The website's pages that carry the Google Play badges. */
export const WEBSITE_PAGES = ['download.html', 'mobile.html', 'site.js']

/**
 * What one website page shows for Google Play: 'live' (a link to the store page), 'soon' (a "Coming soon" badge, or in
 * site.js the Android entry without a link), or null when neither is found (the page changed shape).
 */
export function websitePageState(name, text, pkg) {
  const store = `https://play.google.com/store/apps/details?id=${pkg}`
  if (name.endsWith('.js')) {
    const android = /android:\s*CH === 'beta'[\s\S]*?label: 'Get it on Google Play'[^}]*}/.exec(text)?.[0]
    if (!android) return null
    return android.includes(store) ? 'live' : /href:\s*''\s*}$/.test(android) ? 'soon' : null
  }
  if (/class="badge[^"]*\bsoon\b[^"]*"[^>]*>\s*<img[^>]*badge-google-play/.test(text)) return 'soon'
  return text.includes(`href="${store}"`) ? 'live' : null
}

/** Reads the website's Google Play badges. → { public: true|false|null, pages: { name: state } } */
export async function checkWebsite(pkg, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch
  const base = (deps.website || 'https://dreamshift.dev').replace(/\/$/, '')
  const pages = {}
  for (const name of WEBSITE_PAGES) {
    let text = null
    try {
      const r = await fetchImpl(`${base}/${name}`, { redirect: 'follow' })
      if (r.ok) text = await r.text()
    } catch { text = null }
    pages[name] = text === null ? 'unreachable' : websitePageState(name, text, pkg)
  }
  const states = Object.values(pages)
  if (states.includes('unreachable')) return { public: null, pages }
  if (states.every((s) => s === 'live')) return { public: true, pages }
  if (states.every((s) => s === 'soon')) return { public: false, pages }
  return { public: 'mixed', pages }
}

/** What to tell people. → { ok, message } */
export function verdict({ pkg, store, declared, website }) {
  const app = appVerdict({ pkg, store, declared })
  if (!app.ok || !website || store.public === null || website.public === null) return app
  const list = Object.entries(website.pages).map(([n, s]) => `${n}: ${s ?? 'no Google Play badge found'}`).join(', ')
  if (website.public === store.public) return { ok: true, message: `${app.message} The website's Google Play badges agree (${list}).` }
  const want = store.public ? 'link to the store page and the open testing opt-in' : 'say "Coming soon"'
  return { ok: false, message: `${app.message} But the website's Google Play badges disagree (${list}): they should ${want} (dreamshiftdev/website: site.js, mobile.html, download.html).` }
}

function appVerdict({ pkg, store, declared }) {
  if (store.public === null) return { ok: true, message: `Google Play answered ${store.status || 'nothing'} for ${pkg}; no verdict this time.` }
  if (store.public && declared) return { ok: true, message: `${pkg} is public on Google Play, and PLAY_PUBLIC is true.` }
  if (!store.public && !declared) return { ok: true, message: `${pkg} is not public on Google Play yet (store page 404); PLAY_PUBLIC stays false and the website shows "Coming soon".` }
  if (store.public) return { ok: false, message: `${pkg} is public on Google Play now (store page 200), but PLAY_PUBLIC in web/phoneapp.ts is false: set it to true, and put the Google Play links back on the website (dreamshiftdev/website: site.js, mobile.html, download.html).` }
  return { ok: false, message: `${pkg} is NOT public on Google Play (store page 404), but PLAY_PUBLIC in web/phoneapp.ts is true: phones and the website send people to a dead page. Set it to false (and the website's badges to "Coming soon") until the store page answers.` }
}

async function main() {
  const pkg = process.env.PLAY_PACKAGE || 'dev.dreamshift.mobile'
  const store = await checkStore(pkg)
  const declared = declaredPublic(readFileSync(new URL('../web/phoneapp.ts', import.meta.url), 'utf8'))
  const website = await checkWebsite(pkg, { website: process.env.WEBSITE })
  const v = verdict({ pkg, store, declared, website })
  console.log(v.message)
  console.log(JSON.stringify({ package: pkg, public: store.public, status: store.status, declared, website: website.pages, ok: v.ok }))
  if (!v.ok) { console.error(`::error::${v.message}`); process.exit(2) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
