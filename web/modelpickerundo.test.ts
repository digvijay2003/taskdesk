// The model button under the reply box (ModelTrigger in web/ModelPicker.tsx): a pick is one step in the undo history
// (undo.ts). Vite loads the component as the app's build does, the server renderer draws it, and the test calls the
// onPick it gives the picker.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { until } from '../server/testuntil.ts';

const sent: string[] = [];
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  if (init?.method === 'POST') sent.push(`${String(url)} ${String(init.body)}`);
  return new Response('{}', { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const vite = await createServer({ configFile: false, root: fileURLToPath(new URL('.', import.meta.url)), appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { ModelTrigger } = await vite.ssrLoadModule('/ModelPicker.tsx');
const { history, record, undoLast } = await vite.ssrLoadModule('/undo.ts');

type Props = { onPick?: (p: { provider: string; model: string }, options?: object) => void; children?: unknown };
/** The picker's onPick, as the button of this chat hands it to the open picker. */
function pickerOf(task: object): NonNullable<Props['onPick']> {
  let drawn: unknown;
  renderToStaticMarkup(createElement(() => ((drawn = ModelTrigger({ task })), null)));
  const find = (el: unknown): Props['onPick'] => {
    if (Array.isArray(el)) return el.map(find).find(Boolean);
    const props = (el as ReactElement<Props> | null)?.props;
    return props && (props.onPick ?? find(props.children));
  };
  return find(drawn)!;
}

/** Z; while a call has no answer yet, it leaves the step for the next Z. */
const pressZ = () => until('Z takes a step back', async () => (await undoLast()).ok, 5000);

test('a model picked under the reply box is one undo step: Z puts back the model, its account and the options', async () => {
  history.clear();
  record('Archived “Old chat”', () => sent.push('the archived chat came back'));
  const task = { id: 't1', title: 'Fix the login page', provider: 'codex-3', model: 'gpt-5.5', traits: { reasoningEffort: 'high' } };
  pickerOf(task)({ provider: 'claude', model: 'sonnet' }, {});
  assert.deepEqual(sent.splice(0), ['/api/tasks/t1/model {"provider":"claude","model":"sonnet"}', '/api/tasks/t1/traits {"traits":{}}']);
  await pressZ();
  assert.deepEqual(sent.splice(0), ['/api/tasks/t1/model {"provider":"codex-3","model":"gpt-5.5"}', '/api/tasks/t1/traits {"traits":{"reasoningEffort":"high"}}']);
  // A chat on Automatic goes back to Automatic.
  pickerOf({ ...task, route: { pick: 'done' } })({ provider: 'claude', model: 'sonnet' }, task.traits);
  await pressZ();
  assert.deepEqual(sent.splice(0), ['/api/tasks/t1/model {"provider":"claude","model":"sonnet"}', '/api/tasks/t1/model {"provider":"auto","model":"auto"}']);
  assert.equal(history.size(), 1);
});
