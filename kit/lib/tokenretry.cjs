// When an OAuth token endpoint's failure is worth another try, and how long to wait first: the one rule of every place
// that renews a connector's sign-in (the kit's gateway, kit/lib/gateway.mjs; the devices that mint a sealed sign-in,
// electron/connmint.cjs and its ports ios/Dreamshift/ConnMint.swift and android vault/ConnMint.kt). A provider's own
// outage (Google answers `internal_failure`, Microsoft `temporarily_unavailable`, any 5xx, a 429, no answer) is tried
// again within a few seconds, so a person never sees one blip as a failed approval or a broken connector; a refused
// sign-in (`invalid_grant`) or a refusal that names what is wrong (`invalid_client`, `invalid_scope`, any 4xx) is not:
// another try gives the same answer. Repeating a refresh is safe: it is what "Try again" did by hand, with the same
// refresh token.
//
// Cases shared with the phone apps: shared/oauth/tokenretry.cases.json (kit/test/tokenretry.test.mjs, ConnMintTests.swift,
// ConnMintTest.kt). electron/tokenretry.cjs is a copy of this file (the desktop app carries only electron/; the test
// checks that both are the same): change them together.
'use strict';

/** OAuth error codes of a provider's own trouble (RFC 6749 5.2 `temporarily_unavailable`/`server_error`, Google's
 *  `internal_failure`): another try may work. */
const TEMPORARY_ERRORS = ['temporarily_unavailable', 'server_error', 'internal_failure'];
/** OAuth error codes that say what is wrong with the request or the sign-in: another try gets the same answer. */
const FINAL_ERRORS = ['invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type', 'invalid_scope', 'access_denied'];
/** The waits before the second and the third try. */
const WAITS_MS = [500, 2000];
/** A Retry-After longer than this ends the tries at once (the provider asks for more than a person waits on a sheet). */
const RETRY_AFTER_MAX_MS = 5000;
/** No try starts later than this after the first one (a hung request that timed out is not tried again). */
const BUDGET_MS = 10_000;

/**
 * What a failed token request means: `signin` (the provider no longer accepts this sign-in: sign in again),
 * `temporary` (the provider's own trouble or no answer: try again), `refused` (anything else).
 * `{ status?, error?, network? }`: the HTTP status, the OAuth `error` of the answer, `network` when none came.
 */
function tokenFailure({ status, error, network } = {}) {
  const e = typeof error === 'string' ? error.trim().toLowerCase() : '';
  if (e === 'invalid_grant') return 'signin';
  if (FINAL_ERRORS.includes(e)) return 'refused';
  if (network || TEMPORARY_ERRORS.includes(e)) return 'temporary';
  const s = Number(status);
  if (s === 408 || s === 429 || (s >= 500 && s <= 599)) return 'temporary';
  return 'refused';
}

/** Retry-After in ms (seconds as a number or a string; a date or anything else: null). */
function retryAfterMs(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : /^\s*\d+(\.\d+)?\s*$/.test(String(v)) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : null;
}

/**
 * How long to wait before the next try after `tries` tries failed `temporary`, `elapsedMs` after the first one began;
 * null: no more tries. `retryAfter`: the answer's Retry-After header.
 */
function retryWait(tries, { retryAfter, elapsedMs = 0 } = {}) {
  if (!(tries >= 1) || tries > WAITS_MS.length) return null;
  let wait = WAITS_MS[tries - 1];
  const asked = retryAfterMs(retryAfter);
  if (asked !== null) {
    if (asked > RETRY_AFTER_MAX_MS) return null;
    wait = Math.max(wait, asked);
  }
  return elapsedMs + wait > BUDGET_MS ? null : wait;
}

/**
 * Runs `once` (one token request) and tries again by the rule above. `once` resolves to `{ ok: true, ... }` or
 * `{ ok: false, status?, error?, retryAfter? }`; a throw counts as no answer (`network`, `why` its message).
 * Resolves to the success, or the last failure with its `kind` (tokenFailure) and `tries`.
 */
async function retryToken(once, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const start = now();
  for (let tries = 1; ; tries++) {
    let r;
    try {
      r = await once();
    } catch (e) {
      // By characters, not UTF-16 units: the kept reason never ends in half an emoji.
      r = { ok: false, network: true, why: [...String(e?.message ?? e)].slice(0, 60).join('') };
    }
    if (r.ok) return r;
    const kind = tokenFailure(r);
    const wait = kind === 'temporary' ? retryWait(tries, { retryAfter: r.retryAfter, elapsedMs: now() - start }) : null;
    if (wait === null) return { ...r, kind, tries };
    await sleep(wait);
  }
}

/** The words for a failure of `kind` (`why`: the provider's error code or the status, never the request). */
function failureText(kind, why) {
  if (kind === 'signin') return 'The provider no longer accepts this sign-in (invalid_grant): sign the connector in again (Settings › Connectors).';
  if (kind === 'temporary') return `The provider had a temporary problem (${why}). Try again in a moment.`;
  return `The provider refused the refresh (${why}).`;
}

module.exports = { TEMPORARY_ERRORS, FINAL_ERRORS, WAITS_MS, RETRY_AFTER_MAX_MS, BUDGET_MS, tokenFailure, retryAfterMs, retryWait, retryToken, failureText };
