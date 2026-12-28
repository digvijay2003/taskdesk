// The connect brief (connectprompt.ts): the sign-in step it names is one the kit runs for that connector.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectPrompt } from './connectprompt.ts';

test('the connect brief signs a Google or Microsoft account in with `taskdesk login`, never as an OAuth connector', () => {
  const brief = (id: string, shared: boolean, name?: string) =>
    connectPrompt({ id, title: id, about: '', how: 'account', add: id }, { shared, ...(name ? { name } : {}) });
  for (const [id, shared] of [['ms365', false], ['ms365', true], ['google', false]] as const) {
    for (const [name, target] of [[undefined, "<the connector's name>"], [`${id}-work`, `${id}-work`]] as const) {
      const text = brief(id, shared, name);
      assert.match(text, new RegExp(`put \`taskdesk login ${target}\` on a card`));
      assert.doesNotMatch(text, /gateway login|\/api\/logins\/login/);
    }
  }
  // The server signs a Google account in itself (googlesignin.ts).
  assert.match(brief('google', true), /POST \/api\/logins\/login with \{"name": "<the connector's name>"\}/);
  assert.match(brief('google', true, 'google-work'), /POST \/api\/logins\/login with \{"name": "google-work"\}/);
  // OAuth connectors keep their own sign-in.
  const oauth = (shared: boolean) => connectPrompt({ id: 'notion', title: 'Notion', about: '', how: 'login', add: 'notion' }, { shared });
  assert.match(oauth(false), /taskdesk gateway login notion --start/);
  assert.match(oauth(true), /POST \/api\/logins\/login with \{"name": "notion"\}/);
});

test('on a computer, the connect brief signs an OAuth connector in with `taskdesk login`, not the gateway no chat there uses', () => {
  const text = connectPrompt({ id: 'notion', title: 'Notion', about: '', how: 'login', add: 'notion' }, { computer: true });
  assert.match(text, /put `taskdesk login notion` on a card/);
  assert.doesNotMatch(text, /gateway login/);
});
