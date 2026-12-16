// The add-provider wizard's rules (providerwizard.ts): the first step's list and search, the steps per kind, the
// settings schema and its checks, the add call's body, reuse of a one-per-person provider, the sign-in methods.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CatalogEntry } from './api.ts';
import { MAIN_KINDS, addBody, backAction, configProblems, entryKey, existingOf, fieldProblem, fieldsOf, initialValues, linkHost, linkProvider, mergeProvider, methodsFor, moreCount, nextStep, prevStep, reuses, stepsOf, updateBody, visibleEntries } from './providerwizard.ts';

const e = (kind: CatalogEntry['kind'], label: string, more: Partial<CatalogEntry> = {}): CatalogEntry => ({ kind, label, hint: '', multi: false, ...more });
const CATALOG: CatalogEntry[] = [
  e('claude', 'Claude'),
  e('codex', 'OpenAI Codex', { hint: 'Sign in with ChatGPT' }),
  e('antigravity', 'Google Antigravity'),
  e('openrouter', 'OpenRouter', { multi: true }),
  e('ollama', 'Ollama', { multi: true }),
  e('lmstudio', 'LM Studio', { multi: true }),
  e('anthropic', 'Custom endpoint', { multi: true }),
  e('acp', 'Kiro', { agent: 'kiro', vendor: 'amazon', hint: 'Amazon\'s Kiro agent' }),
  e('acp', 'Cursor', { agent: 'cursor', vendor: 'cursor' }),
  e('acp', 'Gemini CLI', { agent: 'gemini', vendor: 'google' }),
];

test('the first step: the main kinds, the agents behind Show more, a search over all', () => {
  assert.deepEqual(visibleEntries(CATALOG, { more: false, query: '' }).map(entryKey), MAIN_KINDS);
  assert.equal(visibleEntries(CATALOG, { more: true, query: '' }).length, CATALOG.length);
  assert.equal(moreCount(CATALOG), 3);
  // Search finds agents without Show more, by label, vendor or hint, accents and case aside.
  assert.deepEqual(visibleEntries(CATALOG, { more: false, query: 'amazon' }).map(entryKey), ['acp:kiro']);
  assert.deepEqual(visibleEntries(CATALOG, { more: false, query: 'CHATGPT' }).map(entryKey), ['codex']);
  // A label that starts with the word comes first (Gemini CLI before Google Antigravity's "Gemini" hint).
  const g = visibleEntries([...CATALOG.slice(0, 2), e('antigravity', 'Google Antigravity', { hint: 'gemini models' }), CATALOG[9]], { more: false, query: 'gem' });
  assert.equal(entryKey(g[0]), 'acp:gemini');
  assert.deepEqual(visibleEntries(CATALOG, { more: false, query: 'zzz' }), []);
});

test('steps: Claude goes straight to its sign-in; kinds without settings skip Settings', () => {
  assert.deepEqual(stepsOf({ kind: 'claude' }), ['provider', 'signin']);
  assert.deepEqual(stepsOf({ kind: 'codex' }), ['provider', 'identity', 'signin']);
  assert.deepEqual(stepsOf({ kind: 'acp' }), ['provider', 'identity', 'signin']);
  assert.deepEqual(stepsOf({ kind: 'anthropic' }), ['provider', 'config', 'signin']);
  assert.equal(nextStep({ kind: 'codex' }, 'identity'), 'signin');
  assert.equal(nextStep({ kind: 'codex' }, 'signin'), null);
  assert.equal(prevStep({ kind: 'ollama' }, 'signin'), 'config');
  assert.equal(prevStep({ kind: 'ollama' }, 'provider'), null);
});

test('settings: local addresses only on this computer, a custom endpoint needs https, key names in upper case', () => {
  assert.deepEqual(initialValues('ollama'), { baseUrl: 'http://127.0.0.1:11434' });
  assert.deepEqual(configProblems('ollama', initialValues('ollama')), []);
  assert.equal(configProblems('ollama', { baseUrl: 'https://example.com' }).length, 1);
  assert.equal(configProblems('anthropic', initialValues('anthropic')).length, 1, 'the address is required');
  assert.deepEqual(configProblems('anthropic', { baseUrl: 'https://gw.example.com', auth: 'key', key: '' }), []);
  assert.equal(configProblems('anthropic', { baseUrl: 'http://example.com', auth: 'key' }).length, 1);
  assert.equal(configProblems('anthropic', { baseUrl: 'https://gw.example.com', auth: 'key', key: 'bad name' }).length, 1);
  // A keyless server: the key name is not asked, so a bad one does not count.
  assert.deepEqual(configProblems('anthropic', { baseUrl: 'http://127.0.0.1:4000', auth: 'none', key: 'bad name' }), []);
  assert.deepEqual(fieldsOf('codex'), []);
  assert.deepEqual(fieldsOf('acp'), []);
});

test('fieldProblem flags only the failing field', () => {
  const byId = (kind: Parameters<typeof fieldsOf>[0], id: string) => {
    const f = fieldsOf(kind).find((x) => x.id === id);
    assert.ok(f, `${kind} has field ${id}`);
    return f;
  };
  const missingUrl = initialValues('anthropic');
  assert.ok(fieldProblem('anthropic', byId('anthropic', 'baseUrl'), missingUrl));
  assert.equal(fieldProblem('anthropic', byId('anthropic', 'key'), missingUrl), null);
  assert.equal(fieldProblem('anthropic', byId('anthropic', 'models'), missingUrl), null);

  const badKey = { baseUrl: 'https://gw.example.com', auth: 'key', key: 'BAD NAME' };
  assert.equal(fieldProblem('anthropic', byId('anthropic', 'baseUrl'), badKey), null);
  assert.ok(fieldProblem('anthropic', byId('anthropic', 'key'), badKey));
  assert.equal(fieldProblem('anthropic', byId('anthropic', 'models'), badKey), null);

  const badOllama = { baseUrl: 'https://example.com' };
  assert.ok(fieldProblem('ollama', byId('ollama', 'baseUrl'), badOllama));
  assert.equal(fieldProblem('ollama', byId('ollama', 'models'), badOllama), null);

});

test('the add call: defaults stay defaults (anyone may add the first of a kind), the rest as typed', () => {
  assert.deepEqual(addBody(CATALOG[1], ' me@example.org ', {}), { kind: 'codex', email: 'me@example.org' });
  assert.deepEqual(addBody(CATALOG[7], '', {}), { kind: 'acp', agent: 'kiro' });
  assert.deepEqual(addBody(CATALOG[3], '', { models: 'a/b, c/d' }), { kind: 'openrouter', models: ['a/b', 'c/d'] });
  assert.deepEqual(addBody(CATALOG[4], '', initialValues('ollama')), { kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' });
  assert.deepEqual(addBody(CATALOG[6], '', { baseUrl: ' https://gw.example.com ', auth: 'none', key: 'X_KEY' }), { kind: 'anthropic', baseUrl: 'https://gw.example.com', keyless: true });
  assert.deepEqual(addBody(CATALOG[6], '', { baseUrl: 'https://gw.example.com', auth: 'key', key: 'GW_KEY' }), { kind: 'anthropic', baseUrl: 'https://gw.example.com', key: 'GW_KEY' });
});

test('one sign-in per person: Codex, Antigravity and agents are reused; several OpenRouter keys are fine', () => {
  const have = [{ id: 'claude', kind: 'claude' as const, name: 'Claude' }, { id: 'codex', kind: 'codex' as const, name: 'OpenAI Codex' }, { id: 'kiro', kind: 'acp' as const, agent: 'kiro', name: 'Kiro' }, { id: 'openrouter', kind: 'openrouter' as const, name: 'OpenRouter' }];
  assert.equal(reuses(CATALOG[1], have), true);
  assert.equal(reuses(CATALOG[7], have), true);
  assert.equal(reuses(CATALOG[8], have), false);
  assert.equal(reuses(CATALOG[3], have), false);
  assert.equal(reuses(CATALOG[0], have), false, 'Claude adds accounts');
  assert.deepEqual(existingOf(CATALOG[0], have), []);
});

test('sign-in methods: the server\'s list, OpenRouter\'s browser sign-in only where it can come back, older servers', () => {
  const or = { kind: 'openrouter' as const, key: 'OPENROUTER_API_KEY', loginMethods: [{ id: 'oauth', label: 'Sign in', kind: 'browser' as const }, { id: 'key', label: 'Key', kind: 'key' as const, keyName: 'OPENROUTER_API_KEY' }] };
  assert.deepEqual(methodsFor(or, { openRouterBrowser: true }).map((m) => m.id), ['oauth', 'key']);
  assert.deepEqual(methodsFor(or, { openRouterBrowser: false }).map((m) => m.id), ['key']);
  assert.deepEqual(methodsFor({ kind: 'codex', loginCommand: 'codex login', key: 'OPENAI_API_KEY' }, { openRouterBrowser: false }).map((m) => [m.id, m.kind]), [['login', 'terminal'], ['key', 'key']]);
  assert.equal(linkProvider('codex', { kind: 'device' }), 'codex');
  assert.equal(linkProvider('claude', { kind: 'browser' }), 'claude');
  assert.equal(linkProvider('acp', { kind: 'browser' }), null);
  assert.equal(linkProvider('codex', { kind: 'terminal' }), null);
});

test('a key link shows its host; only https', () => {
  assert.equal(linkHost('https://kiro.dev/docs/cli/'), 'kiro.dev');
  assert.equal(linkHost('http://evil.example'), null);
  assert.equal(linkHost('javascript:alert(1)'), null);
  assert.equal(linkHost(undefined), null);
});

test('back from Sign in removes an unfinished draft created in this wizard so editing the name never duplicates', () => {
  const agy = e('antigravity', 'Google Antigravity', { multi: true, account: true });
  const draft = { id: 'antigravity', kind: 'antigravity' as const, ready: false };
  // Admin going back from Sign in on an unfinished draft: remove the draft and go back to Name.
  assert.deepEqual(
    backAction({ step: 'signin', entry: agy, providers: [draft], created: draft, prov: draft, canEdit: true }),
    { step: 'identity', removeId: 'antigravity' },
  );
  // Non-admin cannot delete providers: go back to Provider without removeId.
  assert.deepEqual(
    backAction({ step: 'signin', entry: agy, providers: [draft], created: draft, prov: draft, canEdit: false }),
    { step: 'provider' },
  );
  // Already signed in (ready): never delete it on Back.
  assert.deepEqual(
    backAction({ step: 'signin', entry: agy, providers: [draft], created: draft, prov: { ...draft, ready: true }, canEdit: true }),
    { step: 'identity' },
  );
  // Existing reused provider (not created in this wizard): go back to Provider without deleting.
  const singleAgy = e('antigravity', 'Google Antigravity', { multi: false });
  assert.deepEqual(
    backAction({ step: 'signin', entry: singleAgy, providers: [draft], created: null, prov: draft, canEdit: true }),
    { step: 'provider' },
  );
  // Back from provider closes the wizard.
  assert.deepEqual(
    backAction({ step: 'provider', entry: null, providers: [], created: null, prov: null, canEdit: true }),
    { step: 'close' },
  );
});

test('mergeProvider replaces by id without duplicates and updateBody preserves edited fields', () => {
  const a = { id: 'antigravity', name: 'Google Antigravity', ready: false };
  const b = { id: 'codex', name: 'OpenAI Codex', ready: true };
  assert.deepEqual(mergeProvider([a, b], { id: 'antigravity', name: 'alex@example.com', ready: true }), [
    { id: 'antigravity', name: 'alex@example.com', ready: true },
    b,
  ]);
  assert.deepEqual(mergeProvider([b], a), [b, a]);
  assert.deepEqual(updateBody(CATALOG[2], 'alex@example.com', {}), { email: 'alex@example.com' });
  assert.deepEqual(updateBody(CATALOG[2], '   ', {}), {});
});
