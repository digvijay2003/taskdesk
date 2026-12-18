#!/usr/bin/env -S node --no-warnings
// The Codex CLI on this computer (single user), with Dreamshift's hook flag (codexhooks.ts): @openai/codex-sdk starts its
// CLI itself, so runner.ts gives it this file as `codexPathOverride` when the turn has Dreamshift's hooks. It runs the
// real CLI (TASKDESK_CODEX_REAL) with the same argv plus the flag, stdin, stdout, stderr and exit code; a stop of this
// process stops the CLI.
import { spawn } from 'node:child_process';
import { withHookTrust } from './codexhooks.ts';

const real = process.env.TASKDESK_CODEX_REAL ?? '';
if (!real) {
  process.stderr.write('codexlocal: TASKDESK_CODEX_REAL is not set\n');
  process.exit(2);
}
const child = spawn(real, withHookTrust(process.argv.slice(2), process.env.TASKDESK_CODEX_HOOKS === '1'), { stdio: 'inherit' });
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(sig, () => child.kill(sig));
child.on('error', (e) => {
  process.stderr.write(`codexlocal: ${e.message}\n`);
  process.exit(2);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 128 + 15 : 1)));
