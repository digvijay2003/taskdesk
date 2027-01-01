// A fresh Mac install starts the service before install.sh builds the Apple Speech helper: the helper must be found
// without another service restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-dictapple-late-'));
process.env.HOME = dir;
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SPEECH_MODELS = path.join(dir, 'data', 'speech', 'models');
process.env.TASKDESK_APPLE_SPEECH_ANYOS = '1';
delete process.env.TASKDESK_SECRET_OPENAI_KEY;
delete process.env.TASKDESK_SECRET_OPENROUTER_KEY;
delete process.env.TASKDESK_DICTATION;
const bin = path.join(dir, 'taskdesk-applespeech');
process.env.TASKDESK_APPLE_SPEECH_BIN = bin;

const { dictationStatus, speechRoute } = await import('./dictate.ts');
const { setSpeechPrefs } = await import('./speech/prefs.ts');

test('an Apple Speech helper built after the service started is found without a restart', async () => {
  setSpeechPrefs(null, { engine: 'auto', languages: ['de'], cloud: null });
  assert.equal(speechRoute(null).engine, 'none');
  assert.equal(dictationStatus(null).installed, false);
  fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.equal(speechRoute(null).engine, 'apple');
  assert.equal(dictationStatus(null).installed, true);
});
