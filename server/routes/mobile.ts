// Pairing the phone app (iPhone and Android) from the web UI (no Mac, no SSH): the person's own pairing link for a QR code.
//   GET /api/mobile/pair   → { url, host, port, mesh }: taskdesk://pair?host=<Tailscale IPv4>&port=<mobile port>&token=…
//                            On a server of the Taskdesk network without Tailscale: { mesh: true } (no link), and ⇧I
//                            shows the phone invite link of POST /api/mesh/join instead (pairReply in mobile.ts).
//   POST /api/mobile/token → { token, target }: a phone that joined the Taskdesk network with a computer's invite link
//                            (a new server's setup code) asks for its own phone-listener token; target = the phone
//                            listener on the network (phoneTokenReply in mobile.ts). The person only, never an agent.
// The web UI's listeners with their identity checks (identity.ts). The phone listener (mobile.ts `allowed`) allows only
// GET /api/mobile/pair, with the bearer token's person: a phone shows the QR code to pair another phone of the same
// person. Multiplayer: only a person, only their own token; never an agent. Never logged, never cached.
import type { Router } from './router.ts';
import { route } from './router.ts';
import { pairLink, pairReply, phoneTokenReply } from '../mobile.ts';
import { meshConfig } from '../mesh.ts';

export function register(router: Router) {
  router.add((ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'mobile' || parts.length !== 3) return false;
    if (parts[2] === 'token' && method === 'POST') {
      const t = phoneTokenReply(ctx, meshConfig()?.mobileTarget ?? null);
      res.writeHead(t.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(t.body));
      return true;
    }
    if (parts[2] !== 'pair' || method !== 'GET') return false;
    const r = pairReply(pairLink(ctx), !!meshConfig());
    res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(r.body));
    return true;
  });
}
