import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopNote, stopNoteText } from './stopnote.ts';

test('stopNote names what the latest Stop ended when a turn goes on with earlier work or follows a Stop', () => {
  const says = (id: string, text = id) => ({ id, kind: 'user', text });
  const resume = { kind: 'user', text: 'The service restarted. Check where you stopped and continue.', resume: true };
  const stop = (...ended: string[]) => ({ kind: 'activity', act: 'stop', text: 'Stopped', ended });
  const a = { kind: 'assistant' };
  // Right after the Stop (#5785), and on a restart after later work (#7435): one line per request.
  assert.equal(stopNote([says('A', 'Run\n  A'), says('A2'), stop('A', 'A2'), says('B')]), stopNoteText(['Run A', 'A2']));
  assert.equal(stopNote([says('A'), stop('A'), says('B'), a, resume]), stopNoteText(['A']));
  // Only the latest Stop counts: an earlier one, an empty one (Resume, nothing read), or none.
  assert.equal(stopNote([says('A'), stop('A'), says('B'), stop(), says('C')]), '');
  assert.equal(stopNote([says('B'), a, resume]), '');
  // Not on other turns, not after "Sent now", not for a rewound request.
  assert.equal(stopNote([says('A'), stop('A'), says('B'), a, says('C')]), '');
  assert.equal(stopNote([says('A'), { kind: 'activity', act: 'stop', text: 'Sent now: the current step was stopped' }, says('B')]), '');
  assert.equal(stopNote([{ ...says('A'), hidden: 'rewound' }, stop('A'), says('B')]), '');
});
