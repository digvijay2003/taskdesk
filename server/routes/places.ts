// Places: where tasks run (this machine, other machines over SSH, or Auto), the default place.
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { listTasks } from '../store.ts';
import { getSettings, saveSettings } from '../settings.ts';
import { getPlace, listPlaces, PlacesStoreError, placeStatus, removePlace, savePlace } from '../places.ts';
import { AUTO } from '../auto.ts';
import { isServer } from '../mode.ts';
import { MAC_PLACE } from '../macplace.ts';
import { isAdmin } from '../authz.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] === 'places') {
      if (method === 'GET' && parts.length === 2) {
        const fresh = url.searchParams.get('fresh') === '1';
        const auto = getSettings().place === AUTO;
        const def = auto ? AUTO : getPlace(getSettings().place).id;
        const list = await Promise.all(listPlaces().map(async (p) => ({ ...p, default: p.id === def, tasks: listTasks().filter((t) => t.status !== 'archived' && (t.place ?? 'mac') === p.id).length, status: await placeStatus(p, fresh) })));
        // "Auto" (Taskdesk picks per task) when there is another place to pick (never the person's Mac).
        if (list.filter((p) => !p.mac).length > 1) list.unshift({ id: AUTO, name: 'Auto', default: auto, tasks: 0, status: { ok: true, checkedAt: Date.now() } } as (typeof list)[number]);
        return json(res, 200, list);
      }
      // Adding, removing and the default are an admin's (the web and the phone apps show them only to admins; on a
      // single computer the person is the admin).
      if (method === 'POST' && !isAdmin(ctx)) return json(res, 403, { error: 'Only an admin of this server can change the places.' });
      if (method === 'POST' && parts.length === 2) {
        const body = await readBody(req);
        try {
          const p = savePlace({ id: body.id ? String(body.id) : undefined, name: String(body.name ?? ''), ssh: String(body.ssh ?? ''), home: body.home ? String(body.home) : undefined, claude: body.claude ? String(body.claude) : undefined });
          return json(res, 200, { ...p, status: await placeStatus(p, true) });
        } catch (e) {
          return json(res, e instanceof PlacesStoreError ? 500 : 400, { error: (e as Error).message });
        }
      }
      if (method === 'POST' && parts[2] === 'default') {
        const body = await readBody(req);
        const want = String(body.place ?? 'mac');
        if (want !== AUTO && !listPlaces().some((x) => x.id === want)) return json(res, 400, { error: `No place "${want}".` });
        // The Mac runs only tasks the person puts there one by one, never every new task.
        if (want === MAC_PLACE) return json(res, 400, { error: 'Your computer cannot be the default place: pick it per task ("Runs on", or ⌘K → Run this task on…).' });
        saveSettings({ place: want === 'mac' ? null : want });
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && parts[2] && parts[3] === 'remove') {
        if (parts[2] === 'mac') return json(res, 400, { error: isServer() ? 'This server stays.' : 'This computer stays.' });
        if (parts[2] === MAC_PLACE) return json(res, 400, { error: 'Unpair the computer in ⇧D instead.' });
        if (listTasks().some((t) => t.status !== 'archived' && t.place === parts[2])) return json(res, 400, { error: 'Tasks still run there. Move them first.' });
        try {
          removePlace(parts[2]);
        } catch (e) {
          if (e instanceof PlacesStoreError) return json(res, 500, { error: e.message });
          throw e;
        }
        if (getSettings().place === parts[2]) saveSettings({ place: null });
        return json(res, 200, { ok: true });
      }
    }
    return false;
  });
}
