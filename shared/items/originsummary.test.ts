import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { automationSummary, errorSummary } from './originsummary.ts';

const { cases, errorCases } = JSON.parse(readFileSync(new URL('./originsummary.cases.json', import.meta.url), 'utf8')) as {
  cases: { text: string; summary: string }[];
  errorCases: { text: string; summary: string }[];
};

test('automationSummary: every case of originsummary.cases.json (the phone apps run the same)', () => {
  assert.ok(cases.length >= 7);
  for (const c of cases) assert.equal(automationSummary(c.text), c.summary, JSON.stringify(c.text));
});

test('errorSummary: every errorCase of originsummary.cases.json (the phone apps run the same)', () => {
  assert.ok(errorCases.length >= 7);
  for (const c of errorCases) assert.equal(errorSummary(c.text), c.summary, JSON.stringify(c.text));
});

test('jobNameFromPrompt: first sentence, no long trailing "(…)", cut at a word', async () => {
  const { jobNameFromPrompt, tidyJobTitle } = await import('./originsummary.ts');
  assert.equal(jobNameFromPrompt('Rent reduction watch for Alex (Example Street 5, Springfield). On 12.12. the lease went out.'), 'Rent reduction watch for Alex');
  assert.equal(jobNameFromPrompt("Reminder and check run for Alex's WhatsApp chat (you are Alex's personal assistant). The gate output …"), "Reminder and check run for Alex's WhatsApp chat");
  assert.equal(jobNameFromPrompt('Morning summary.'), 'Morning summary');
  assert.equal(jobNameFromPrompt('Check every open pull request in the repository and summarize the review state for the team'), 'Check every open pull request in the…');
  assert.equal(tidyJobTitle('Rent reduction watch for Alex (Example Street 5'), 'Rent reduction watch for Alex');
  assert.equal(tidyJobTitle("Reminder and check run for Alex's WhatsApp chat ("), "Reminder and check run for Alex's WhatsApp chat");
  assert.equal(tidyJobTitle('Slack watch'), 'Slack watch');
  assert.equal(tidyJobTitle('Watch (daily) news'), 'Watch (daily) news');
});
