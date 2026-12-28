// A message steered into an Antigravity turn while agy waits for Dreamshift's answer to its own request (a permission,
// or a question) stays queued and goes in once the answer is out: agy never gets a prompt it would refuse (agy 1.5.21
// refuses one with -32603 "the running prompt is waiting for a permission or question answer"). The session state
// (sessionstate.ts) of the real ACP client holds it; the answer here comes late on purpose, as when a PreToolUse hook
// or the person takes a while. agysteerbusy.test.ts keeps the fallback for a refusal that comes anyway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agy-steer-hold-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_MEMORY = 'off';
process.env.TASKDESK_RELAY = 'off';
process.env.TASKDESK_STEER_DELAY_MS = '0';

// Fake agy 1.5.21: the turn's prompt asks the client something (FAKE_ASK: a permission request or an elicitation) and
// runs until a steered prompt came. A prompt while its request is unanswered is refused the way agy refuses it.
const fakeAgy = path.join(dir, 'fake-agy.mjs');
fs.writeFileSync(
  fakeAgy,
  `import fs from 'node:fs';
import readline from 'node:readline';
const L = process.env.FAKE_LOG;
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const note = (s) => fs.appendFileSync(L, s + '\\n');
let main = null, open = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'session/prompt') {
    const text = (m.params.prompt || []).map((p) => p.text || '').join('');
    if (main === null) {
      main = m.id;
      open = true;
      if (process.env.FAKE_ASK === 'question') out({ jsonrpc: '2.0', id: 900, method: 'elicitation/create', params: { sessionId: 's1', message: 'Which branch?', requestedSchema: { type: 'object', properties: { branch: { type: 'string' } } } } });
      else out({ jsonrpc: '2.0', id: 900, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 'c1', name: 'run_command', kind: 'execute', rawInput: { CommandLine: 'echo hi' } }, options: [{ optionId: 'once', kind: 'allow_once', name: 'Allow' }] } });
      note('asked');
      return;
    }
    if (open) {
      note('refused ' + text);
      out({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: "Can't add this prompt to session s1: the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again" } });
      return;
    }
    note('steered ' + text);
    out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
    out({ jsonrpc: '2.0', id: main, result: { stopReason: 'end_turn' } });
  } else if (m.id === 900) {
    open = false;
    note('answered');
  }
});
`,
);

const store = await import('./store.ts');
const { Inbox, createSteerController } = await import('./runner.ts');
const { Acp, isAcpSteerBusy } = await import('./antigravity.ts');
import { until } from './testuntil.ts';

process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

for (const ask of ['permission', 'question'] as const) {
  test(`a steer during agy's open ${ask} request waits for the answer and goes in without a refusal`, { timeout: 30_000 }, async (t2) => {
    const log = path.join(dir, `agy-${ask}.log`);
    const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
    const t = store.createTask({ prompt: `hold ${ask}`, cwd: dir, model: '', provider: 'antigravity' });
    const child = spawn(process.execPath, [fakeAgy], { env: { ...process.env, FAKE_LOG: log, FAKE_ASK: ask }, stdio: ['pipe', 'pipe', 'pipe'] });
    t2.after(() => child.kill());
    let answer = (_v: unknown) => {};
    const acp = new Acp(child, () => {}, () => new Promise((r) => (answer = r)));
    const run = { abort: new AbortController(), inbox: new Inbox(t.id) } as unknown as Parameters<typeof createSteerController>[1];
    const refusedByAgy: string[] = [];
    // The runner's dispatch for agy (acpTurn), without its bookkeeping for a restart.
    const steerer = createSteerController(t.id, run, {
      session: acp.session,
      dispatch: async (p, uuid) => {
        acp.request('session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: p.text }] }).then(
          () => steerer.ackOne(uuid),
          (err) => {
            refusedByAgy.push((err as Error).message);
            if (isAcpSteerBusy(err)) steerer.retry(uuid, p);
          },
        );
        return 'ok';
      },
    });
    const turn = acp.request('session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'run the command' }] });
    steerer.ready();
    await until(`agy asked a ${ask}`, () => lines().includes('asked') && acp.session.state === (ask === 'permission' ? 'awaitingPermission' : 'awaitingQuestion'));

    const ev = store.addEvent(t.id, { kind: 'user', text: 'also check the docs', by: 'person', mode: 'continue' });
    run.inbox.push('also check the docs', [ev.id]);
    // allow: negative check that nothing reaches agy while its request waits for our answer
    await new Promise((r) => setTimeout(r, 300));
    assert.doesNotMatch(lines(), /refused|steered/);
    assert.ok(run.inbox.hasPending(), 'still queued here');
    assert.equal((store.getEvents(t.id).find((e) => e.id === ev.id) as { queued?: boolean }).queued, true);

    answer(ask === 'permission' ? { outcome: { outcome: 'selected', optionId: 'once' } } : { action: 'accept', content: { branch: 'main' } });
    await until('agy got the steered message', () => lines().includes('steered also check the docs'));
    await turn;
    await steerer.stop();
    assert.doesNotMatch(lines(), /refused/);
    assert.deepEqual(refusedByAgy, []);
    assert.match(lines(), /asked\nanswered\nsteered also check the docs/);
    // agy took it: read, no longer queued, nothing left for a next turn.
    assert.equal(run.inbox.unread.size, 0);
    assert.notEqual((store.getEvents(t.id).find((e) => e.id === ev.id) as { queued?: boolean }).queued, true);
    assert.equal(run.inbox.late.length, 0);
  });
}
