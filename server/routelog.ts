// The route log: every pick and move up of Automatic (modelroute.ts), one JSON line each in <data>/route/YYYY-MM-DD.jsonl.
// The nightly retro reads it (GET /api/retro/routes, kit/retro/NIGHTLY.md "Router calibration") to see where the start
// pick was wrong: Sonnet tasks that had to move up (under-picks), and Opus tasks that stayed short and simple.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.ts';
import { ASKED_UP, type RouteEffort, type RouteLogRow } from './modelroute.ts';

const dir = () => path.join(DATA_DIR, 'route');
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

export function logRoute(row: Omit<RouteLogRow, 'at'> & { at?: number }) {
  const r = { ...row, at: row.at ?? Date.now() };
  try {
    fs.mkdirSync(dir(), { recursive: true });
    fs.appendFileSync(path.join(dir(), `${dayOf(r.at)}.jsonl`), `${JSON.stringify(r)}\n`);
  } catch (e) {
    console.warn('[route] log failed:', (e as Error).message);
  }
}

/** The rows from `since` to `until`, of one person's tasks (null: all, single-user mode). */
export function readRoutes(since: number, until: number, owner: string | null): RouteLogRow[] {
  const rows: RouteLogRow[] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir()).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f));
  } catch {
    return rows;
  }
  for (const f of files.sort()) {
    const day = f.slice(0, 10);
    if (day < dayOf(since) || day > dayOf(until)) continue;
    for (const line of fs.readFileSync(path.join(dir(), f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as RouteLogRow;
        if (r.at < since || r.at > until) continue;
        if (owner !== null && (r.owner ?? null) !== owner) continue;
        rows.push(r);
      } catch {
        // a cut line
      }
    }
  }
  return rows;
}

export type RouteOutcome = { task: string; title?: string; mode: string; start: 'opus' | 'sonnet'; startEffort?: RouteEffort; startReason: string; up?: string; upEffort?: RouteEffort; turns?: number; verdict: 'under-pick' | 'ok' | 'check' };

/** Per task: the start pick and what came after. A Sonnet start that moved up is an under-pick (except "you asked");
 *  an Opus start with at most `shortTurns` turns is one to check (maybe Sonnet was enough). `turnsOf`: the task's turns. */
export function routeOutcomes(rows: RouteLogRow[], turnsOf: (task: string) => number | undefined, shortTurns = 2): RouteOutcome[] {
  const byTask = new Map<string, RouteOutcome>();
  for (const r of rows) {
    if (r.event === 'pick') byTask.set(r.task, { task: r.task, title: r.title, mode: r.mode, start: r.model, ...(r.effort ? { startEffort: r.effort } : {}), startReason: r.reason, verdict: 'ok' });
    const o = byTask.get(r.task);
    if (o && r.event === 'up') {
      o.up = r.reason;
      if (r.effort) o.upEffort = r.effort;
      if (r.reason !== ASKED_UP) o.verdict = 'under-pick';
    }
  }
  for (const o of byTask.values()) {
    o.turns = turnsOf(o.task);
    if (o.start === 'opus' && o.verdict === 'ok' && o.turns !== undefined && o.turns <= shortTurns && o.mode !== 'quality') o.verdict = 'check';
  }
  return [...byTask.values()];
}
