// Codex's echoes of a card (cardecho.ts): an agent message that only repeats the question or the done summary is
// left out; a message with new content after a card still shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardTexts, echoesCard } from './cardecho.ts';

test('the question of the card asked in the same turn, said again, is an echo', () => {
  const cards = cardTexts({ question: 'What would you like Dreamshift to help you with first?' }, null);
  assert.equal(echoesCard('What would you like Dreamshift to help you with first?', cards), true);
  assert.equal(echoesCard('  **What would you like Dreamshift to help you with first?**\n', cards), true);
  assert.equal(echoesCard('What would you like Dreamshift to help you with first? Pick one on the card.', cards), true);
});

test('the question with its context counts too', () => {
  const cards = cardTexts({ question: 'Which repo?', context: 'I found two clones under ~/Source.' }, null);
  assert.equal(echoesCard('Which repo?\n\nI found two clones under ~/Source.', cards), true);
  assert.equal(echoesCard('I found two clones under ~/Source.', cards), true);
});

test('the done summary in slightly other words is an echo', () => {
  const cards = cardTexts(null, { summary: 'Wrote the coffee poem to poem.txt and verified that it contains exactly two lines. Nothing else changed.' });
  assert.equal(echoesCard('Wrote the coffee poem to poem.txt and verified it has exactly two lines.', cards), true);
  assert.equal(echoesCard('Wrote the coffee poem to poem.txt and verified that it contains exactly two lines. Nothing else changed.', cards), true);
});

test('new content after a card still shows', () => {
  const cards = cardTexts({ question: 'Shall I book the Lisbon trip?' }, { summary: 'Planned the Lisbon trip: flights, hotel and a day plan.' });
  const itinerary = [
    'Here is the full itinerary:',
    '',
    '| Day | Morning | Afternoon | Evening |',
    '| --- | --- | --- | --- |',
    '| Fri | Flight LH1172 lands 10:05 | Check in at Hotel Lumiares | Dinner in Bairro Alto |',
    '| Sat | Tram 28 to Alfama | Castelo de São Jorge | Fado at Clube de Fado |',
    '| Sun | Belém, Pastéis de Belém | MAAT | Flight back 19:40 |',
  ].join('\n');
  assert.equal(echoesCard(itinerary, cards), false);
  assert.equal(echoesCard('The hotel only has rooms from Saturday, so I moved the first night to Hotel Avenida.', cards), false);
  assert.equal(echoesCard('Shall I book the Lisbon trip? Before that: the Friday flight is sold out, the next one is Saturday 07:10 and costs 80 € more, and the hotel needs a card on file.', cards), false);
  assert.equal(echoesCard('', cards), false);
  assert.equal(echoesCard('Anything', []), false);
});

// #1491: Claude Code asks for visible text after the last tool call, so after a card the agent writes its answer again.
import { repeatsAfterCard } from './cardecho.ts';

const answer = 'The train leaves Essen at 9:12 and arrives in Cologne at 10:05. I booked seat 54 in coach 7 with your BahnCard 25; the ticket is in your email.';

test('after a card, the answer from before the card said again in other words is a repeat', () => {
  const turn = { ask: null, done: { summary: 'Booked the train to Cologne.' }, earlier: [answer], lastText: answer };
  assert.equal(repeatsAfterCard(answer, turn), true);
  assert.equal(repeatsAfterCard('I booked the train: it leaves Essen at 9:12 and arrives in Cologne at 10:05, seat 54 in coach 7, with your BahnCard 25. The ticket is in your email.', turn), true);
  assert.equal(repeatsAfterCard('Booked seat 54 in coach 7; the ticket is in your email.', turn), true);
});

test('without a card in the turn, nothing counts as a repeat', () => {
  assert.equal(repeatsAfterCard(answer, { ask: null, done: null, earlier: [answer], lastText: answer }), false);
});

test('a text with new content after a card still shows', () => {
  const turn = { ask: { question: 'Shall I also book the way back?' }, done: null, earlier: [answer], lastText: answer };
  assert.equal(repeatsAfterCard('One more thing: the 9:12 is often late on Mondays, so the 8:42 is a safer choice if you need to be there by 10:30.', turn), false);
  assert.equal(repeatsAfterCard('', turn), false);
});

// #3002: Ask mode on a done task: report_done is held back, and the agent then points at its answer once more.
test('after a held done card, a short restatement of the answer is a repeat; a new fact still shows', () => {
  const tokyo = 'In Tokio ist es gerade **22:39 Uhr** (14.12.2026) — Tokio liegt in UTC+9.';
  const turn = { ask: null, done: null, said: ['Tokio: 22:39 Uhr (UTC+9).', tokyo], earlier: [tokyo], lastText: tokyo };
  assert.equal(repeatsAfterCard('Die Antwort steht oben im Chat: **22:39 Uhr** in Tokio (UTC+9).', turn), true);
  assert.equal(repeatsAfterCard('In Osaka ist es übrigens auch 22:39 Uhr, in Seoul dagegen schon 23:39 Uhr.', turn), false);
  // Without a held card the looser rule does not apply.
  assert.equal(repeatsAfterCard('Die Antwort steht oben im Chat: **22:39 Uhr** in Tokio (UTC+9).', { ...turn, said: [], done: { summary: 'Zeit in Tokio nachgeschaut.' } }), false);
});
