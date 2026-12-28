// Addresses that are this machine or a network behind it: the one table and its two rules. Pure, no imports, plain
// ES5 inside the rules (the server browser's PAC script runs the same code as text, localPacFunction).
//
// - isThisMachine(host): this machine itself (localhost, any name under .localhost, 127.0.0.0/8, 0.0.0.0, ::1, ::
//   and their IPv4-mapped forms). An approval page, a sign-in link or a saved server that is this machine.
// - isLocalNetwork(host): this machine or a network behind it, as a name or an address literal: the private IPv4
//   ranges, 100.64.0.0/10 (CGNAT, the Dreamshift network), link-local, IPv6 unique local and link-local, and names
//   under .local (mDNS), .lan, .internal and .home.arpa. A webhook address on it is not public (routes/webhooks.ts),
//   a custom model endpoint on it needs no key (providers.ts nearHost).
// - staysDirect(host): the narrower rule of the server browser (browserproxy.ts, the PAC script): what it reaches
//   without its exit. Loopback, localhost and .localhost, the private IPv4 ranges, 100.64.0.0/10 and .local; the
//   ranges marked `direct` below. Not link-local (the cloud's metadata service at 169.254.169.254), not IPv6
//   networks, mapped forms or 0.0.0.0, not .lan/.internal/.home.arpa names (metadata.google.internal): those go
//   through the exit like any site.
// - isLoopbackName(host): localhost, 127.0.0.1 or ::1 exactly as written. Where a key or a secret goes to the address
//   (the vault link, a plain-http speech endpoint): a name under .localhost or another 127.x address is this machine
//   too, but outside a browser a resolver may answer such a name otherwise.
// - ADDRESS_RANGES: the same table for the checks of resolved addresses (server/netaddr.ts builds its BlockList from
//   it): `machine` and `network` as above, `special` the other ranges no public host has (a request of the service
//   never goes there), `nofetch` documentation, relay and IPv4-in-IPv6 ranges (no icon or mail image is ever there).
// The cases are in web/localaddr.cases.json; the desktop app, which ships only electron/, runs them against its port
// of isThisMachine (electron/thismachine.cjs).

/** [first address, prefix length, kind, 'direct' when the server browser reaches it without its exit]. */
export const ADDRESS_RANGES = {
  v4: [
    ['0.0.0.0', 8, 'special'],
    ['10.0.0.0', 8, 'network', 'direct'],
    ['100.64.0.0', 10, 'network', 'direct'],
    ['127.0.0.0', 8, 'machine', 'direct'],
    ['169.254.0.0', 16, 'network'],
    ['172.16.0.0', 12, 'network', 'direct'],
    ['192.0.0.0', 24, 'special'],
    ['192.0.2.0', 24, 'nofetch'], // documentation
    ['192.88.99.0', 24, 'nofetch'], // the old 6to4 relay (private-scan: allow IANA special-purpose range)
    ['192.168.0.0', 16, 'network', 'direct'],
    ['198.18.0.0', 15, 'special'],
    ['198.51.100.0', 24, 'nofetch'], // documentation
    ['203.0.113.0', 24, 'nofetch'], // documentation
    ['224.0.0.0', 3, 'special'],
  ],
  v6: [
    ['::', 8, 'nofetch'], // every IPv4-in-IPv6 form (mapped, translated, compatible) and nothing public
    ['::', 96, 'special'], // the unspecified address, ::1 and the deprecated IPv4-compatible ::a.b.c.d (::7f00:1)
    ['64:ff9b::', 96, 'nofetch'], // NAT64 (the special ranges inside it are internal too, server/netaddr.ts)
    ['64:ff9b:1::', 48, 'special'], // NAT64 for a local network (RFC 8215)
    ['100::', 64, 'nofetch'], // discard
    ['2001::', 23, 'nofetch'], // IETF protocol assignments
    ['2001::', 32, 'special'], // Teredo: an IPv4 address tunnelled inside
    ['2001:db8::', 32, 'nofetch'], // documentation
    ['2002::', 16, 'nofetch'], // 6to4 (the special ranges inside it are internal too)
    ['fc00::', 7, 'network'],
    ['fe80::', 10, 'network'],
    ['fec0::', 10, 'network'], // site-local, deprecated
    ['ff00::', 8, 'special'],
  ],
}

/** The endings under which every name is on a local network (localhost itself is this machine). */
const ENDINGS = ['.localhost', '.local', '.lan', '.internal', '.home.arpa']

/** a.b.c.d as a number, or -1 when it is no IPv4 address as the URL parser and net.isIPv4 write it (0 to 255, no
 *  leading zero). */
function v4Number(h) {
  var p = h.split('.')
  if (p.length !== 4) return -1
  var n = 0
  for (var i = 0; i < 4; i++) {
    if (!/^(0|[1-9]\d{0,2})$/.test(p[i]) || +p[i] > 255) return -1
    n = n * 256 + +p[i]
  }
  return n
}

/** The IPv4 number of an IPv4-mapped IPv6 address (::ffff:a.b.c.d, or ::ffff:7f00:1 as the URL parser writes it),
 *  else -1. */
function mappedV4(h) {
  var m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h)
  if (m) return v4Number(m[1])
  m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)
  return m ? parseInt(m[1], 16) * 65536 + parseInt(m[2], 16) : -1
}

/** The host without brackets, a trailing dot or case. */
function bare(host) {
  return String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

/** Ranges as [the first address's number divided by 2^(bits - length), length], for one kind or several. IPv6 ranges
 *  only up to /16 (their first group decides): the local ones are all that short. */
function numbered(list, kinds, bits) {
  var out = []
  for (var i = 0; i < list.length; i++) {
    var r = list[i]
    if (kinds.indexOf(r[2]) < 0 || (bits === 16 && r[1] > 16)) continue
    var first = bits === 32 ? v4Number(r[0]) : parseInt(r[0].split(':')[0] || '0', 16)
    out.push([Math.floor(first / Math.pow(2, bits - r[1])), r[1]])
  }
  return out
}

const MACHINE_V4 = numbered(ADDRESS_RANGES.v4, ['machine'], 32)
const LOCAL_V4 = numbered(ADDRESS_RANGES.v4, ['machine', 'network'], 32)
const LOCAL_V6 = numbered(ADDRESS_RANGES.v6, ['network'], 16)
const DIRECT_V4 = numbered(ADDRESS_RANGES.v4.filter((r) => r[3] === 'direct'), ['machine', 'network'], 32)

/** Whether `n` (an address's number, or -1) lies in one of `ranges` of a `bits`-bit address. */
function inRanges(n, ranges, bits) {
  if (n < 0) return false
  for (var i = 0; i < ranges.length; i++) if (Math.floor(n / Math.pow(2, bits - ranges[i][1])) === ranges[i][0]) return true
  return false
}

/** Whether a host (as in a URL: IPv6 in brackets or not, any case, a trailing dot) is this machine itself. */
export function isThisMachine(host) {
  var h = bare(host)
  if (h === 'localhost' || /\.localhost$/.test(h) || h === '0.0.0.0' || h === '::1' || h === '::') return true
  var m = mappedV4(h)
  return inRanges(v4Number(h), MACHINE_V4, 32) || m === 0 || inRanges(m, MACHINE_V4, 32)
}

/** Whether a host (as in a URL) is this machine or on a network behind it. */
export function isLocalNetwork(host) {
  var h = bare(host)
  if (isThisMachine(h)) return true
  for (var i = 0; i < ENDINGS.length; i++) if (h.length > ENDINGS[i].length && h.slice(-ENDINGS[i].length) === ENDINGS[i]) return true
  if (inRanges(v4Number(h), LOCAL_V4, 32) || inRanges(mappedV4(h), LOCAL_V4, 32)) return true
  var g = /^([0-9a-f]{1,4}):[0-9a-f:]*$/.exec(h)
  return !!g && inRanges(parseInt(g[1], 16), LOCAL_V6, 16)
}

/** Whether a host is this machine's loopback exactly as written: localhost, 127.0.0.1 or ::1 (brackets or not, any case). */
export function isLoopbackName(host) {
  var h = String(host).toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '127.0.0.1' || h === '::1'
}

/** Whether the server browser reaches a host (as in a URL, any case, IPv6 in brackets or not) without its exit. */
export function staysDirect(host) {
  var h = String(host).toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h === '::1' || /\.localhost$/.test(h) || /\.local$/.test(h)) return true
  return inRanges(v4Number(h), DIRECT_V4, 32)
}

/** staysDirect as a function `isLocal(host)` of a PAC script: the same code, its table written in. */
export function localPacFunction() {
  const data = { DIRECT_V4 }
  return [
    'function isLocal(host) {',
    ...Object.entries(data).map(([k, v]) => `  var ${k} = ${JSON.stringify(v)};`),
    ...[v4Number, inRanges, staysDirect].map((f) => `  ${f.toString()}`),
    '  return staysDirect(host);',
    '}',
  ].join('\n')
}
