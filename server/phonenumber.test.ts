import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeNumber } from './phonenumber.ts';

// Made-up numbers (fictional ranges where a country has one).
const CASES: [string, string | null][] = [
  ['+1 555 0123', '15550123'],
  ['001 (555) 010-0123', '15550100123'],
  ['15550123', '15550123'],
  ['+44 07700 900123', '447700900123'], // private-scan: allow made-up number
  ['0044 7700 900123', '447700900123'],
  ['4407700900123', '447700900123'],
  ['+49 (0) 170 1234567', '491701234567'], // private-scan: allow made-up number
  ['+234 0803 123 4567', '2348031234567'], // private-scan: allow made-up number
  ['+36 06 20 123 4567', '36201234567'], // private-scan: allow made-up number
  ['+39 06 1234 5678', '390612345678'], // private-scan: allow made-up number
  ['+225 07 12 34 56 78', '2250712345678'], // private-scan: allow made-up number
  ['+7 800 123 4567', '78001234567'], // private-scan: allow made-up number
  ['07700 900123', null],
  ['12', null],
  ['abc', null],
];

test('numbers: country code kept, trunk prefix after it dropped where it is not part of the number, junk refused', () => {
  for (const [raw, want] of CASES) assert.equal(normalizeNumber(raw), want, raw);
});
