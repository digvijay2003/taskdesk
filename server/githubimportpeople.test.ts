// Shared-server GitHub import resolves every teammate's GitHub login before matching assignees, even when nobody has
// looked up that teammate's login since the service started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ghimport-'));
const data = path.join(dir, 'data');
const homes = path.join(dir, 'home');
const bin = path.join(dir, 'bin');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.mkdirSync(bin, { recursive: true });
for (const u of ['td-ann', 'td-bob', 'td-cara']) fs.mkdirSync(path.join(homes, u), { recursive: true });

process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = homes;
process.env.PATH = `${bin}:${process.env.PATH ?? ''}`;

fs.writeFileSync(path.join(dir, 'sudo'), '#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n', { mode: 0o755 });
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
export TEST_LINUX_USER="$2"
export PATH="${bin}:$PATH"
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done
shift
exec /bin/bash "$@"
`,
  { mode: 0o755 },
);

const issuesJson = [
  { number: 7, title: 'Fix billing', body: null, state: 'open', reason: null, labels: [], assignees: ['bob-gh'], due: null, url: 'https://github.com/acme/app/issues/7', created: '2026-12-01T10:00:00Z' },
  { number: 8, title: 'Fix login', body: null, state: 'open', reason: null, labels: [], assignees: ['ann-gh'], due: null, url: 'https://github.com/acme/app/issues/8', created: '2026-12-02T10:00:00Z' },
  { number: 9, title: 'External task', body: null, state: 'open', reason: null, labels: [], assignees: ['stranger-gh'], due: null, url: 'https://github.com/acme/app/issues/9', created: '2026-12-03T10:00:00Z' },
].map((x) => JSON.stringify(x)).join('\n');

fs.writeFileSync(
  path.join(bin, 'gh'),
  `#!/bin/bash
if [ "$1" = api ] && [ "$2" = user ]; then
  case "$TEST_LINUX_USER" in
    td-ann) echo "ann-gh"; exit 0 ;;
    td-bob) echo "bob-gh"; exit 0 ;;
    *) exit 1 ;;
  esac
fi
cat <<'EOF'
${issuesJson}
EOF
`,
  { mode: 0o755 },
);

process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');

const mkPerson = (id: string, name: string, admin = false) => ({
  id,
  name,
  logins: [`${id}@example.com`],
  linuxUser: `td-${id}`,
  admin,
  git: { name, email: `${id}@example.com` },
  gateway: { port: 1 },
  accountOrder: [],
  allowAgentWake: 'notify',
});
fs.writeFileSync(
  path.join(data, 'people.json'),
  JSON.stringify({ people: [mkPerson('ann', 'Ann', true), mkPerson('bob', 'Bob'), mkPerson('cara', 'Cara')] }),
);

const { importGithub } = await import('./issueimport.ts');
const { listIssues } = await import('./issues.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('shared server: GitHub import assigns issues to teammates whose login was not cached yet', async () => {
  const res = await importGithub('ann', ['acme/app']);
  assert.equal(res.added, 3);
  const byNum = new Map(listIssues('ann').issues.map((i) => [i.ext?.github, i]));

  const bobIssue = byNum.get('acme/app#7');
  assert.equal(bobIssue?.assignee, 'bob');
  assert.equal(bobIssue?.status, 'todo');

  const annIssue = byNum.get('acme/app#8');
  assert.equal(annIssue?.assignee, 'ann');
  assert.equal(annIssue?.status, 'todo');

  const unknownIssue = byNum.get('acme/app#9');
  assert.equal(unknownIssue?.assignee, null);
  assert.equal(unknownIssue?.status, 'backlog');
});
