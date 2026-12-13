// Snippets of the Inbox (server/snippets.ts, docs/inbox.md "Snippets"). The person and their own agents (through the
// `api` tool) read and change their own snippets; inserting one only fills a compose, sending stays the person's Send.
//   GET    /api/snippets          { snippets (A-Z), myName } (myName: the person's name for {my_name}, userName())
//   POST   /api/snippets          { id?, name, body, subject?, to?, cc?, bcc? } → { snippet, before } (before: null for a new one)
//   DELETE /api/snippets/:id      → { snippet } (the deleted one, for Undo)
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { deleteSnippet, listSnippets, saveSnippet } from '../snippets.ts';
import { userName } from '../settings.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'snippets') return false;
    const person = ctx.person;
    if (parts.length === 2 && method === 'GET') return json(res, 200, { snippets: listSnippets(person).sort((a, b) => a.name.localeCompare(b.name)), myName: userName(person) || '' });
    if (parts.length === 2 && method === 'POST') {
      const r = saveSnippet(person, await readBody(req));
      return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, 200, r);
    }
    if (parts.length === 3 && method === 'DELETE') {
      const s = deleteSnippet(person, parts[2]);
      return s ? json(res, 200, { snippet: s }) : json(res, 404, { error: 'No such snippet' });
    }
    return json(res, 404, { error: 'Not found' });
  });
}
