// The one reading of a shell command line (lib/shellcmd.mjs) for the hooks, the heavy-job rule and the server.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commands, gitCall } from '../lib/shellcmd.mjs'

test('a command line is split outside quotes, each command with the folder it runs in', () => {
  const read = line => commands(line, { cwd: '/s', home: '/home/alice' }).map(c => [c.dir, ...c.run])
  assert.deepEqual(read('cd "my app" && sudo -u bob /usr/bin/git commit -qm "a; b && c" 2>&1 | tail -3 # don\'t'), [
    ['/s', 'cd', 'my app'],
    ['/s/my app', 'git', 'commit', '-qm', 'a; b && c'],
    ['/s/my app', 'tail', '-3'],
  ])
  // A subshell's cd ends with it; a folder only the shell knows is null.
  assert.deepEqual(read('(cd ~/a; x); y; cd "$D" && z').map(([dir, w]) => [dir, w]), [['/s', 'cd'], ['/home/alice/a', 'x'], ['/s', 'y'], ['/s', 'cd'], [null, 'z']])
  // Commands in $(…) and bash -c count; a heredoc's text does not.
  assert.deepEqual(read(`T=$(x) bash -c 'cd b && y'\ncat <<'E'\ndon't z\nE\nw`).map(([dir, w]) => [dir, w]), [['/s', 'x'], ['/s', 'bash'], ['/s', 'cd'], ['/s/b', 'y'], ['/s', 'cat'], ['/s', 'w']])
  assert.equal(gitCall(commands('cd a && git -c k=v -C ../b push', { cwd: '/s' })[1]).dir, '/s/b')
})
