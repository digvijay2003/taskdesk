#!/usr/bin/env node
// Promotes a TestFlight build to the beta channel: puts it into the app's external group "Public Beta" (the public
// TestFlight link) and submits it to Apple's beta review, so everyone with the link gets it once Apple has passed it.
// Run by .github/workflows/promote.yml (to beta) for the newest build whose tag ios-b<build> is on or before the
// promoted commit; by hand: `BUILD=2052 node scripts/testflight-public.mjs` or `node scripts/testflight-public.mjs 2052`.
// Every upload (testflight.yml) goes only to the internal group "Team" (the edge channel). This waits until App Store
// Connect has processed the build (up to 40 min), copies "What to Test" from the build before (or a default), adds
// the build to the group and submits it (a build submitted before is only reported; another build in Apple's review is a
// warning, retried by the next promotion). Fails when the group does not exist (make the external group with its public
// link in App Store Connect).
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_FILE (the .p8), ASC_BUNDLE_ID (the app's bundle id), BUILD (the build
//      number, or the first argument), ASC_PUBLIC_GROUP (default Public Beta), RETRY=1 (only a retry of the current beta's build: an expired build only warns).
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { reviewOutcome } from './release-lib.mjs';

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_FILE } = process.env;
const BUILD = process.argv[2] || process.env.BUILD;
const BUNDLE = process.env.ASC_BUNDLE_ID;
const GROUP = process.env.ASC_PUBLIC_GROUP || 'Public Beta';
const WAIT_MIN = Number(process.env.ASC_WAIT_MIN || 40);
const DEFAULT_TEST = 'No Dreamshift yet? Tap Try the demo on the first screen. With your own Dreamshift: press Shift+I there and scan the code. Tell us what is broken or confusing.';
if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_KEY_FILE || !BUNDLE || !BUILD) { console.error('ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_FILE, ASC_BUNDLE_ID and BUILD are needed.'); process.exit(1); }

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' })}.${b64({ iss: ASC_ISSUER_ID, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' })}`;
  const sig = sign('sha256', Buffer.from(head), { key: createPrivateKey(readFileSync(ASC_KEY_FILE)), dsaEncoding: 'ieee-p1363' });
  return `${head}.${sig.toString('base64url')}`;
}
async function api(method, path, body) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method, headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) { const e = new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`); e.status = r.status; throw e; }
  return text ? JSON.parse(text) : null;
}

const app = (await api('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE)}`)).data[0];
if (!app) throw new Error(`No app with bundle id ${BUNDLE} in App Store Connect.`);
const group = (await api('GET', `/v1/apps/${app.id}/betaGroups?limit=200`)).data.find((g) => g.attributes.name === GROUP && !g.attributes.isInternalGroup);
if (!group) { console.error(`No external group "${GROUP}" in App Store Connect: make it (with its public link) first.`); process.exit(1); }

// App Store Connect lists an upload only after a few minutes, then processes it.
let build;
for (const until = Date.now() + WAIT_MIN * 60_000; Date.now() < until; await new Promise((r) => setTimeout(r, 30_000))) {
  build = (await api('GET', `/v1/builds?filter[app]=${app.id}&filter[version]=${encodeURIComponent(BUILD)}&limit=1`)).data[0];
  if (build?.attributes.processingState === 'VALID') break;
  if (build && ['FAILED', 'INVALID'].includes(build.attributes.processingState)) throw new Error(`Build ${BUILD} is ${build.attributes.processingState}.`);
}
if (build?.attributes.processingState !== 'VALID') throw new Error(`Build ${BUILD} was not processed within ${WAIT_MIN} min; add it to ${GROUP} by hand.`);
if (build.attributes.expired) {
  // A retry of the current beta's build without a new beta (RETRY=1): an expired one is no reason to fail it.
  if (process.env.RETRY === '1') { console.log(`::warning::Build ${BUILD} of the current beta has expired in TestFlight (90 days); the next beta brings a newer one.`); process.exit(0); }
  throw new Error(`Build ${BUILD} has expired in TestFlight (90 days): promote a newer one.`);
}

// What to Test: the build before's text, so testers always see one.
const before = (await api('GET', `/v1/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=5&include=betaBuildLocalizations`));
const prior = (before.included ?? []).find((l) => l.type === 'betaBuildLocalizations' && l.attributes.whatsNew && l.attributes.locale === 'en-US');
const whatsNew = prior?.attributes.whatsNew || DEFAULT_TEST;
const locs = (await api('GET', `/v1/builds/${build.id}/betaBuildLocalizations`)).data;
const mine = locs.find((l) => l.attributes.locale === 'en-US');
if (mine) { if (!mine.attributes.whatsNew) await api('PATCH', `/v1/betaBuildLocalizations/${mine.id}`, { data: { type: 'betaBuildLocalizations', id: mine.id, attributes: { whatsNew } } }); }
else await api('POST', '/v1/betaBuildLocalizations', { data: { type: 'betaBuildLocalizations', attributes: { locale: 'en-US', whatsNew }, relationships: { build: { data: { type: 'builds', id: build.id } } } } });

// Submitted already (an earlier promotion, or a later promotion that retries a build Apple did not take yet)? Then only say
// where it stands.
const had = (await api('GET', `/v1/builds/${build.id}/betaAppReviewSubmission`).catch((e) => { if (e.status === 404) return null; throw e; }))?.data;
if (had) { console.log(`Build ${BUILD} was submitted to Apple's beta review before: ${had.attributes.betaReviewState}.`); process.exit(0); }
await api('POST', `/v1/betaGroups/${group.id}/relationships/builds`, { data: [{ type: 'builds', id: build.id }] });
try {
  const s = await api('POST', '/v1/betaAppReviewSubmissions', { data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: build.id } } } } });
  console.log(`Build ${BUILD} is in ${GROUP} and submitted to Apple's beta review (${s.data.attributes.betaReviewState}).`);
} catch (e) {
  const outcome = reviewOutcome(e.status, e.message);
  if (outcome === 'error') throw e;
  // Apple reviews one build of an app at a time: this one waits in the group, and the next promotion
  // (promote.yml) submits it again. Not a failure of the run.
  if (outcome === 'waiting') console.log(`::warning::Build ${BUILD} is in ${GROUP}, but Apple is reviewing another build of the app: the next promotion submits it again.`);
  else console.log(`Build ${BUILD} is in ${GROUP}; beta review: ${e.message.slice(0, 200)}`);
}
