// Adding people to a shared server from the app (addperson.ts). An admin's own click only: an agent never adds a person.
//   GET  /api/people-admin        → { people, mesh, status }  (admins)
//   POST /api/people-admin {name, login?, admin?} → { rid, id }  (admins; login only on a Tailscale server)
import crypto from 'node:crypto';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { isAdmin } from '../authz.ts';
import { isMultiplayer, listPeople } from '../people.ts';
import { meshConfig } from '../mesh.ts';
import { addStatus, checkNewPerson, writeRequest } from '../addperson.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'people-admin' || parts.length !== 2) return false;
    if (!isMultiplayer()) return json(res, 404, { error: 'People are for a shared server.' });
    if (!isAdmin(ctx) || ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only an admin adds people, with their own click.' });
    const mesh = !!meshConfig();
    if (method === 'GET') {
      const people = listPeople().map((p) => ({ id: p.id, name: p.name, admin: p.admin, login: p.logins[0] ?? '' }));
      return json(res, 200, { people, mesh, status: addStatus() });
    }
    if (method === 'POST') {
      const body = (await readBody(req, 4096)) as { name?: unknown; login?: unknown; admin?: unknown };
      const status = addStatus();
      if (!status.installed) return json(res, 409, { error: 'This server cannot add people from the app yet: an admin runs scripts/install-server.sh once.' });
      // A run that never ended (the machine restarted under it) does not block for ever.
      if (status.state === 'running' && Date.now() - (status.at ?? 0) < 30 * 60_000) return json(res, 409, { error: 'Another person is being added. Wait until it is done.' });
      const rid = crypto.randomBytes(8).toString('hex');
      const checked = checkNewPerson(
        { name: String(body.name ?? ''), login: typeof body.login === 'string' ? body.login : undefined, admin: body.admin === true },
        listPeople().map((p) => ({ id: p.id, name: p.name, logins: p.logins })),
        mesh,
        rid,
      );
      if (!checked.ok) return json(res, 400, { error: checked.error });
      try {
        writeRequest(checked.request);
      } catch (e) {
        return json(res, 409, { error: (e as Error).message });
      }
      return json(res, 200, { rid, id: checked.request.id });
    }
    return false;
  });
}
