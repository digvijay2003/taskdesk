// Which ask_user cards the orchestrator may answer in the person's place, and that its answer never speaks for them (#1218).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orchestratorMayAnswer } from './tools.ts';
import { orchestratorSystem } from './prompts.ts';

const card = (o: Partial<Parameters<typeof orchestratorMayAnswer>[0]> = {}) => ({ commands: [], ...o });

test('computer commands, approvals, several questions, next-step boxes and Inbox cards wait for the person', () => {
  assert.equal(orchestratorMayAnswer(card()), true);
  assert.equal(orchestratorMayAnswer(card({ commands: [{}] })), true);
  assert.equal(orchestratorMayAnswer(card({ commands: [{ where: 'mac' }] })), false);
  assert.equal(orchestratorMayAnswer(card({ approval: { url: 'https://example.com' } })), false);
  assert.equal(orchestratorMayAnswer(card({ more: [{}] })), false);
  assert.equal(orchestratorMayAnswer(card({ offer: true })), false);
  assert.equal(orchestratorMayAnswer(card(), 'inbox'), false);
});

test('the orchestrator answers as itself and never claims the person approved', () => {
  const s = orchestratorSystem('Alex');
  assert.match(s, /Never write that Alex approved, allowed, agreed or chose anything/);
  assert.doesNotMatch(s, /as if from Alex's side/);
});
