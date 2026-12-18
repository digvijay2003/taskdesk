// Spoken punctuation in code and snippets (dictformat.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AMBIGUOUS_MARKS, applySnippets, spokenMarks } from './dictformat.ts';

test('spokenMarks: new lines and paragraphs, with a capital after them', () => {
  assert.equal(spokenMarks('Hallo Alex neuer Absatz danke für die Mail'), 'Hallo Alex\n\nDanke für die Mail');
  assert.equal(spokenMarks('erste Zeile, neue Zeile. zweite Zeile'), 'erste Zeile\nZweite Zeile');
  assert.equal(spokenMarks('Dear Sam new paragraph thanks'), 'Dear Sam\n\nThanks');
});

test('spokenMarks: marks that cannot mean anything else', () => {
  assert.equal(spokenMarks('Kommst du morgen Fragezeichen'), 'Kommst du morgen?');
  assert.equal(spokenMarks('Kommst du morgen Fragezeichen ich hoffe es Ausrufezeichen'), 'Kommst du morgen? Ich hoffe es!');
  assert.equal(spokenMarks('Wichtig Doppelpunkt alles fertig'), 'Wichtig: alles fertig');
  assert.equal(spokenMarks('das Projekt Klammer auf Dreamshift Klammer zu läuft'), 'das Projekt (Dreamshift) läuft');
  assert.equal(spokenMarks('er sagte Anführungszeichen unten ja Anführungszeichen oben'), 'er sagte „ja“');
});

test('spokenMarks: leaves ordinary text and ambiguous words alone', () => {
  assert.equal(spokenMarks('Das ist ein wichtiger Punkt, Komma inklusive.'), 'Das ist ein wichtiger Punkt, Komma inklusive.');
  assert.equal(spokenMarks('Die Zeilen sind neu'), 'Die Zeilen sind neu');
  assert.ok(AMBIGUOUS_MARKS.test('ich komme Komma aber spät'));
  assert.ok(!AMBIGUOUS_MARKS.test('ich komme aber spät'));
});

test('spokenMarks: after an article the words name the thing and stay words', () => {
  assert.equal(spokenMarks('add a new line after the import'), 'add a new line after the import');
  assert.equal(spokenMarks('the next line is wrong'), 'the next line is wrong');
  assert.equal(spokenMarks('start a new paragraph about pricing'), 'start a new paragraph about pricing');
  assert.equal(spokenMarks('it needs an open bracket at the end'), 'it needs an open bracket at the end');
  assert.equal(spokenMarks('there is a question mark over the budget'), 'there is a question mark over the budget');
  assert.equal(spokenMarks('die nächste Zeile ist falsch'), 'die nächste Zeile ist falsch');
  assert.equal(spokenMarks('füg eine neue Zeile nach dem Import ein'), 'füg eine neue Zeile nach dem Import ein');
  assert.equal(spokenMarks('schreib einen neuen Absatz über Preise'), 'schreib einen neuen Absatz über Preise');
});

test('spokenMarks: a mark after a word that only looks like an article is still a mark', () => {
  // A German one-word mark: "das" and "ein" end questions.
  assert.equal(spokenMarks('Was kostet das Fragezeichen'), 'Was kostet das?');
  assert.equal(spokenMarks('Steigst du ein Fragezeichen'), 'Steigst du ein?');
  // "an" is a German particle, not the English article.
  assert.equal(spokenMarks('Ruf mich an neue Zeile danke'), 'Ruf mich an\nDanke');
  // A comma or period between them ends the phrase.
  assert.equal(spokenMarks('Ich will die. Neue Zeile. Danke'), 'Ich will die\nDanke');
  assert.equal(spokenMarks('I need a, new line, thanks'), 'I need a\nThanks');
  assert.equal(spokenMarks('new line hello'), 'Hello');
});

test('applySnippets: a dictation that is only the cue becomes the text', () => {
  const s = [{ cue: 'mein Kalenderlink', text: 'https://cal.example/me' }];
  assert.deepEqual(applySnippets('Mein Kalenderlink.', s), { text: 'https://cal.example/me', used: ['mein Kalenderlink'] });
  assert.deepEqual(applySnippets('mein-Kalenderlink', s).text, 'https://cal.example/me');
});

test('applySnippets: a cue inside a sentence, longest first, whole words only', () => {
  const s = [
    { cue: 'meine Adresse', text: 'Musterstr. 1' },
    { cue: 'meine Adresse lang', text: 'Musterstr. 1, 10115 Berlin' },
  ];
  assert.deepEqual(applySnippets('Schick es an meine Adresse lang bitte', s), { text: 'Schick es an Musterstr. 1, 10115 Berlin bitte', used: ['meine Adresse lang'] });
  assert.equal(applySnippets('Schick es an meine Adressen', s).text, 'Schick es an meine Adressen');
  assert.deepEqual(applySnippets('nichts davon', s), { text: 'nichts davon', used: [] });
});

test('applySnippets: a cue inside another snippet\'s text is left alone; several cues in one text all go', () => {
  const s = [
    { cue: 'my email', text: 'alice@example.com' },
    { cue: 'example', text: 'Example Inc' },
  ];
  assert.deepEqual(applySnippets('send to my email', s), { text: 'send to alice@example.com', used: ['my email'] });
  assert.deepEqual(applySnippets('example wants my email', s), { text: 'Example Inc wants alice@example.com', used: ['my email', 'example'] });
  assert.deepEqual(applySnippets('example and example', s), { text: 'Example Inc and Example Inc', used: ['example'] });
  // Snippet text with $-patterns is inserted as written.
  assert.equal(applySnippets('price my price', [{ cue: 'my price', text: '$& $1' }]).text, 'price $& $1');
});
