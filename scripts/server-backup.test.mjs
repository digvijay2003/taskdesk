// Server backups (scripts/server/taskdesk-backup): default BACKUP_PATHS must include the server secrets folder
// (/srv/taskdesk/secrets, or TASKDESK_SECRETS_DIR) when it exists, so restoring a backup does not lose free vault
// decryption keys or server-managed tokens, while skipping it on fresh servers where it has not been created yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./server/taskdesk-backup', import.meta.url));

function runBackup({ secretsExists, customPaths }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-test-'));
  try {
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(tmp, 'restic.log');
    // Stub id (pretend root) and restic (record exact argv for every call).
    fs.writeFileSync(path.join(bin, 'id'), '#!/usr/bin/env bash\necho 0\n', { mode: 0o755 });
    fs.writeFileSync(
      path.join(bin, 'restic'),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexit 0\n`,
      { mode: 0o755 },
    );
    const secretsDir = path.join(tmp, 'secrets');
    if (secretsExists) fs.mkdirSync(secretsDir, { mode: 0o700 });
    const envFile = path.join(tmp, 'backup.env');
    fs.writeFileSync(
      envFile,
      [
        'RESTIC_REPOSITORY=/tmp/fake-repo',
        customPaths ? `BACKUP_PATHS=${JSON.stringify(customPaths)}` : '',
      ].filter(Boolean).join('\n') + '\n',
    );
    const lastOk = path.join(tmp, 'last-ok');
    execFileSync('bash', [SCRIPT, 'run'], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        TASKDESK_BACKUP_ENV: envFile,
        TASKDESK_SECRETS_DIR: secretsDir,
        BACKUP_LAST_OK: lastOk,
      },
      encoding: 'utf8',
    });
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    const backupLine = calls.find((l) => l.startsWith('backup ')) ?? '';
    return { backupLine, secretsDir, lastOkExists: fs.existsSync(lastOk) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('taskdesk-backup: default BACKUP_PATHS includes secrets dir when present and skips when absent', () => {
  const withSecrets = runBackup({ secretsExists: true });
  assert.ok(withSecrets.lastOkExists);
  assert.ok(withSecrets.backupLine.includes('/srv/taskdesk/data'), withSecrets.backupLine);
  assert.ok(withSecrets.backupLine.includes('/etc/taskdesk'), withSecrets.backupLine);
  assert.ok(withSecrets.backupLine.includes('/home'), withSecrets.backupLine);
  assert.ok(withSecrets.backupLine.includes(withSecrets.secretsDir), `expected secrets dir in: ${withSecrets.backupLine}`);

  const withoutSecrets = runBackup({ secretsExists: false });
  assert.ok(withoutSecrets.lastOkExists);
  assert.ok(!withoutSecrets.backupLine.includes(withoutSecrets.secretsDir), `should omit missing secrets dir: ${withoutSecrets.backupLine}`);
});

test('taskdesk-backup: explicit BACKUP_PATHS overrides the default list verbatim', () => {
  const custom = runBackup({ secretsExists: true, customPaths: '/srv/custom-a /srv/custom-b' });
  assert.ok(custom.backupLine.endsWith('/srv/custom-a /srv/custom-b'), custom.backupLine);
  assert.ok(!custom.backupLine.includes(custom.secretsDir), custom.backupLine);
});

// `restic backup` ends with `code` and writes `stderr`; every other restic call works. What the run did.
function runWithBackupResult(code, stderr) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-test-'));
  try {
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(tmp, 'restic.log');
    const errs = path.join(tmp, 'backup.err');
    fs.writeFileSync(errs, stderr);
    fs.writeFileSync(path.join(bin, 'id'), '#!/usr/bin/env bash\necho 0\n', { mode: 0o755 });
    fs.writeFileSync(
      path.join(bin, 'restic'),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\n` +
        `if [ "$1" = backup ]; then echo 'snapshot 1a2b3c4d saved'; cat ${JSON.stringify(errs)} >&2; exit ${code}; fi\nexit 0\n`,
      { mode: 0o755 },
    );
    const envFile = path.join(tmp, 'backup.env');
    fs.writeFileSync(envFile, `RESTIC_REPOSITORY=/tmp/fake-repo\nBACKUP_PATHS=${tmp}\n`);
    const lastOk = path.join(tmp, 'last-ok');
    const r = spawnSync('bash', [SCRIPT, 'run'], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`, TASKDESK_BACKUP_ENV: envFile, BACKUP_LAST_OK: lastOk },
      encoding: 'utf8',
    });
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    return { status: r.status, stderr: r.stderr, lastOk: fs.existsSync(lastOk), forgot: calls.some((l) => l.startsWith('forget ')) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('taskdesk-backup: files deleted while restic ran do not fail the backup, other unreadable files do', () => {
  // restic 0.16 (Ubuntu 24.04) ends with 3 for a file that was gone when it read it; the snapshot is saved.
  const gone = 'error: lstat /home/td-alice/.claude/todos/a1.json: no such file or directory\nerror: open /srv/taskdesk/data/tasks.json.tmp: no such file or directory\nWarning: at least one source file could not be read\n';
  const ok = runWithBackupResult(3, gone);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.lastOk, 'the backup counts as done (doctor-server.sh)');
  assert.ok(ok.forgot, 'old snapshots are still forgotten');
  assert.match(ok.stderr, /no such file or directory/); // restic's lines stay in the journal
  assert.match(ok.stderr, /files deleted while the backup ran were left out/);

  // A file restic could not read is missing from the snapshot: the run fails as before.
  for (const stderr of [`${gone}error: open /home/td-alice/notes.md: permission denied\n`, 'error: read /home/td-alice/big.iso: input/output error\n', 'Warning: at least one source file could not be read\n']) {
    const bad = runWithBackupResult(3, stderr);
    assert.equal(bad.status, 3, stderr);
    assert.ok(!bad.lastOk && !bad.forgot, stderr);
  }
  // No snapshot (restic's fatal error) still fails at once.
  const fatal = runWithBackupResult(1, 'Fatal: unable to open repository\n');
  assert.equal(fatal.status, 1);
  assert.ok(!fatal.lastOk && !fatal.forgot);
});
