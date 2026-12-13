import { addProjectFile, projectFileList, PROJECT_FILE_BYTES, removeProjectFile } from '../projectfiles.ts';
import { sidebarOf } from '../../web/sidesort.ts';
// The person's settings: name, the welcome tour, keep awake.
import { DONE_WINDOWS, doneWindowOf } from '../../web/issues.ts';
import { featuresOf } from '../../web/features.ts';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { NAME_RULE, favoritesOf, getSettings, languageOf, memoryModeOf, saveSettings, setOwnName, useMacOf, MAC_TASKS } from '../settings.ts';
import { broadcast } from '../store.ts';
import { fallbackOf } from '../fallback.ts';
import { awakeSettingChanged } from '../awake.ts';
import { isAdmin } from '../authz.ts';
import { ROUTE_MODES, type RouteMode } from '../modelroute.ts';
import { actingPerson } from '../authz.ts';
import { isMultiplayer } from '../people.ts';
import { applyMode } from '../memory.ts';
import { replanJobs, zoneOrNull } from '../cronzone.ts';
import { STAR_REPO, isStarred, starRepo } from '../githubstar.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    // The person's projects and which chat is in which (web/projects.ts): what the phone apps group their list by.
    if (parts[1] === 'projects' && parts.length === 2 && method === 'GET') return json(res, 200, getSettings(ctx.person).sidebar);
    if (parts[1] === 'projects' && parts[3] === 'files' && parts.length === 4) {
      const id = parts[2];
      const exists = () => getSettings(ctx.person).sidebar.projects.some((p) => p.id === id);
      if (!exists()) return json(res, 404, { error: 'This project no longer exists.' });
      if (method === 'GET') return json(res, 200, projectFileList(ctx.person, id));
      if (method === 'POST') {
        const body = await readBody(req);
        if (!exists()) return json(res, 404, { error: 'This project no longer exists.' });
        if (typeof body.remove === 'string') {
          removeProjectFile(ctx.person, id, body.remove);
        } else {
          // Only a label (the files live by hash in project-files/, never under this name): its last part, no folders.
          const name = typeof body.name === 'string' ? (body.name.split(/[\\/]/).pop() ?? '').trim().slice(0, 120) : '';
          if (!name || /[\x00-\x1f\x7f]/.test(name) || typeof body.text !== 'string' || !body.text.trim()
            || body.text.includes('\0') || Buffer.byteLength(body.text) > PROJECT_FILE_BYTES) {
            return json(res, 400, { error: 'Choose a non-empty text file under 24 KB.' });
          }
          if (!addProjectFile(ctx.person, id, name, body.text)) return json(res, 400, { error: 'A project can hold up to 10 text files.' });
        }
        broadcast(ctx.person ? { type: 'settings', person: ctx.person } : { type: 'settings' });
        return json(res, 200, projectFileList(ctx.person, id));
      }
    }
    // The phone's switch for "Working as its own chip" (mobile.ts allows it): each person's own.
    if (parts[1] === 'settings' && parts[2] === 'working-chip' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (typeof body.on !== 'boolean') return json(res, 400, { error: 'on must be true or false' });
      return json(res, 200, { on: saveSettings({ workingChip: body.on }).workingChip });
    }
    // The phone's switch for voice input (mobile.ts allows it): each person's own.
    if (parts[1] === 'settings' && parts[2] === 'voice' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (typeof body.on !== 'boolean') return json(res, 400, { error: 'on must be true or false' });
      return json(res, 200, { on: saveSettings({ voice: body.on }).voice });
    }
    // The UI language from the phone apps (mobile.ts allows it): each person's own, the same one the web uses.
    if (parts[1] === 'settings' && parts[2] === 'language' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (body.language !== 'en' && body.language !== 'de') return json(res, 400, { error: 'language must be en or de' });
      return json(res, 200, { language: saveSettings({ language: languageOf(body.language) }).language });
    }
    // The person's favorite models (the model picker's stars): the whole list in their order. The person and their own
    // agents may set it.
    // GET: the list alone, for the phone apps' model picker (mobile.ts allows GET and POST, not the whole settings).
    if (parts[1] === 'settings' && parts[2] === 'favorites' && parts.length === 3 && method === 'GET') return json(res, 200, { favorites: getSettings().favorites });
    if (parts[1] === 'settings' && parts[2] === 'favorites' && parts.length === 3 && method === 'POST') {
      const body = await readBody(req);
      if (!Array.isArray(body.favorites) || body.favorites.length > 50) return json(res, 400, { error: 'favorites: a list of at most 50 {provider, model}' });
      return json(res, 200, { favorites: saveSettings({ favorites: favoritesOf(body.favorites) }).favorites });
    }
    // The GitHub star prompt (web/StarPrompt.tsx). Only the person's own click: an agent never stars or dismisses.
    if (parts[1] === 'github-star' && parts.length === 2) {
      if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only the person can do this.' });
      const me = actingPerson(ctx);
      if (isMultiplayer() && !me) return json(res, 403, { error: 'Only the person can do this.' });
      if (method === 'GET') {
        const done = getSettings().githubStar;
        if (done) return json(res, 200, { repo: STAR_REPO, done, starred: done === 'starred' });
        const starred = await isStarred(me);
        if (starred) saveSettings({ githubStar: 'starred' });
        return json(res, 200, { repo: STAR_REPO, done: starred ? 'starred' : null, starred });
      }
      if (method === 'POST') {
        const body = await readBody(req);
        if (body.action === 'dismiss') {
          if (!getSettings().githubStar) saveSettings({ githubStar: 'dismissed' });
          return json(res, 200, { ok: true });
        }
        if (body.action === 'star') {
          const ok = await starRepo(me);
          if (ok) saveSettings({ githubStar: 'starred' });
          return json(res, 200, { ok, repo: STAR_REPO });
        }
        return json(res, 400, { error: 'action must be star or dismiss' });
      }
    }
    if (parts[1] === 'settings') {
      const timeZoneReport = parts.length === 3 && parts[2] === 'time-zone';
      if (parts.length > 2 && !timeZoneReport) return false;
      if (timeZoneReport && method !== 'POST') return false;
      if (method === 'GET') return json(res, 200, getSettings());
      if (method === 'POST') {
        const body = await readBody(req);
        // The phone listener allows only the dedicated route. Older web clients report through /api/settings.
        if (timeZoneReport || (body.timeZone !== undefined && Object.keys(body).length === 1)) {
          if (ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only the person\'s app sets their time zone.' });
          const tz = zoneOrNull(body?.timeZone);
          if (!tz) return json(res, 400, { error: 'timeZone must be a time zone name like America/Los_Angeles' });
          if (Object.keys(body).length !== 1) return json(res, 400, { error: 'Send only timeZone' });
          let saved = getSettings();
          if (saved.timeZone !== tz) {
            saved = saveSettings({ timeZone: tz });
            replanJobs(ctx.person);
          }
          return json(res, 200, timeZoneReport ? { timeZone: tz } : saved);
        }
        // Multiplayer: name and keep awake stay the admin's. The end of the welcome tour is each person's own (their
        // settings file, the request runs in their scope), so it does not come back on every load.
        // The tour's end sends the name together with `onboarded`: the name is then ignored, so the end still counts.
        // "Only my tasks" is each person's own too.
        if (typeof body.onlyMine === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ onlyMine: body.onlyMine }));
        // "Follow-ups in the same task" is each person's own too.
        if (typeof body.sameTask === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ sameTask: body.sameTask }));
        // "Runs decide what needs you" (quietFyi) is each person's own too.
        if (typeof body.quietFyi === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ quietFyi: body.quietFyi }));
        // Smart order of Needs you (rank.ts) is each person's own too.
        if (typeof body.smartOrder === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ smartOrder: body.smartOrder }));
        // "Bring the Mac app to the front" is each person's own too.
        if (typeof body.bringToFront === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ bringToFront: body.bringToFront }));
        // How Automatic picks (Economy / Balanced / Quality) is each person's own too.
        if (typeof body.routeMode === 'string' && Object.keys(body).length === 1) {
          if (!ROUTE_MODES.includes(body.routeMode as RouteMode)) return json(res, 400, { error: 'routeMode must be economy, balanced or quality' });
          return json(res, 200, saveSettings({ routeMode: body.routeMode as RouteMode }));
        }
        // The order of the person's subscriptions (Automatic, and which one takes over at a limit): each person's own.
        if (body.fallback && typeof body.fallback === 'object' && Object.keys(body).length === 1) {
          const by = (body.fallback as { by?: unknown }).by;
          if (by !== undefined && by !== 'order' && by !== 'room') return json(res, 400, { error: 'fallback.by must be order or room' });
          return json(res, 200, saveSettings({ fallback: fallbackOf({ ...getSettings().fallback, ...(body.fallback as object) }) }));
        }
        // When new turns go to the person's paired computer (placement.ts) is each person's own too.
        if (typeof body.useMac === 'string' && Object.keys(body).length === 1) {
          if (!['off', 'busy', 'prefer'].includes(body.useMac)) return json(res, 400, { error: 'useMac must be off, busy or prefer' });
          return json(res, 200, saveSettings({ useMac: useMacOf(body.useMac) }));
        }
        // How many tasks may work on the person's computer at once (placement.ts) is each person's own too.
        if (body.macTasks !== undefined && Object.keys(body).length === 1) {
          const n = body.macTasks;
          if (n !== null && (typeof n !== 'number' || !Number.isInteger(n) || n < MAC_TASKS.min || n > MAC_TASKS.max)) {
            return json(res, 400, { error: `macTasks must be a whole number from ${MAC_TASKS.min} to ${MAC_TASKS.max}, or null for no limit` });
          }
          return json(res, 200, saveSettings({ macTasks: n }));
        }
        // Retry failed server-browser steps (captchas, bot checks, or other blocks) on the person's paired computer first (prompts.ts): each person's own.
        if (typeof body.captchaOnComputer === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ captchaOnComputer: body.captchaOnComputer }));
        // Which memory the agents use (memory.ts) is each person's own too; their agents may change it.
        if (typeof body.memory === 'string' && Object.keys(body).length === 1) {
          if (!['taskdesk', 'native', 'off'].includes(body.memory)) return json(res, 400, { error: 'memory must be taskdesk, native or off' });
          const saved = saveSettings({ memory: memoryModeOf(body.memory) });
          // Claude Code outside Taskdesk follows at once (adopt or its own folder back).
          void applyMode(isMultiplayer() ? (actingPerson(ctx)?.id ?? null) : null);
          return json(res, 200, saved);
        }
        // "Show Bots" is each person's own too (off hides Bots for them; their Bots keep waking up).
        if (typeof body.bots === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ bots: body.bots }));
        // How long done to-dos stay on the To-dos board (Display › Done) is each person's own too; their agents may change it.
        if (typeof body.doneWindow === 'string' && Object.keys(body).length === 1) {
          if (!DONE_WINDOWS.some((w) => w.id === body.doneWindow)) return json(res, 400, { error: 'doneWindow must be 1d, 7d, 14d or all' });
          return json(res, 200, saveSettings({ doneWindow: doneWindowOf(body.doneWindow) }));
        }
        // Closing the apps box is each person's own too.
        if (typeof body.appsBoxClosed === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ appsBoxClosed: body.appsBoxClosed }));
        // Voice input (mic, ⌃⌥R, hold fn, the iPhone's mic) is each person's own too.
        if (typeof body.voice === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ voice: body.voice }));
        // Task names in the app's language (firsttitle.ts): each person's own.
        if (typeof body.namesInAppLanguage === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ namesInAppLanguage: body.namesInAppLanguage }));
        // UI language (web/i18n.ts) is each person's own too.
        if (typeof body.language === 'string' && Object.keys(body).length === 1) {
          if (body.language !== 'en' && body.language !== 'de') return json(res, 400, { error: 'language must be en or de' });
          return json(res, 200, saveSettings({ language: languageOf(body.language) }));
        }
        // Compact at 400k or 1M (fullContext): each person's own default for their tasks.
        if (typeof body.fullContext === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ fullContext: body.fullContext }));
        // How the sidebar lists tasks (one list, groups, own folders): each person's own.
        // Projects and which chat is in which (web/sidesort.ts). Agents may change it like every button of the app: the
        // sibling tools only ever reach chats of the same owner (server/projectcontext.ts), so it widens nothing.
        if (body.sidebar && typeof body.sidebar === 'object' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ sidebar: sidebarOf(body.sidebar) }));
        // Which side products show (web/features.ts): each person's own.
        if (body.features && typeof body.features === 'object' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ features: featuresOf({ ...getSettings().features, ...(body.features as object) }) }));
        if (typeof body.workingChip === 'boolean' && Object.keys(body).length === 1) return json(res, 200, saveSettings({ workingChip: body.workingChip }));
        // Multiplayer: the name is each person's own (people.json, `setOwnName`), also with the tour's `onboarded`.
        // On a shared server a name is how people see each other: never an agent's (also not the person's own agent).
        if (isMultiplayer() && typeof body.name === 'string' && (ctx.actor.kind === 'agent' || ctx.via)) return json(res, 403, { error: 'Only the person changes their name.' });
        if (isMultiplayer() && typeof body.name === 'string') {
          if (!actingPerson(ctx)) return json(res, 403, { error: 'You are not a person of this server.' });
          if (body.name.trim() && !setOwnName(body.name)) return json(res, 400, { error: NAME_RULE });
          delete body.name;
          broadcast({ type: 'me', ...(ctx.person ? { person: ctx.person } : {}) });
          if (!Object.keys(body).length) return json(res, 200, getSettings());
        }
        if (!isAdmin(ctx)) {
          if (typeof body.onboarded === 'boolean') return json(res, 200, saveSettings({ onboardedAt: body.onboarded ? Date.now() : null }));
          if (Object.keys(body).length) return json(res, 403, { error: 'Only an admin can change the settings.' });
          return json(res, 200, getSettings());
        }
        const patch: Partial<ReturnType<typeof getSettings>> = {};
        if (typeof body.name === 'string') patch.name = body.name;
        if (body.onboarded === true) patch.onboardedAt = Date.now();
        if (body.onboarded === false) patch.onboardedAt = null;
        if (typeof body.keepAwake === 'boolean') patch.keepAwake = body.keepAwake;
        if (typeof body.awakeServer === 'boolean') patch.awakeServer = body.awakeServer;
        if (typeof body.awakeComputerUse === 'boolean') patch.awakeComputerUse = body.awakeComputerUse;
        const saved = saveSettings(patch);
        if (patch.name !== undefined) broadcast({ type: 'me' });
        if (patch.keepAwake !== undefined || patch.awakeServer !== undefined || patch.awakeComputerUse !== undefined) awakeSettingChanged();
        return json(res, 200, saved);
      }
    }
    return false;
  });
}
