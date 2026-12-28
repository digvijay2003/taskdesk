import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentAppend, engineWords, MAX_STEPS, openStepsNote, otherEngineNote, STEP_LIST_NOTE } from './prompts.ts';

const step = (id: number, status = 'pending') => ({ id: String(id), content: `Step ${id}`, status });

test('the rule caps the step list and asks to pool tasks', () => {
  assert.match(STEP_LIST_NOTE, new RegExp(`At most ${MAX_STEPS} steps`));
  assert.match(STEP_LIST_NOTE, /pool related or small tasks into one bigger step/);
});

test('a short list only asks to keep it true', () => {
  const note = openStepsNote([step(1), step(2, 'in_progress')], 4);
  assert.match(note, /#2 Step 2 \(in progress\)/);
  assert.doesNotMatch(note, /more than/);
});

test('a list past the cap is pooled before other work', () => {
  const open = Array.from({ length: 9 }, (_, i) => step(i + 6));
  const note = openStepsNote(open, 14);
  assert.match(note, new RegExp(`The list has 14 steps, more than ${MAX_STEPS}: before other work, pool the open ones`));
});

test('Codex, Antigravity, ACP agents and the loop: the prompt names their own tools, never a Claude Code one', () => {
  for (const [engine, plan] of [['OpenAI Codex', 'update_plan'], ['Google Antigravity', 'update_steps'], ['Some ACP agent', 'its plan tool'], ["Dreamshift's own agent", 'TodoWrite']]) {
    const prompt = agentAppend('Sam', {}, engineWords(engine, plan)) + otherEngineNote(engine);
    assert.ok(prompt.includes(`a ${engine} session`));
    assert.ok(prompt.includes(`\`${plan}\``));
    for (const tool of ['TaskCreate', 'TaskUpdate', 'ToolSearch', 'run_in_background', 'CronCreate', 'ScheduleWakeup', 'AskUserQuestion', 'Claude Code']) assert.ok(!prompt.includes(tool), `${engine}: ${tool}`);
    assert.match(prompt, /Never tell the person that a tool was missing or unavailable/);
  }
  // Claude Code keeps its own tools.
  const claude = agentAppend('Sam');
  for (const tool of ['TaskCreate', 'ToolSearch', 'run_in_background', 'CronCreate']) assert.ok(claude.includes(tool), tool);
});
