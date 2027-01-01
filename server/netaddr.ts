// Resolved addresses the service must not reach for a person: the table of kit/lib/localaddr.mjs (this machine, the
// networks behind it, the special ranges) as Node BlockLists, and this machine's own addresses. email.ts's mail
// servers and a custom speech address ask internalAddress; a connector icon and a mail image ask blockedAddress.
import net from 'node:net';
import os from 'node:os';
import { ADDRESS_RANGES, type RangeKind } from '../kit/lib/localaddr.mjs';

/**
 * A check for the ranges of `kinds`. Node's BlockList reads every spelling of an address (0:0:0:0:0:0:0:1 is ::1) and
 * checks an IPv4-mapped one (::ffff:7f00:1, ::ffff:127.0.0.1) against the IPv4 ranges. IPv6 prefixes with an IPv4
 * address inside, which a gateway or the system may reach as that IPv4 address, get every IPv4 range too: the
 * IPv4-translated ::ffff:0:a.b.c.d (RFC 6145), the well-known NAT64 prefix 64:ff9b::a.b.c.d (RFC 6052) and 6to4
 * 2002:aabb:ccdd:: (RFC 3056). IPv4 addresses go to a list of their own: a BlockList checks an IPv4 address against
 * IPv6 rules too (as ::ffff:a.b.c.d, inside ::/8).
 */
function addressCheck(kinds: RangeKind[]): (ip: string) => boolean {
  const v4 = ADDRESS_RANGES.v4.filter((r) => kinds.includes(r[2]));
  const four = new net.BlockList();
  const six = new net.BlockList();
  for (const [a, n] of v4) four.addSubnet(a, n, 'ipv4'), six.addSubnet(a, n, 'ipv4');
  for (const [a, n, k] of ADDRESS_RANGES.v6) if (kinds.includes(k)) six.addSubnet(a, n, 'ipv6');
  const hex = (n: number) => n.toString(16);
  for (const [a, n] of v4) {
    const [b0, b1, b2, b3] = a.split('.').map(Number);
    const hi = hex((b0 << 8) | b1);
    const lo = hex((b2 << 8) | b3);
    six.addSubnet(`::ffff:0:${hi}:${lo}`, 96 + n, 'ipv6');
    six.addSubnet(`64:ff9b::${hi}:${lo}`, 96 + n, 'ipv6');
    six.addSubnet(`2002:${hi}:${lo}::`, 16 + n, 'ipv6');
  }
  return (ip) => (net.isIPv4(ip) ? four.check(ip, 'ipv4') : net.isIPv6(ip) && six.check(ip, 'ipv6'));
}

/** This machine, the networks behind it (private, CGNAT/the Dreamshift network, link-local) and the special ranges. */
export const internalAddress = addressCheck(['machine', 'network', 'special']);
const noFetch = addressCheck(['machine', 'network', 'special', 'nofetch']);

let own = { at: 0, set: new Set<string>() };
/** This machine's own addresses (also public ones: a connection to them stays on this machine, past the firewall),
 *  lower case, without a zone or an IPv4-mapped prefix; read again after a minute. `fresh` reads them now: for the
 *  checks that trust a caller as this machine (identity.ts, macchannel.ts), where an address the machine gave up a
 *  moment ago may already be another one's. The minute is fine for refusing fetches (blockedAddress). */
export function ownAddresses(fresh = false): Set<string> {
  if (fresh || Date.now() - own.at > 60_000) {
    const set = new Set<string>();
    for (const list of Object.values(os.networkInterfaces())) for (const i of list ?? []) set.add(i.address.toLowerCase().replace(/%.*$/, '').replace(/^::ffff:(?=\d+\.)/, ''));
    own = { at: Date.now(), set };
  }
  return own.set;
}

/** Whether the service must never fetch from an address: not an IP address, any range of the table (also inside an
 *  IPv6 form, documentation and relay ranges too), or this machine's own. */
export function blockedAddress(ip: string): boolean {
  const x = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  return !net.isIP(x) || noFetch(x) || ownAddresses().has(x);
}
