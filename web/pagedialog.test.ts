import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageDialogText, PAGE_DIALOG_KEYS, type PageDialog } from './pagedialog.ts';
import { DE } from './i18n/de.ts';
import { ES } from './i18n/es.ts';
import { FR } from './i18n/fr.ts';

const d = (o: Partial<PageDialog>): PageDialog => ({ id: 'x', type: 'alert', message: '', origin: 'docs.example.com', defaultPrompt: '', ...o });

test('"Leave site?": Chrome\'s own words, Stay and a red Leave', () => {
  const t = pageDialogText(d({ type: 'beforeunload', message: 'page text is never shown' }));
  assert.equal(t.title, 'Leave this page?');
  assert.equal(t.bodyKey, 'Changes you made may not be saved.');
  assert.equal(t.message, '');
  assert.deepEqual([t.accept, t.cancel, t.danger, t.field], ['Leave', 'Stay', true, null]);
});

test('an alert names the site and has only OK', () => {
  const t = pageDialogText(d({ type: 'alert', message: 'Saved.' }));
  assert.deepEqual([t.title, t.titleVars, t.bodyKey, t.message], ['{site} says', { site: 'docs.example.com' }, null, 'Saved.']);
  assert.deepEqual([t.accept, t.cancel, t.danger], ['OK', null, false]);
});

test('confirm has Cancel; a prompt has a field with its suggestion; no site: "This page says"', () => {
  assert.equal(pageDialogText(d({ type: 'confirm' })).cancel, 'Cancel');
  const p = pageDialogText(d({ type: 'prompt', defaultPrompt: 'Bob', origin: '' }));
  assert.deepEqual([p.title, p.titleVars, p.field, p.cancel], ['This page says', undefined, 'Bob', 'Cancel']);
});

test('every word of the box has German, Spanish and French (the keys reach tr() only at run time)', () => {
  const all = new Set<string>();
  for (const type of ['alert', 'confirm', 'prompt', 'beforeunload'] as const) {
    for (const origin of ['', 'a.example']) {
      const t = pageDialogText(d({ type, origin }));
      for (const k of [t.title, t.bodyKey, t.accept, t.cancel]) if (k) all.add(k);
    }
  }
  assert.deepEqual([...all].sort(), [...PAGE_DIALOG_KEYS].sort());
  for (const [name, dict] of [['German', DE], ['Spanish', ES], ['French', FR]] as const) assert.deepEqual([...all, 'Your answer'].filter((k) => !(k in dict)), [], name);
});
