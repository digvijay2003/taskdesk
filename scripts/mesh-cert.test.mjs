// What mesh.sh says and does when Let's Encrypt gave no certificate for the Dreamshift network's name (scripts/server/lib.sh:
// le_kind, le_problem, le_fallback; #1198). Its limit of 5 certificates per name in 7 days (reached by reinstalls on one
// IP, as the default <ip>.sslip.io name stays the same) is named, with another name and the date Let's Encrypt gives;
// connection errors and unclear failures point to the firewall; too many failed tries report the retry delay.
// A default name whose limit is used up moves to <ip>.nip.io.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server', 'lib.sh')

function sh(call, env) {
  const r = spawnSync('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"; ${call}`], {
    env: { PATH: process.env.PATH, TASKDESK_PROVIDER: 'hetzner', ...env },
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}
const problem = (host, ip, log) => sh('le_problem "$H" "$I" "$L"', { H: host, I: ip, L: log })
const kind = (log) => sh('le_kind "$L"', { L: log })
const fallback = (host, def, chosen, ip, log) => sh('le_fallback "$H" "$D" "$C" "$I" "$L"', { H: host, D: def, C: chosen, I: ip, L: log })

// Headscale's line for the limit: long, with the words well past the first 240 characters mesh.sh shows.
const RATE_LIMITED =
  'Dec 10 09:12:03 vps headscale[812]: 2026-12-10T09:12:03Z ERR ../../../go/pkg/mod/golang.org/x/crypto/acme/autocert/autocert.go:400 > ' +
  'error="acme: error: 429 :: POST :: https://acme-v02.api.letsencrypt.org/acme/new-order :: urn:ietf:params:acme:error:rateLimited :: ' +
  'too many certificates (5) already issued for this exact set of identifiers in the last 168h0m0s, retry after 2026-12-12 07:41:09 UTC: ' +
  'see https://letsencrypt.org/docs/rate-limits/#new-certificates-per-exact-set-of-identifiers"'
const RATE_LIMITED_NO_DATE =
  'Dec 10 09:12:03 vps headscale[812]: http: TLS handshake error: 429 urn:ietf:params:acme:error:rateLimited: Error creating new order :: too many certificates already issued for exact set of domains'
const CLOSED_PORT =
  'Dec 10 09:12:03 vps headscale[812]: acme/autocert: unable to satisfy "https://acme-v02.api.letsencrypt.org/acme/authz/1" for domain "192-0-2-10.sslip.io": ' +
  'urn:ietf:params:acme:error:connection: 192.0.2.10: Timeout during connect (likely firewall problem)'
const FAILED_AUTHS =
  'Dec 10 09:12:03 vps headscale[812]: 429 urn:ietf:params:acme:error:rateLimited: too many failed authorizations (5) for "192-0-2-10.sslip.io" in the last 1h0m0s, retry after 2026-12-10 10:02:00 UTC'
const CAA = 'Dec 10 09:12:03 vps headscale[812]: acme/autocert: 403 urn:ietf:params:acme:error:caa: CAA record for example.com prevents issuance'

test('the limit per name is named as one, with another name and the date Let\'s Encrypt gives', () => {
  const msg = problem('192-0-2-10.sslip.io', '192.0.2.10', RATE_LIMITED)
  assert.match(msg, /Let's Encrypt has issued too many certificates for 192-0-2-10\.sslip\.io this week/)
  assert.match(msg, /TASKDESK_MESH_HOST=192\.0\.2\.10\.nip\.io/)
  assert.match(msg, /wait until 2026-12-12 07:41 UTC\./)
  assert.doesNotMatch(msg, /443\/tcp/)
})

test('without a date in the error the wait is the 7 days', () => {
  assert.match(problem('192-0-2-10.sslip.io', '192.0.2.10', RATE_LIMITED_NO_DATE), /wait until the 7 days are over\./)
})

test('the limit is found in any of the newest lines, not only the last one', () => {
  assert.equal(kind(`${RATE_LIMITED}\nDec 10 09:12:04 vps headscale[812]: acme: retrying in 1m`), 'ratelimit')
})

test('a name that already is <ip>.nip.io gets the dotted <ip>.sslip.io as the other one', () => {
  assert.match(problem('192.0.2.10.nip.io', '192.0.2.10', RATE_LIMITED), /TASKDESK_MESH_HOST=192\.0\.2\.10\.sslip\.io/)
})

test('without a public IPv4 the other name says where the address goes', () => {
  assert.match(problem('mesh.example.com', '', RATE_LIMITED), /TASKDESK_MESH_HOST=<public IPv4>\.nip\.io/)
})

const HETZNER_FIX = /Open 443\/tcp, 8444\/tcp, 3478\/udp and 41642\/udp in the firewall in front of the server \(Hetzner\): In the Hetzner Cloud Console open Firewalls/

test('a connection error says 443/tcp is blocked from outside, with the setup page\'s Hetzner steps', () => {
  assert.equal(kind(CLOSED_PORT), 'connection')
  const msg = problem('192-0-2-10.sslip.io', '192.0.2.10', CLOSED_PORT)
  assert.match(msg, /^443\/tcp is blocked from outside this server: a firewall in front of it \(the provider's cloud firewall/)
  assert.match(msg, HETZNER_FIX)
  assert.doesNotMatch(msg, /too many|TASKDESK_MESH_HOST/)
})

test('too many failed tries reports the pause and makes the firewall advice conditional', () => {
  assert.equal(kind(FAILED_AUTHS), 'failedauth')
  const msg = problem('192-0-2-10.sslip.io', '192.0.2.10', FAILED_AUTHS)
  assert.match(msg, /^Let's Encrypt paused certificate requests for 192-0-2-10\.sslip\.io after 5 failed authorization attempts/)
  assert.match(msg, /If the provider firewall still blocks 443\/tcp/)
  assert.doesNotMatch(msg, /443\/tcp is blocked from outside/)
  assert.match(msg, HETZNER_FIX)
  assert.match(msg, /after 2026-12-10 10:02 UTC\./)
  assert.doesNotMatch(msg, /TASKDESK_MESH_HOST/)
})

test('another ACME error is named, without the 443/tcp hint', () => {
  const msg = problem('mesh.example.com', '192.0.2.10', CAA)
  assert.match(msg, /refused a certificate for mesh\.example\.com \(caa\)/)
  assert.doesNotMatch(msg, /443\/tcp|too many/)
})

test('no ACME error in the log: the blocked port is the first thing to check, with the steps', () => {
  for (const log of ['', 'Dec 10 09:12:03 vps headscale[812]: listening and serving HTTPS on 192.0.2.10:443']) {
    assert.equal(kind(log), 'none')
    const msg = problem('192-0-2-10.sslip.io', '192.0.2.10', log)
    assert.match(msg, /log names no reason\. Most often 443\/tcp is blocked from outside this server/)
    assert.match(msg, HETZNER_FIX)
    assert.doesNotMatch(msg, /too many/)
  }
})

test('the default name moves to <ip>.nip.io by itself when its limit is used up', () => {
  assert.equal(fallback('192-0-2-10.sslip.io', '192-0-2-10.sslip.io', '0', '192.0.2.10', RATE_LIMITED), '192.0.2.10.nip.io')
})

test('no fallback for a chosen name, another problem, or without a public IPv4', () => {
  const def = '192-0-2-10.sslip.io'
  assert.equal(fallback(def, def, '1', '192.0.2.10', RATE_LIMITED), '', 'chosen by the person')
  assert.equal(fallback('mesh.example.com', def, '0', '192.0.2.10', RATE_LIMITED), '', 'not the default name')
  assert.equal(fallback(def, def, '0', '192.0.2.10', CLOSED_PORT), '', 'a closed port')
  assert.equal(fallback(def, def, '0', '192.0.2.10', FAILED_AUTHS), '', 'failed tries: another name does not open the port')
  assert.equal(fallback(def, def, '0', '', RATE_LIMITED), '', 'no public IPv4')
})

// #1327: a new account's first orders get passing errors from Let's Encrypt; Headscale gets past them by itself.
const NO_ACCOUNT =
  'Dec 11 00:42:10 vps headscale[812]: 2026-12-11T00:42:10Z ERR autocert.go:400 > error="acme: error: 400 :: POST :: ' +
  'https://acme-v02.api.letsencrypt.org/acme/new-order :: urn:ietf:params:acme:error:accountDoesNotExist :: No account exists with the provided key"'
const NO_AUTHZ =
  'Dec 11 00:43:51 vps headscale[812]: 2026-12-11T00:43:51Z ERR autocert.go:400 > error="acme: error: 404 :: POST :: ' +
  'https://acme-v02.api.letsencrypt.org/acme/authz/1/2 :: urn:ietf:params:acme:error:malformed :: No such authorization"'

test('accountDoesNotExist and "No such authorization" are passing errors, not a refusal', () => {
  assert.equal(kind(NO_ACCOUNT), 'passing')
  assert.equal(kind(`${NO_ACCOUNT}\n${NO_AUTHZ}`), 'passing')
  const msg = problem('192-0-2-10.sslip.io', '192.0.2.10', NO_AUTHZ)
  assert.doesNotMatch(msg, /refused/)
  assert.match(msg, /passing error \(No such authorization\)/)
  assert.match(msg, /Headscale tries again by itself/)
  assert.doesNotMatch(problem('192-0-2-10.sslip.io', '192.0.2.10', NO_ACCOUNT), /refused/)
})

test('a limit still wins over a passing error in the same lines', () => {
  assert.equal(kind(`${NO_AUTHZ}\n${RATE_LIMITED}`), 'ratelimit')
  assert.equal(kind(`${NO_ACCOUNT}\n${CLOSED_PORT}`), 'connection')
})

// le_wait with stubs: cert_ok is there after CERT_AFTER tries, acme_log prints LOG, sleep and setup_report are counted.
function wait(env) {
  const r = spawnSync('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"
tries=0; slept=0; reports=0
cert_ok() { tries=$((tries + 1)); [ "$tries" -gt "$CERT_AFTER" ]; }
acme_log() { printf '%s\\n' "$LOG"; }
sleep() { slept=$((slept + $1)); }
setup_report() { reports=$((reports + 1)); printf 'REPORT %s\\n' "$*"; }
rc=0; le_wait 192-0-2-10.sslip.io 90 "$MAX" || rc=$?
echo "rc=$rc slept=$slept reports=$reports"`], {
    env: { PATH: process.env.PATH, MAX: '600', ...env },
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stderr)
  const last = r.stdout.trim().split('\n').pop()
  const [, rc, slept, reports] = last.match(/rc=(\d+) slept=(\d+) reports=(\d+)/).map(Number)
  return { rc, slept, reports, out: r.stdout }
}

test('the install waits through passing errors until the certificate is there (#1327)', () => {
  // The issue's timeline: the certificate came about 3 min 20 s after Headscale started.
  const r = wait({ CERT_AFTER: '24', LOG: `${NO_ACCOUNT}\n${NO_AUTHZ}` })
  assert.equal(r.rc, 0)
  assert.ok(r.slept > 180, `waited ${r.slept}s`)
  assert.ok(r.reports >= 1, 'the setup page hears that it waits')
  assert.match(r.out, /REPORT info current=Waiting for the Let's Encrypt certificate for 192-0-2-10\.sslip\.io \(a passing error/)
  assert.match(r.out, /still waiting for the Let's Encrypt certificate/)
  assert.doesNotMatch(r.out, /stopped|refused/)
})

test('a final answer of Let\'s Encrypt ends the wait after the first minute and a half', () => {
  for (const log of [RATE_LIMITED, CLOSED_PORT, FAILED_AUTHS, CAA]) {
    const r = wait({ CERT_AFTER: '1000', LOG: log })
    assert.equal(r.rc, 1)
    assert.ok(r.slept >= 90 && r.slept < 100, `slept ${r.slept}s for ${log.slice(0, 60)}`)
    assert.equal(r.reports, 0)
  }
})

test('passing errors that never end stop at the overall limit', () => {
  const r = wait({ CERT_AFTER: '1000', LOG: NO_AUTHZ, MAX: '300' })
  assert.equal(r.rc, 1)
  assert.ok(r.slept >= 300 && r.slept < 330, `slept ${r.slept}s`)
  // A line every 30 s or so, not every try.
  assert.ok(r.reports >= 5 && r.reports <= 8, `${r.reports} reports`)
})

test('a certificate that comes at once needs no wait', () => {
  const r = wait({ CERT_AFTER: '0', LOG: '' })
  assert.deepEqual([r.rc, r.slept, r.reports], [0, 0, 0])
})

// #1198 retest on beta.2: a Hetzner cloud firewall without 443/tcp. Headscale's journal then has only "No such
// authorization" and, every few seconds, the TLS handshake of mesh.sh's own check of the certificate; later the
// failed tries add up to Let's Encrypt's limit of 5 per hour.
const HANDSHAKE = 'Dec 11 09:31:12 vps headscale[812]: 2026/12/11 09:31:12 http: TLS handshake error from 192.0.2.10:51234: acme/autocert: missing certificate'
const HANDSHAKE_EOF = 'Dec 11 09:31:17 vps headscale[812]: 2026/12/11 09:31:17 http: TLS handshake error from 192.0.2.10:51240: EOF'
const FAILED_AUTHS_HS =
  'Dec 11 09:33:40 vps headscale[812]: 2026/12/11 09:33:40 http: TLS handshake error from 192.0.2.10:51302: 429 urn:ietf:params:acme:error:rateLimited: ' +
  'too many failed authorizations (5) for "192-0-2-10.sslip.io" in the last 1h0m0s, retry after 2026-12-11 10:20:00 UTC: see https://letsencrypt.org/docs/rate-limits/#authorization-failures-per-hostname-per-account'
// Let's Encrypt's own words for a closed port, for TLS-ALPN-01 and HTTP-01 (Boulder's "likely firewall problem").
const ALPN_TIMEOUT =
  'Dec 11 09:32:02 vps headscale[812]: http: TLS handshake error from 192.0.2.10:51260: acme/autocert: unable to satisfy "https://acme-v02.api.letsencrypt.org/acme/authz/1/2" ' +
  'for domain "192-0-2-10.sslip.io": no viable challenge type found'
const ALPN_DETAIL = 'Dec 11 09:32:02 vps headscale[812]:         tls-alpn-01: 400 urn:ietf:params:acme:error:connection: 192.0.2.10: Timeout during connect (likely firewall problem)'
const REFUSED = 'Dec 11 09:32:02 vps headscale[812]: acme: authorization error for 192-0-2-10.sslip.io: 400 urn:ietf:params:acme:error:connection: 192.0.2.10: Connection refused'
const HTTP01 =
  'Dec 11 09:32:02 vps headscale[812]: acme: authorization error for 192-0-2-10.sslip.io: 400 urn:ietf:params:acme:error:connection: ' +
  '192.0.2.10: Fetching http://192-0-2-10.sslip.io/.well-known/acme-challenge/abc: Timeout during connect (likely firewall problem)'
const TLS_ERR = 'Dec 11 09:32:02 vps headscale[812]: acme: authorization error for 192-0-2-10.sslip.io: 400 urn:ietf:params:acme:error:tls: 192.0.2.10: Error getting validation data'

test('the handshakes of mesh.sh\'s own check are noise, not Let\'s Encrypt\'s answer (the beta.2 retest)', () => {
  assert.equal(kind(`${NO_AUTHZ}\n${HANDSHAKE}\n${HANDSHAKE_EOF}\n${HANDSHAKE}`), 'passing', 'waits on, does not stop as a refusal')
  assert.equal(kind(`${HANDSHAKE}\n${HANDSHAKE_EOF}`), 'none')
  assert.equal(sh('printf "%s\\n" "$L" | le_lines', { L: `${NO_AUTHZ}\n${HANDSHAKE}\n${HANDSHAKE_EOF}\n${FAILED_AUTHS_HS}` }), `${NO_AUTHZ}\n${FAILED_AUTHS_HS}`)
  const msg = problem('192-0-2-10.sslip.io', '192.0.2.10', `${NO_AUTHZ}\n${HANDSHAKE}`)
  assert.doesNotMatch(msg, /refused/)
  assert.match(msg, /443\/tcp is most likely blocked from outside this server/)
  assert.match(msg, HETZNER_FIX)
})

test('the failed tries in a Headscale log show the pause, Hetzner steps and the next try', () => {
  const log = `${NO_AUTHZ}\n${HANDSHAKE}\n${FAILED_AUTHS_HS}\n${HANDSHAKE}`
  assert.equal(kind(log), 'failedauth')
  const msg = problem('192-0-2-10.sslip.io', '192.0.2.10', log)
  assert.match(msg, /^Let's Encrypt paused certificate requests/)
  assert.match(msg, HETZNER_FIX)
  assert.match(msg, /after 2026-12-11 10:20 UTC\./)
})

test('Let\'s Encrypt\'s connection errors are a closed port, final, even next to passing errors', () => {
  for (const log of [`${ALPN_TIMEOUT}\n${ALPN_DETAIL}`, REFUSED, HTTP01, TLS_ERR, `${NO_AUTHZ}\n${ALPN_DETAIL}\n${HANDSHAKE}`]) {
    assert.equal(kind(log), 'connection', log)
    assert.match(problem('192-0-2-10.sslip.io', '192.0.2.10', log), /^443\/tcp is blocked from outside this server[\s\S]*\(Hetzner\)/)
    const r = wait({ CERT_AFTER: '1000', LOG: log })
    assert.equal(r.rc, 1)
    assert.ok(r.slept >= 90 && r.slept < 100, `slept ${r.slept}s`)
  }
})

test('each provider gets its own steps, and an unknown one the general line', () => {
  assert.match(sh('fw_fix', { TASKDESK_PROVIDER: 'aws' }), /\(AWS\): In the EC2 console/)
  assert.match(sh('fw_fix', { TASKDESK_PROVIDER: 'other' }), /\(your provider\): Your provider’s firewall/)
})
