// A model Claude Code cannot run (#1600): when Claude Code itself refuses a model (an Ollama tag on the Claude login,
// or the provider does not have it) the task says which model,
// why and where to pick another, not Claude Code's raw "[claude-code:unrecognized_model]" error. No bug report either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-unknownmodel-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CRASH_RETRIES = '0';
delete process.env.TASKDESK_OWN_LOOP;
// The Claude Code binary: notes that it started, then refuses the model the way Claude Code did in the bug report.
const started = path.join(dir, 'started');
const fake = path.join(dir, 'claude');
fs.writeFileSync(fake, `#!/bin/sh\necho started >> '${started}'\necho '[claude-code:unrecognized_model] {"model":"gemma4:e4b","query_source":"sdk"}' >&2\nexit 1\n`, { mode: 0o755 });
process.env.TASKDESK_CLAUDE = fake;
// Ollama, set up but without the model (nothing listens: the fake Claude Code never calls it).
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'ollama', kind: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:9', models: ['gemma4:e4b'] }]));

const store = await import('./store.ts');
const { send } = await import('./runner.ts');
const { notABug } = await import('./bugreport.ts');

const errors = (id: string) => store.getEvents(id).flatMap((e) => (e.kind === 'error' ? [e.text] : []));

test('an Ollama model on the Claude login: Claude Code refuses it, plain words after (#1600)', async () => {
  fs.rmSync(started, { force: true });
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'gemma4:e4b' });
  void send(t.id, 'Fix the build', 'continue', 'person');
  await until('the error row', () => errors(t.id).length > 0);
  const [text] = errors(t.id);
  assert.equal(text, 'Claude Code cannot run the model gemma4:e4b on Claude: it runs Claude models only. Pick a Claude model, or the same model on Ollama: ⌘⇧M (⌘K → Model…).');
  assert.doesNotMatch(text, /unrecognized_model|stderr/);
  assert.ok(notABug(text), 'no bug report offered for it');
  await until('turn ended', () => !store.getTask(t.id)?.busy);
  assert.equal(store.getTask(t.id)?.pending, 'error');
  assert.ok(fs.existsSync(started), 'Claude Code started and refused it itself');
});

test('Claude Code refuses the model (Ollama does not have it): which model and how to go on, not its raw error (#1600)', async () => {
  fs.rmSync(started, { force: true });
  const t = store.createTask({ prompt: 'x', cwd: dir, provider: 'ollama', model: 'gemma4:e4b' });
  void send(t.id, 'Fix the build', 'continue', 'person');
  await until('the error row', () => errors(t.id).length > 0);
  const [text] = errors(t.id);
  assert.ok(fs.existsSync(started), 'Claude Code started and refused it itself');
  assert.equal(text, 'Claude Code cannot run the model gemma4:e4b: Ollama does not have it. Download it (ollama pull gemma4:e4b) or pick another model: ⌘⇧M (⌘K → Model…).');
  assert.ok(notABug(text));
  await until('turn ended', () => !store.getTask(t.id)?.busy);
  assert.equal(store.getTask(t.id)?.pending, 'error');
});
