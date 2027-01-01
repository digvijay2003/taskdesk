#!/usr/bin/env node
// Writes web/phone-pick.js, the element picker the iPhone and Android apps run in their preview (`--write`; without it,
// prints it). It is pickInPage of web/picker.ts, so every platform reports the same pick; web/picker.test.ts fails
// when the file is not what this makes.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { phonePickScript } from '../web/picker.ts';

export const FILE = new URL('../web/phone-pick.js', import.meta.url);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    fs.writeFileSync(FILE, phonePickScript());
    console.log(`wrote ${fileURLToPath(FILE)}`);
  } else process.stdout.write(phonePickScript());
}
