// What the phones download: a byte budget for every request the apps really send (web/chatwire.cases.json, the same
// paths iOS ChatPageTests and Android ChatPageTest build), replayed over HTTP against the phone listener with a large
// Bot-like chat. Two bugs passed every check before this test: the phones loaded the whole chat (27.5 MB instead of a
// 0.23 MB page), and the chat page sent each message's text twice (the event's `text` and its `item.text`).
//
// When it fails: a page grew past its budget or a row got fat (the failure names the row's biggest fields; cut them in
// slimEvents or foldedPage, server/mobile.ts and server/foldedchat.ts, the item-only shape in server/phoneitems.ts, or in
// phoneTask, server/tasklist.ts), a page holds more rows than the apps ask for (the route ignored `limit`, or the
// folded page read on too far), or a value now goes out twice. Raise a budget only for a field the phones really
// need, in the PR that adds it, with the new measured value next to it. `WIRE_REPORT=1 node --test
// server/mobilewire.test.ts` prints every measured value.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';

type Row = Record<string, unknown> & { id: string; kind: string; item?: Record<string, unknown> };
type Req = { name: string; app?: string; folded?: boolean; limit?: number; before?: string; fold?: string; since?: string; path: string };
type Page = { events: Row[]; older: number; from: string; version?: string };
const CASES = JSON.parse(fs.readFileSync(new URL('../web/chatwire.cases.json', import.meta.url), 'utf8')) as { requests: Req[]; item1Builds: Req[]; olderBuilds: Req[] };

// Budgets: the values measured on the fixture below (in the comments) with about 25% headroom. `bytes`: the JSON as
// sent before gzip (the phones decode all of it); `gzip`: what they download. For comparison, the whole chat (Find in
// chat, and what the phones once loaded at every change) is 3.2 MB here, gzip 770 KB.
const BUDGET = {
  // "open chat" (?folded=1&limit=300&item=2) and "page before" (&before=): measured 765 KB, gzip 187 KB, 331 rows
  // (the wake-up prompts are most of it). Before #8400 the open chat was 1.41 MB; with no limit (#8353) 3.2 MB.
  page: { bytes: 950_000, gzip: 235_000 },
  // "chat loaded ahead" (?limit=60&item=2; also the priority card, the heads-up's quick answer): measured 129 KB,
  // gzip 32 KB.
  tail: { bytes: 162_000, gzip: 40_000 },
  // "fold" (?fold=<id>&item=2, the steps of one finished turn opened): measured 4.3 KB, gzip 2.0 KB.
  fold: { bytes: 5_400, gzip: 2_600 },
  // The same three in the older shape (builds from before item=1; a tool step's values go twice): measured 766 KB /
  // gzip 187 KB, 165 KB / 33 KB and 7.6 KB / 2.1 KB.
  olderPage: { bytes: 950_000, gzip: 235_000 },
  olderTail: { bytes: 205_000, gzip: 42_000 },
  olderFold: { bytes: 9_500, gzip: 2_700 },
  // "task list" with 81 chats, for=phone (the phones' trims, both apps): measured 54 KB, gzip 12 KB. Without for=phone
  // (Android before #8434) every field came along: 130 KB, gzip 37 KB.
  list: { bytes: 67_000, gzip: 16_000 },
  // Any one row of a chat page: measured 6.4 KB, a wake-up of a scheduled run (its prompt is 6 KB; with the text
  // twice it was 12.4 KB). A tool step with its cut output is 2 KB (older shape 3.7 KB).
  row: 8_000,
  // Any one chat of the list: measured 6.7 KB, a chat of the last 15 minutes with its whole 6 KB first message (older
  // ones are cut to 600 characters for the iPhone).
  listRow: 8_300,
  // "poll since" (the open chat's poll with the version of the chat the app has, #8419): only what changed, here one
  // step of the Bot (its text, a tool step and a status line): measured 2.7 KB, gzip 1.3 KB. The page it replaced at
  // every change was the open chat's 765 KB.
  poll: { bytes: 3_400, gzip: 1_700 },
};
/** The budget of each request of web/chatwire.cases.json, by its name ("find in chat" has none: it loads the whole
 *  chat once, on purpose). */
const PAGE_BUDGET: Record<string, { bytes: number; gzip: number }> = { 'open chat': BUDGET.page, 'page before': BUDGET.page, 'chat loaded ahead': BUDGET.tail, fold: BUDGET.fold, 'poll since': BUDGET.poll };
/** The same requests of builds from before `item=2` (`item1Builds`: a few small values twice, held to the budgets of
 *  today) and from before `item=1` (`olderBuilds`: the older shape, every value of a tool step twice). */
const OLDER_BUDGET: Record<string, { bytes: number; gzip: number }> = { 'open chat': BUDGET.olderPage, 'page before': BUDGET.olderPage, 'chat loaded ahead': BUDGET.olderTail, fold: BUDGET.olderFold };

// Values the older shape still sends twice, in an event's own field and inside its `item`: `kind.field`, or
// `kind.field→itemField` when the item names it otherwise. Only for builds from before `item=1` (`olderBuilds` in
// web/chatwire.cases.json), which read the event's fields and only decode the item; the apps of today ask `item=2`
// and their requests (`requests`) get none at all: server/phoneitems.ts sends every field once (a new duplicate is
// dropped there, in `SAME`, and both apps' ItemFields fill it from the item). A same-named `text` or `summary` never
// goes out twice, not even for older builds (a Bot's wake-up prompt is 6 KB in every row of its chat, #8400): the
// test refuses them in this list.
// The builds that send `item=1` (`item1Builds`, from iPhone 2579 / Android 574 until `item=2`) get exactly these
// twice: they read them from the event, not the item (server/phoneitems.ts SHAPE_1_KEEPS).
// COMPAT-UNTIL 2027-07-06: phone builds that send item=1 (iPhone 2579 and up, Android 574 and up, before item=2)
const ITEM1_APP_DUPLICATES: readonly string[] = ['assistant.phase', 'compact.after', 'compact.before', 'compact.trigger', 'status.icon', 'status.tone'];

const OLDER_APP_DUPLICATES: readonly string[] = [
  'ask.question→title',
  'assistant.phase',
  'compact.after', 'compact.before', 'compact.icon', 'compact.labelKey', 'compact.sizeKey', 'compact.sizeVars', 'compact.trigger',
  'status.icon', 'status.tone',
  'tool.act', 'tool.added', 'tool.cmd→command', 'tool.icon', 'tool.label', 'tool.labelKey', 'tool.labelVars→vars', 'tool.removed', 'tool.result→output',
];

/** An event field and the field of its item that carries the same value under another name (any kind, or per kind). */
const RENAMED: Record<string, string> = { result: 'output', cmd: 'command', labelVars: 'vars', labelSub: 'subs', labelSubs: 'subs', kv: 'args', approvedBy: 'person', closed: 'closedReason' };
const RENAMED_IN: Record<string, Record<string, string>> = { ask: { question: 'title' }, done: { summary: 'title' }, stack: { title: 'title' }, orchestrator: { reason: 'detail' } };
/** Fields that name the row in both places on purpose. */
const IDENTITY = new Set(['id', 'at', 'type', 'kind']);

/** The same value: equal, or the same text cut at a slightly different place (a step's `result` ends in '…' where
 *  its item's `output` has one more character and `outputCut`). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') {
    const [x, y] = [a.replace(/…$/, ''), b.replace(/…$/, '')].sort((p, q) => p.length - q.length);
    return y.startsWith(x) && y.length - x.length <= 2 && (x.length > 0 || y.length === 0);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The values of `ev` that its item repeats, as `kind.field` or `kind.field→itemField`. */
function sentTwice(ev: Row): string[] {
  const it = ev.item;
  if (!it || typeof it !== 'object') return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(ev)) {
    if (k === 'item' || IDENTITY.has(k) || v === undefined || v === null || v === '') continue;
    if (k in it && same(it[k], v)) out.push(`${ev.kind}.${k}`);
    const other = RENAMED_IN[ev.kind]?.[k] ?? RENAMED[k];
    if (other && other !== k && other in it && same(it[other], v)) out.push(`${ev.kind}.${k}→${other}`);
  }
  return out;
}

/** The fields of a row by size, biggest first: what to cut when it is over its budget. */
function sizes(e: Row): string {
  const parts = Object.entries(e).flatMap(([k, v]) => (k === 'item' && v && typeof v === 'object' ? Object.entries(v).map(([ik, iv]) => [`item.${ik}`, iv] as const) : [[k, v] as const]));
  return parts.map(([k, v]) => [k, Buffer.byteLength(JSON.stringify(v) ?? '')] as const).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k} ${n}`).join(', ');
}

// Text that gzips about like real text (a repeated sentence gzips a hundred times smaller), the same on every run.
let seed = 1;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const SYLLABLES = 'ba ce di fo gu ha je ki lo mu na pe ri so tu va we xi yo za br cl dr fl gr pl st tr th sh ch'.split(' ');
const VOCAB = Array.from({ length: 2000 }, () => Array.from({ length: 1 + Math.floor(rand() * 4) }, () => SYLLABLES[Math.floor(rand() * SYLLABLES.length)]).join(''));
const words = (bytes: number) => {
  let s = '';
  while (s.length < bytes) s += `${VOCAB[Math.floor(rand() ** 2 * VOCAB.length)]}${rand() < 0.08 ? '. ' : ' '}`;
  return s.slice(0, bytes);
};

// A Bot's chat: scheduled runs with a ~6 KB wake-up prompt each, the agent's text, tool steps with long output (Bash,
// Read, Edit), status lines, cards and compactions.
const RUNS = 420;
const wake = (n: number) => `[Dreamshift: a scheduled run of the Bot Release Manager (run ${n}). This is a fresh, short session: you get only this run's prompt.]\n\n${words(6000)}`;

function fill(store: typeof import('./store.ts'), taskId: string) {
  for (let n = 0; n < RUNS; n++) {
    store.addEvent(taskId, { kind: 'user', text: wake(n), by: 'system', mode: 'wait' } as never);
    store.addEvent(taskId, { kind: 'assistant', text: words(160), phase: 'commentary' } as never);
    store.addEvent(taskId, { kind: 'tool', name: 'Read', summary: 'state.md', input: JSON.stringify({ file_path: `/srv/bot/state-${n % 7}.md` }), result: words(7000) } as never);
    store.addEvent(taskId, { kind: 'tool', name: 'Bash', summary: 'gh pr list', input: JSON.stringify({ command: `gh pr list --state open --json number,title,statusCheckRollup --limit ${100 + n}`, description: 'List the open pull requests' }), result: words(25000) } as never);
    if (n % 3 === 0) store.addEvent(taskId, { kind: 'tool', name: 'Edit', summary: 'state.md', input: JSON.stringify({ file_path: `/srv/bot/state-${n % 7}.md`, old_string: words(900), new_string: words(1100) }), result: 'The file has been updated.', added: 12, removed: 9 } as never);
    if (n % 4 === 0) store.addEvent(taskId, { kind: 'status', text: 'Dreamshift woke the Bot for its scheduled run.' } as never);
    if (n % 9 === 0) store.addEvent(taskId, { kind: 'ask', question: `Merge pull request #${1000 + n}?`, context: words(700), options: [{ label: 'Merge' }, { label: 'Wait' }], links: [], commands: [], answered: n < RUNS - 9 } as never);
    if (n % 25 === 24) store.addEvent(taskId, { kind: 'compact', summary: words(2000), before: 160_000, after: 20_000, trigger: 'auto' } as never);
    store.addEvent(taskId, { kind: 'assistant', text: words(400), phase: 'final_answer' } as never);
    if (n % 6 === 5) store.addEvent(taskId, { kind: 'done', summary: words(800), links: [] } as never);
  }
}

test('every request the phone apps send stays in its byte budget, holds a page and sends no value twice', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mobile-wire-'));
  process.env.TASKDESK_DATA = data;
  const store = await import('./store.ts');
  const { mobileHandler, mobileToken } = await import('./mobile.ts');
  t.after(() => { store.flushTasks(); fs.rmSync(data, { recursive: true, force: true }); });

  const task = store.createTask({ prompt: wake(0), cwd: data, model: 'opus' });
  fill(store, task.id);
  const total = store.getEvents(task.id).length;
  for (let i = 0; i < 80; i++) {
    const c = store.createTask({ prompt: words(i % 5 === 0 ? 5000 : 200), cwd: data, model: 'opus' });
    store.updateTask(c.id, { createdAt: Date.now() - 3600_000 });
  }

  const server = http.createServer(mobileHandler(async () => {}, () => {}));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); });
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const get = async (p: string) => {
    const r = await fetch(origin + p, { headers: { authorization: `Bearer ${mobileToken()}`, 'accept-encoding': 'identity' } });
    assert.equal(r.status, 200, p);
    const text = await r.text();
    return { bytes: Buffer.byteLength(text), gzip: zlib.gzipSync(text).length, body: JSON.parse(text) as unknown };
  };
  /** A case's path for this fixture: the task, and the event or fold it names, are real ones. */
  const pathOf = (c: Req, ids: { before?: string; fold?: string; since?: string } = {}) => {
    const u = new URL(c.path.replace('/t1/', `/${task.id}/`), origin);
    if (c.before) u.searchParams.set('before', ids.before ?? '');
    if (c.fold) u.searchParams.set('fold', ids.fold ?? '');
    if (c.since) u.searchParams.set('since', ids.since ?? '');
    return u.pathname + u.search;
  };

  // Measure every request first (WIRE_REPORT prints it all), then hold each to its budget.
  type Got = { name: string; bytes: number; gzip: number; budget?: { bytes: number; gzip: number }; rows: Row[]; listRows?: object[]; page?: Page; limit?: number; twice: string[] };
  /** Replays one list of cases: the apps of today (`requests`), builds from before `item=2` (`item1Builds`, `label`
   *  "item=1 builds") or from before `item=1` (`olderBuilds`, `older`). */
  const replay = async (cases: Req[], older: boolean, label = older ? 'older builds' : '') => {
    const got: Got[] = [];
    const budgets = older ? OLDER_BUDGET : PAGE_BUDGET;
    let open: Page | undefined;
    const add = (g: Omit<Got, 'twice'>) => got.push({ ...g, name: label ? `${g.name} (${label})` : g.name, twice: [...new Set(g.rows.flatMap(sentTwice))].sort() });
    for (const c of cases) {
      const name = c.app ? `${c.name} (${c.app})` : c.name;
      if (c.path.startsWith('/api/tasks?')) {
        const r = await get(c.path);
        add({ name, ...r, budget: BUDGET.list, rows: [], listRows: r.body as object[] });
      } else if (c.fold) {
        const stub = open?.events.find((e) => e.kind === 'fold');
        assert.ok(stub, 'web/chatwire.cases.json: "open chat" comes first, and it folds finished turns');
        const r = await get(pathOf(c, { fold: String(stub.foldId) }));
        add({ name, ...r, budget: budgets.fold, rows: r.body as Row[] });
      } else if (c.since) {
        // The open chat's poll after the Bot wrote one step: only that step comes, not the page again.
        assert.ok(open?.version, 'web/chatwire.cases.json: "open chat" comes first, and its page carries the version');
        store.addEvent(task.id, { kind: 'assistant', text: words(160), phase: 'commentary' } as never);
        store.addEvent(task.id, { kind: 'tool', name: 'Bash', summary: 'gh pr list', input: JSON.stringify({ command: 'gh pr list --state open --json number,title', description: 'List the open pull requests' }), result: words(25000) } as never);
        store.addEvent(task.id, { kind: 'status', text: 'Dreamshift woke the Bot for its scheduled run.' } as never);
        const r = await get(pathOf(c, { since: open.version }));
        const delta = r.body as { events?: Row[]; removed?: string[]; older?: number };
        assert.ok(Array.isArray(delta.events) && Array.isArray(delta.removed) && delta.older === undefined, `${name}: what changed ({events, removed, version}), not the page again`);
        assert.equal(delta.events.length, 3, `${name}: the three new events`);
        add({ name, ...r, budget: budgets[c.name], rows: delta.events });
      } else {
        assert.ok(!c.before || open, 'web/chatwire.cases.json: "open chat" comes before the page before it');
        const r = await get(pathOf(c, { before: open?.from }));
        if (c.name === 'find in chat') {
          // Find in chat loads the whole chat once, on purpose: no budget, but no value goes out twice there either.
          add({ name, ...r, rows: Array.isArray(r.body) ? r.body as Row[] : (r.body as Page).events });
        } else {
          // An answer without `limit` (or from a server that ignores it) is the whole chat as a plain list.
          const page = Array.isArray(r.body) ? { events: r.body as Row[], older: 0, from: '' } : r.body as Page;
          assert.ok(budgets[c.name], `web/chatwire.cases.json: no budget for "${c.name}"`);
          add({ name, ...r, budget: budgets[c.name], rows: page.events, page, limit: c.limit });
          if (c.name === 'open chat') open = page;
        }
      }
    }
    assert.ok(open, 'web/chatwire.cases.json has the open chat');
    return { got, open };
  };
  const now = await replay(CASES.requests, false);
  const old = await replay(CASES.olderBuilds, true);
  // Last: its poll adds a step of the Bot again, which would move the older builds' pages.
  const item1 = await replay(CASES.item1Builds, false, 'item=1 builds');
  const got = [...now.got, ...item1.got, ...old.got];
  const rowBytes = (r: object) => Buffer.byteLength(JSON.stringify(r));
  if (process.env.WIRE_REPORT) {
    console.log(JSON.stringify({ events: total, requests: got.map((g) => ({ name: g.name, bytes: g.bytes, gzip: g.gzip, rows: (g.listRows ?? g.rows).length, biggestRow: Math.max(0, ...(g.listRows ?? g.rows).map(rowBytes)), sentTwice: g.twice })) }, null, 2));
  }

  for (const g of got) {
    if (g.budget) {
      assert.ok(g.bytes <= g.budget.bytes, `${g.name}: ${g.bytes} bytes (budget ${g.budget.bytes})`);
      assert.ok(g.gzip <= g.budget.gzip, `${g.name}: ${g.gzip} bytes gzipped (budget ${g.budget.gzip})`);
    }
    if (g.page) {
      // A page holds what the app asked for, never the whole chat: about `limit` rows (a folded page starts where a
      // turn starts and reads on until it has enough; the open cards come along).
      assert.ok(g.limit && g.page.older > 0 && g.rows.length < total, `${g.name}: a page (asked with limit, answered {events, older, from}), not the whole chat`);
      assert.ok(g.rows.length <= g.limit * 1.25, `${g.name}: ${g.rows.length} rows for limit=${g.limit}`);
    }
    for (const e of g.rows) assert.ok(rowBytes(e) <= BUDGET.row, `${g.name}: a ${e.kind} row is ${rowBytes(e)} bytes (budget ${BUDGET.row}): ${sizes(e)}`);
    for (const r of g.listRows ?? []) assert.ok(rowBytes(r) <= BUDGET.listRow, `${g.name}: a chat of the list is ${rowBytes(r)} bytes (budget ${BUDGET.listRow})`);
  }
  for (const { got: list, open } of [now, item1, old]) {
    const before = list.find((g) => g.name.startsWith('page before'));
    assert.ok(before?.page && before.page.older < open.older && !before.rows.some((e) => e.id === open.from), `${before?.name}: the rows before the open page`);
    assert.ok((list.find((g) => g.name.startsWith('fold'))?.rows.length ?? 0) > 1, 'an opened fold has its steps');
  }
  for (const g of got.filter((x) => x.listRows)) assert.ok(g.listRows!.length > 80, `${g.name}: every chat`);

  // Sent twice: nothing to the apps of today, exactly ITEM1_APP_DUPLICATES to the item=1 builds and
  // OLDER_APP_DUPLICATES to older builds; never a same-named text or summary.
  assert.deepEqual([...new Set(now.got.flatMap((g) => g.twice))].sort(), [], `values sent twice to the apps of today (item=2): drop the event's copy in server/phoneitems.ts SAME and fill it from the item in both apps' ItemFields (${now.got.filter((g) => g.twice.length).map((g) => g.name).join(', ')})`);
  assert.deepEqual([...new Set(item1.got.flatMap((g) => g.twice))].sort(), [...ITEM1_APP_DUPLICATES].sort(), 'values sent twice to the builds that send item=1: exactly the ones they read from the event (server/phoneitems.ts SHAPE_1_KEEPS)');
  assert.deepEqual([...ITEM1_APP_DUPLICATES, ...OLDER_APP_DUPLICATES].filter((d) => /\.(text|summary)$/.test(d)), [], 'text and summary never go out twice');
  assert.deepEqual([...new Set(old.got.flatMap((g) => g.twice))].sort(), [...OLDER_APP_DUPLICATES].sort(), 'values sent twice to older builds (an event field and its item): drop the copy, or list it in OLDER_APP_DUPLICATES with the reason');
});
