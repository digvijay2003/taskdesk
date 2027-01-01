// Loaded before every test file (`pnpm test` runs `node --import ./server/testenv.ts --test …`; one file by hand:
// `node --import ./server/testenv.ts --test server/x.test.ts`). Without TASKDESK_DATA, server/store.ts and the
// modules like it use ~/.taskdesk, the data folder of the Dreamshift running on this computer: an import alone made
// events/ there, and a test could write the person's real files (mesh-shares.json, #2613). Each test file gets a
// fresh folder under the tmp folder instead; a test that sets its own TASKDESK_DATA first keeps it.
// Imports nothing of Dreamshift: it must run before any module reads the variable.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// DREAMSHIFT_DATA is the same setting under the new name (server/envalias.ts): one of them set by the test is kept.
if (!process.env.TASKDESK_DATA && !process.env.DREAMSHIFT_DATA) process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-test-data-'));
// Codex turns run on the app-server by default (server/codexturn.ts). The tests' fake Codex CLIs speak exec's JSONL only,
// so they keep the SDK's exec; codexturn.test.ts tests the app-server with a fake of its own.
process.env.TASKDESK_CODEX_TRANSPORT ??= 'sdk';
// A switch left in the shell from a dev instance must not turn off reports in tests (#8891);
// tests that want sending off set TASKDESK_REPORT_URL = 'off' themselves after testenv loads.
delete process.env.TASKDESK_REPORT_URL;
// `pnpm test` runs with --test-force-exit (scripts/mode-tests.mjs): a test file's process ends as soon as its tests are
// done, and on Linux and macOS its report goes to the runner through a pipe that Node writes to asynchronously, so the
// end of the report could still be waiting and was lost: a failing test went unnamed and the counts changed from run
// to run (#4865, nodejs/node#64833). Blocking writes put every line in the pipe before the process can end (files and
// terminals there are written synchronously already). Only in a test file's own process, which `node --test` marks with
// NODE_TEST_CONTEXT: the runner's and a direct import's stdout stay as they are, and a handle that refuses never throws.
if (process.env.NODE_TEST_CONTEXT) {
  try {
    (process.stdout as unknown as { _handle?: { setBlocking?: (on: boolean) => unknown } })._handle?.setBlocking?.(true);
  } catch {}
}
