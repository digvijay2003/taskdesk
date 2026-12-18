// "Bring in sessions" (sessionimport.ts): GET the person's sessions from outside Dreamshift (this machine and their
// online Macs), POST the picked ones to make them tasks. The person and their own agents (the `api` tool) may use both.
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { actingPerson } from '../authz.ts';
import { isMultiplayer } from '../people.ts';
import { importable, importSessions, readPicks } from '../sessionimport.ts';
import { origin } from './tasks.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'session-import' || parts.length !== 2) return false;
    const me = actingPerson(ctx);
    if (isMultiplayer() && !me) return json(res, 403, { error: 'Only the person (or their own agents) can bring in their sessions.' });
    const person = isMultiplayer() ? me!.id : null;
    // GET /api/session-import: { sources: [{ id, name, computer, sessions: [{ engine, id, cwd, title, at }], error? }] }
    if (method === 'GET') return json(res, 200, { sources: await importable(person) });
    // POST /api/session-import { picks: [{ from, engine, id }] } → { imported: [{ id, taskId }], failed: [{ id, error }] }
    if (method === 'POST') {
      const picks = readPicks(await readBody(req));
      if (typeof picks === 'string') return json(res, 400, { error: picks });
      return json(res, 200, await importSessions(person, picks, origin(ctx).createdBy));
    }
    return false;
  });
}
