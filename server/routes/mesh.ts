// The Taskdesk network (mesh.ts, meshshare.ts, docs/mesh.md): the person's devices and network-only share links.
//   GET    /api/mesh                 → { on, control, devices }
//   POST   /api/mesh/join {kind}     → { code, control, target, expires }: a one-time code for a new device (the person
//                                       only, never an agent)
//   DELETE /api/mesh/devices/:id     → the person's own device leaves the network
//   GET    /api/mesh/hostkeys        → { keys }: the server's public SSH host keys, for the desktop app (meshlive.mjs pins them)
//   GET    /api/mesh/shares          → { shares }: network-only share links visible to the caller (#1240)
//   POST   /api/mesh/shares          → { share, path, link }: publish a local port on the server's network
//   DELETE /api/mesh/shares/:id      → stop sharing a port (owner or admin)
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { joinCode, meshConfig, meshDevices, removeDevice, sshHostKeys } from '../mesh.ts';
import { createShare, deleteShare, listShares, shareDeepLink, sharePath } from '../meshshare.ts';
import { isAdmin } from '../authz.ts';
import { isMultiplayer } from '../people.ts';
import { mobileToken, mobileTokenFor } from '../mobile.ts';

const blockedPorts = () => [Number(process.env.TASKDESK_PORT || 5270), Number(process.env.TASKDESK_MOBILE_PORT || 5272)].filter((n) => Number.isInteger(n) && n > 0);

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'mesh') return false;
    const cfg = meshConfig();
    try {
      if (method === 'GET' && parts.length === 2) {
        return json(res, 200, { on: !!cfg, control: cfg?.control ?? null, devices: cfg ? await meshDevices(ctx) : [] });
      }
      if (method === 'POST' && parts[2] === 'join' && parts.length === 3) {
        const body = (await readBody(req)) as { kind?: unknown };
        const phone = body?.kind === 'phone';
        const r = await joinCode(ctx, phone ? 'phone' : 'desktop');
        res.setHeader('cache-control', 'no-store');
        if (!r.ok) return json(res, r.status, { error: r.error });
        // The phone app also needs the person's phone-listener token (as in /api/mobile/pair): one scan does both.
        const code = phone ? `${r.code}&token=${encodeURIComponent(isMultiplayer() && ctx.person ? mobileTokenFor(ctx.person) : mobileToken())}` : r.code;
        return json(res, 200, { code, control: r.control, target: r.target, expires: r.expires });
      }
      if (method === 'GET' && parts[2] === 'hostkeys' && parts.length === 3) {
        return json(res, 200, { keys: cfg ? sshHostKeys() : [] });
      }
      if (method === 'DELETE' && parts[2] === 'devices' && parts.length === 4) {
        return (await removeDevice(ctx, parts[3])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'No such device of yours.' });
      }
      if (method === 'GET' && parts[2] === 'shares' && parts.length === 3) {
        const shares = listShares(ctx.person, isMultiplayer()).map((s) => ({ ...s, path: sharePath(s.id), link: shareDeepLink(s.id) }));
        return json(res, 200, { shares });
      }
      if (method === 'POST' && parts[2] === 'shares' && parts.length === 3) {
        const body = (await readBody(req)) as { port?: unknown; label?: unknown; people?: unknown; task?: unknown };
        const people = Array.isArray(body?.people) ? body.people.map(String) : [];
        const share = createShare({
          port: Number(body?.port),
          label: typeof body?.label === 'string' ? body.label : undefined,
          owner: ctx.person ?? '',
          people,
          task: typeof body?.task === 'string' ? body.task : undefined,
          blockedPorts: blockedPorts(),
          multi: isMultiplayer(),
        });
        return json(res, 201, { share, path: sharePath(share.id), link: shareDeepLink(share.id) });
      }
      if (method === 'DELETE' && parts[2] === 'shares' && parts.length === 4) {
        const out = deleteShare(parts[3], ctx.person, isMultiplayer(), isAdmin(ctx));
        if (out === 'not_found') return json(res, 404, { error: 'No such share link.' });
        if (out === 'forbidden') return json(res, 403, { error: 'Only the owner or an admin can stop this share link.' });
        return json(res, 200, { ok: true });
      }
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    return false;
  });
}
