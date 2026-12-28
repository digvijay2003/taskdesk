import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardLine, changeLine, loginLine, repeatsSite, secretLine, sourceOf } from './macprompt.ts';

const source = sourceOf([{ name: 'Work', manager: 'onepassword' }]);

test('a login: the site in the first line, in the computer\'s language; who, how long and the vault in one line', () => {
  const o = { sites: ['salesforce.com'], items: [{ title: 'Salesforce', host: 'salesforce.com' }], taskTitle: 'Inbound Manager', minutes: 120, source };
  assert.deepEqual(loginLine(o, 'de'), { title: 'Dreamshift: dich bei salesforce.com anmelden?', info: 'Inbound Manager · 2 h · Work · 1Password' });
  assert.deepEqual(loginLine(o, 'en'), { title: 'Dreamshift: sign you in to salesforce.com?', info: 'Inbound Manager · 2 h · Work · 1Password' });
  // A login whose title says more than the site stays.
  assert.equal(loginLine({ ...o, items: [{ title: 'Salesforce (Admin)', host: 'salesforce.com' }] }, 'en').info, 'Salesforce (Admin)\nInbound Manager · 2 h · Work · 1Password');
  // Nothing about who types what or what the agent sees.
  assert.doesNotMatch(JSON.stringify(loginLine(o, 'en')), /never sees|types|Opens/);
});

test('a card, a key and a change', () => {
  assert.deepEqual(cardLine({ sites: ['bahn.de'], amount: '€89.90', card: 'Visa •••• 4242', taskTitle: 'Train', source: 'Private · Dreamshift' }, 'de'), { title: 'Dreamshift: €89.90 auf bahn.de bezahlen?', info: 'Eine Zahlung, der Agent drückt auf Bezahlen\nVisa •••• 4242 · Train · Private · Dreamshift' });
  assert.equal(cardLine({ sites: ['bahn.de'], card: 'Visa', taskTitle: 'Train', submit: true, source: '' }, 'en').info, 'One payment, Dreamshift presses pay\nVisa · Train');
  assert.equal(secretLine({ sites: ['google-work'], taskTitle: 'Mail', minutes: 30, source: '' }, 'de').title, 'Dreamshift: einen Agenten google-work nutzen lassen?');
  assert.deepEqual(changeLine({ lines: ['Change “GitHub” in Private', 'Username: a → b'], taskTitle: 'Fix' }, 'en'), { title: 'Dreamshift: change your 1Password?', info: 'Change “GitHub” in Private\nUsername: a → b\nFix' });
  // French too: the name before its no-break space and colon (the rename's "Taskdesk:" missed it).
  assert.equal(loginLine({ sites: ['salesforce.com'], items: [], taskTitle: '', minutes: 0, source: '' }, 'fr').title, 'Dreamshift\u00a0: vous connecter à salesforce.com\u202f?');
  assert.equal(cardLine({ sites: ['bahn.de'], amount: '€89.90', card: 'Visa', taskTitle: '', source: '' }, 'fr').title, 'Dreamshift\u00a0: payer €89.90 sur bahn.de\u202f?');
  assert.equal(secretLine({ sites: ['google-work'], taskTitle: '', minutes: 0, source: '' }, 'fr').title, 'Dreamshift\u00a0: autoriser un agent à utiliser google-work\u202f?');
  assert.equal(changeLine({ lines: [], taskTitle: '' }, 'fr').title, 'Dreamshift\u00a0: modifier votre 1Password\u202f?');
});

test('the site rule and the source line match the phones (ApprovalFaceTests, ApprovalFaceTest)', () => {
  assert.ok(repeatsSite('Salesforce', ['salesforce.com']));
  assert.ok(repeatsSite('salesforce.com', ['salesforce.com']));
  assert.ok(repeatsSite('GitHub', ['www.github.com']));
  assert.ok(repeatsSite('', ['example.com']));
  assert.ok(!repeatsSite('Salesforce (Admin)', ['salesforce.com']));
  assert.ok(!repeatsSite('Work account', ['salesforce.com']));
  assert.equal(sourceOf([{ name: 'Private', manager: 'taskdesk' }, { name: 'Private', manager: 'taskdesk' }, { name: 'Team', manager: 'bitwarden' }]), 'Private · Dreamshift, Team · Bitwarden');
  assert.equal(sourceOf([{ name: 'Old' }]), 'Old');
  assert.equal(sourceOf([]), '');
});
