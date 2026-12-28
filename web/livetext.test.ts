import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveJoin, liveLocale, liveStatus, localRecognition, readLiveLanguage, readResults, readStatus, type RecognitionEvent } from './livetext.ts';

test('the setting reads like the phones: auto or one of the app\'s languages; anything else is auto', () => {
  assert.equal(readLiveLanguage('de-DE'), 'de-DE');
  assert.equal(readLiveLanguage('en-US'), 'en-US');
  assert.equal(readLiveLanguage('es-ES'), 'es-ES');
  assert.equal(readLiveLanguage('fr-FR'), 'fr-FR');
  assert.equal(readLiveLanguage(null), 'auto');
  assert.equal(readLiveLanguage('it-IT'), 'auto');
});

test('auto is the browser language when the app speaks it, else English (Android liveLocale)', () => {
  assert.equal(liveLocale('auto', 'de-AT'), 'de-DE');
  assert.equal(liveLocale('auto', 'DE'), 'de-DE');
  assert.equal(liveLocale('auto', 'fr-FR'), 'fr-FR');
  assert.equal(liveLocale('auto', 'es-MX'), 'es-ES');
  assert.equal(liveLocale('auto', 'it-IT'), 'en-US');
  assert.equal(liveLocale('en-US', 'de-DE'), 'en-US');
  assert.equal(liveLocale('de-DE', 'en-GB'), 'de-DE');
  assert.equal(liveLocale('fr-FR', 'en-GB'), 'fr-FR');
});

test('liveJoin: finished pieces and the current guess, blanks dropped', () => {
  assert.equal(liveJoin(['Hallo', ' Welt '], ' wie'), 'Hallo Welt wie');
  assert.equal(liveJoin([], ''), '');
  assert.equal(liveJoin(['', 'a'], ''), 'a');
});

const ev = (resultIndex: number, rs: [string, boolean][]): RecognitionEvent => ({
  resultIndex,
  results: rs.map(([t, isFinal]) => Object.assign([{ transcript: t }], { isFinal })),
});

test('readResults keeps finished results by index and the open guess apart', () => {
  let got = readResults(ev(0, [['hello', false]]), []);
  assert.deepEqual(got, { done: [], partial: 'hello' });
  got = readResults(ev(0, [['hello there', true], [' how', false]]), got.done);
  assert.deepEqual(got, { done: ['hello there'], partial: ' how' });
  got = readResults(ev(1, [['hello there', true], [' how are you', true]]), got.done);
  assert.deepEqual(got, { done: ['hello there', ' how are you'], partial: '' });
});

test('only a recognizer that promises to run on this computer counts', () => {
  class Old {}
  assert.equal(localRecognition({ webkitSpeechRecognition: Old }), null, 'Safari and older Chrome: no on-device API');
  class Local {
    processLocally = false;
    static available = async () => 'available';
    static install = async () => true;
  }
  Object.defineProperty(Local.prototype, 'processLocally', { value: false, writable: true });
  assert.equal(localRecognition({ SpeechRecognition: Local }), Local);
  class NoFlag {
    static available = async () => 'available';
    static install = async () => true;
  }
  assert.equal(localRecognition({ SpeechRecognition: NoFlag }), null);
  assert.equal(localRecognition(undefined), null);
});

test('liveStatus asks on-device only and reads the answer', async () => {
  let asked: unknown;
  const C = Object.assign(function () {} as unknown as new () => never, {
    available: async (o: unknown) => ((asked = o), 'downloadable'),
    install: async () => true,
  });
  assert.equal(await liveStatus('de-DE', C as never), 'downloadable');
  assert.deepEqual(asked, { langs: ['de-DE'], processLocally: true });
  assert.equal(await liveStatus('de-DE', null), 'unsupported');
  assert.equal(readStatus('something new'), 'unavailable');
});
