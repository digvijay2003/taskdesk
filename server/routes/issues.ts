// Issues (server/issues.ts, docs/todos.md): the issue tracker, shared with the team.
//   GET    /api/issues[?task=<id|self>]       { issues, groups, labels, people, me }
//   POST   /api/issues                        { title, notes?, status?, priority?, labels?, group?, assignee?, due?, remind? } → the issue
//   POST   /api/issues/restore                { issue } puts a removed one back (Undo)
//   POST   /api/issues/groups                 { name, color?, shared?, key? } → the group
//   POST   /api/issues/groups/:id             { name?, color?, shared?, key? }
//   DELETE /api/issues/groups/:id             its issues stay, without a group
//   POST   /api/issues/labels                 { name, color?, was? } adds, recolours or renames (was) a label
//   DELETE /api/issues/labels/:name
//   POST   /api/issues/import/linear          { teams?: ["LIN"] } the open Linear issues, once (again: only new ones)
//   GET    /api/issues/:idOrKey
//   POST   /api/issues/:idOrKey               the fields to change
//   DELETE /api/issues/:idOrKey
import type { Router } from './router.ts';
import { isAdmin } from '../authz.ts';
import { json, jsonCached, readBody, route } from './router.ts';
import { addGroup, addIssue, findIssue, listIssues, removeGroup, removeIssue, removeLabel, restoreIssue, setLabel, updateGroup, updateIssue, type Issue } from '../issues.ts';
import { importLinear } from '../issueimport.ts';
import { tidyLater } from '../issuetidy.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'issues') return false;
    const person = ctx.person;
    // An agent's call (tools.ts `api`): the activity says "agent".
    const agent = ctx.actor.kind === 'agent' || !!ctx.via;
    const actor = { person, agent };
    try {
      if (parts.length === 2) {
        if (method === 'GET') {
          const task = url.searchParams.get('task');
          // With an ETag (router.ts jsonCached): the phones read it with every list poll and mostly get a 304.
          return jsonCached(req, res, listIssues(person, task ? { task } : {}));
        }
        if (method === 'POST') {
          const body = await readBody(req);
          const tidy = body.tidy === true && !agent;
          delete body.tidy;
          const i = addIssue(actor, body);
          // Quick add: a small model names, files and labels it in the background (issuetidy.ts).
          if (tidy) tidyLater(person, i);
          return json(res, 200, i);
        }
      }
      if (parts[2] === 'restore' && parts.length === 3 && method === 'POST') {
        const body = await readBody(req);
        if (!body.issue || typeof body.issue !== 'object') return json(res, 400, { error: 'Send the issue to put back.' });
        return json(res, 200, restoreIssue(person, (body.issue ?? body.id) as { id?: unknown }));
      }
      if (parts[2] === 'groups') {
        if (parts.length === 3 && method === 'POST') return json(res, 200, addGroup(person, await readBody(req)));
        if (parts.length === 4 && method === 'POST') return json(res, 200, updateGroup(person, parts[3], await readBody(req)));
        if (parts.length === 4 && method === 'DELETE') {
          removeGroup(person, parts[3]);
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'Not found' });
      }
      if (parts[2] === 'labels') {
        if (parts.length === 3 && method === 'POST') return json(res, 200, setLabel(await readBody(req)));
        if (parts.length === 4 && method === 'DELETE') {
          removeLabel(decodeURIComponent(parts[3]));
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'Not found' });
      }
      if (parts[2] === 'import' && parts[3] === 'linear' && method === 'POST') {
        if (agent) return json(res, 403, { error: 'The person starts the Linear import (Issues › ⋯ › Import from Linear).' });
        // The server's Linear key reads the whole workspace: on a shared server only an admin imports it.
        if (!isAdmin(ctx)) return json(res, 403, { error: 'Only an admin of this server imports from Linear.' });
        const body = await readBody(req);
        return json(res, 200, await importLinear(person, Array.isArray(body.teams) ? body.teams.map(String) : undefined));
      }
      if (parts.length === 3) {
        if (method === 'GET') {
          const i = findIssue(person, parts[2]);
          return i ? json(res, 200, i) : json(res, 404, { error: 'No such issue.' });
        }
        if (method === 'POST' || method === 'PATCH') return json(res, 200, updateIssue(actor, parts[2], await readBody(req)));
        if (method === 'DELETE') {
          removeIssue(person, parts[2]);
          return json(res, 200, { ok: true });
        }
      }
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
    return json(res, 404, { error: 'Not found' });
  });
}
