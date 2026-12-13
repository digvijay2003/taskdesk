// TASKDESK_OPENAI_BASE_URL: the server's OpenAI speech calls to an OpenAI-compatible endpoint.
import { test } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.TASKDESK_SECRET_OPENAI_API_KEY;
process.env.TASKDESK_SECRET_OPENAI_KEY = 'server-key';
const { OPENAI_BASE, openaiBaseOf, openaiUrl } = await import('./openaibase.ts');
const { cloudRequest } = await import('./cloud.ts');

test('default: OpenAI itself', () => {
  assert.equal(OPENAI_BASE, 'https://api.openai.com/v1');
  assert.equal(openaiBaseOf(undefined), OPENAI_BASE);
  assert.equal(openaiBaseOf('  '), OPENAI_BASE);
  delete process.env.TASKDESK_OPENAI_BASE_URL;
  assert.equal(openaiUrl('/chat/completions'), 'https://api.openai.com/v1/chat/completions');
});

test('override: https anywhere, http only to this machine; trailing slashes go', () => {
  assert.equal(openaiBaseOf('https://gw.example.com/openai/v1/'), 'https://gw.example.com/openai/v1');
  assert.equal(openaiBaseOf('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1');
  assert.equal(openaiBaseOf('http://localhost:8080/v1//'), 'http://localhost:8080/v1');
  process.env.TASKDESK_OPENAI_BASE_URL = 'https://gw.example.com/v1/';
  assert.equal(openaiUrl('/audio/transcriptions'), 'https://gw.example.com/v1/audio/transcriptions');
  delete process.env.TASKDESK_OPENAI_BASE_URL;
});

test('refused: plain http to another host, other schemes, no address', () => {
  const warn = console.warn;
  const lines: string[] = [];
  console.warn = (s: string) => lines.push(s);
  try {
    assert.equal(openaiBaseOf('http://gw.example.com/v1'), OPENAI_BASE);
    assert.equal(openaiBaseOf('http://gw.example.com/v1'), OPENAI_BASE);
    assert.equal(openaiBaseOf('ftp://gw.example.com/v1'), OPENAI_BASE);
    assert.equal(openaiBaseOf('not a url'), OPENAI_BASE);
  } finally {
    console.warn = warn;
  }
  assert.equal(lines.length, 3); // the same value is logged once
});

test("Settings › Voice with OpenAI: the server's key follows the base URL, a person's own key goes to OpenAI", () => {
  process.env.TASKDESK_OPENAI_BASE_URL = 'https://gw.example.com/v1';
  try {
    const wav = Buffer.alloc(64);
    assert.equal(cloudRequest({ provider: 'openai' }, 'server-key', wav, 'de', []).url, 'https://gw.example.com/v1/audio/transcriptions');
    assert.equal(cloudRequest({ provider: 'openai' }, 'own-key', wav, 'de', []).url, 'https://api.openai.com/v1/audio/transcriptions');
  } finally {
    delete process.env.TASKDESK_OPENAI_BASE_URL;
  }
});
