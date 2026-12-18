// Gemini as a cloud speech provider (cloud.ts): the generateContent request and reading its answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloudRequest, cloudText, keyCheckOf } from './cloud.ts';

test('Gemini: one generateContent call with the audio inline and thinking off', async () => {
  const wav = Buffer.from('RIFF....WAVEfmt ');
  const { url, init } = cloudRequest({ provider: 'gemini' }, 'k', wav, 'de', ['Dreamshift']);
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent');
  assert.equal((init.headers as Record<string, string>)['x-goog-api-key'], 'k');
  const body = JSON.parse(String(init.body));
  const [ask, audio] = body.contents[0].parts;
  assert.match(ask.text, /verbatim/);
  assert.match(ask.text, /German/);
  assert.match(ask.text, /Dreamshift/);
  assert.equal(audio.inline_data.mime_type, 'audio/wav');
  assert.equal(audio.inline_data.data, wav.toString('base64'));
  assert.equal(body.generationConfig.thinkingConfig.thinkingBudget, 0);
});

test('Gemini: the transcript is the answer text without thoughts', () => {
  assert.equal(cloudText('gemini', { candidates: [{ content: { parts: [{ text: 'x', thought: true }, { text: 'Hallo Welt' }] } }] }), 'Hallo Welt');
  assert.equal(cloudText('gemini', {}), '');
  assert.equal(cloudText('openai', { text: 'hi' }), 'hi');
});

test('Gemini: a wrong key is refused', () => {
  assert.equal(keyCheckOf('gemini', 400, '{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}').ok, false);
});

test('Gemini: a project without the free tier says so', () => {
  const r = keyCheckOf('gemini', 403, '{"error":{"code":403,"message":"The Gemini API free tier is not available for this project. To use the Gemini API, please set up billing","status":"PERMISSION_DENIED"}}');
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.reason, 'credit');
});
