// Whether a host is this machine: the desktop app's port of kit/lib/localaddr.mjs isThisMachine and isLoopbackName (the app ships only
// electron/). electron/thismachine.test.cjs runs the same cases (web/localaddr.cases.json); change the two together.

/** a.b.c.d as a number, or -1 when it is no IPv4 address (0 to 255, no leading zero). */
function v4Number(h) {
  const p = h.split('.');
  if (p.length !== 4 || p.some((x) => !/^(0|[1-9]\d{0,2})$/.test(x) || +x > 255)) return -1;
  return p.reduce((n, x) => n * 256 + +x, 0);
}

/** Whether a host (as in a URL: IPv6 in brackets or not, any case, a trailing dot) is this machine: localhost, any
 *  name under .localhost, 127.0.0.0/8, 0.0.0.0, ::1, :: and their IPv4-mapped forms. */
function isThisMachine(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h === '0.0.0.0' || h === '::1' || h === '::') return true;
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  const n = dotted ? v4Number(dotted[1]) : hex ? parseInt(hex[1], 16) * 65536 + parseInt(hex[2], 16) : v4Number(h);
  return (n >= 0 && Math.floor(n / 2 ** 24) === 127) || (!!(dotted || hex) && n === 0);
}

/** localhost, 127.0.0.1 or ::1 exactly as written (brackets or not, any case): where a key or a code goes to the
 *  address (kit/lib/localaddr.mjs isLoopbackName). */
function isLoopbackName(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

/** Whether a URL is the app's own service on this machine: its host exactly localhost, 127.0.0.1 or [::1]
 *  (isLoopbackName; the app trusts it with keys, a join handover and the computer-use consent); false for no URL. */
function isLoopbackUrl(url) {
  try {
    return isLoopbackName(new URL(url).hostname);
  } catch {
    return false;
  }
}

module.exports = { isLoopbackName, isLoopbackUrl, isThisMachine };
