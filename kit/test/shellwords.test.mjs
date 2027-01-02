// The one reading of a shell command line (lib/shellwords.mjs) for the hooks, the heavy-job rule and the server.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commands, gitCall } from '../lib/shellwords.mjs'

const argvs = line => commands(line).map(c => c.argv)

test('words: quotes and escapes resolved, separators apart, $(…) inside double quotes stays one word', () => {
  assert.deepEqual(argvs(`git commit -m "a; b && c" && echo 'x y'`), [['git', 'commit', '-m', 'a; b && c'], ['echo', 'x y']])
  assert.deepEqual(argvs('git reset --soft "$(git log --format="%H" -1)"').at(-1), ['git', 'reset', '--soft', '$(git log --format="%H" -1)'])
  assert.deepEqual(argvs('a\\ b|c'), [['a b'], ['c']])
})

test('a subshell and a command substitution are commands of their own', () => {
  assert.deepEqual(argvs('(cd /x && git reset --soft origin/master)'), [['cd', '/x'], ['git', 'reset', '--soft', 'origin/master']])
  assert.deepEqual(argvs('git reset --soft $(git merge-base HEAD origin/master)'), [['git', 'merge-base', 'HEAD', 'origin/master'], ['git', 'reset', '--soft', '$(git merge-base HEAD origin/master)']])
  assert.deepEqual(argvs('a;\nb'), [['a'], ['b']])
})

test('a command line is split outside quotes, each command with the folder it runs in', () => {
  const read = line => commands(line, { cwd: '/s', home: '/home/alice' }).map(c => [c.dir, ...c.argv])
  assert.deepEqual(read('cd "my app" && FOO=1 sudo -u bob /usr/bin/git commit -qm "a; b && c" 2>&1 | tail -3 # don\'t'), [
    ['/s', 'cd', 'my app'],
    ['/s/my app', 'git', 'commit', '-qm', 'a; b && c'],
    ['/s/my app', 'tail', '-3'],
  ])
  // A subshell's cd ends with it; a folder only the shell knows is null.
  assert.deepEqual(read('(cd ~/a; x); y; cd "$D" && z').map(([dir, w]) => [dir, w]), [['/s', 'cd'], ['/home/alice/a', 'x'], ['/s', 'y'], ['/s', 'cd'], [null, 'z']])
  // Commands in $(…) and bash -c count; a heredoc's text does not.
  assert.deepEqual(read(`T=$(x) bash -c 'cd b && y'\ncat <<'E'\ndon't z\nE\nw`).map(([dir, w]) => [dir, w]), [['/s', 'x'], ['/s', 'bash'], ['/s', 'cd'], ['/s/b', 'y'], ['/s', 'cat'], ['/s', 'w']])
})

test('gitCall: -C against the command folder, -c and flags taken off, other commands null', () => {
  assert.deepEqual(gitCall({ argv: ['git', '-C', 'sub', '-c', 'a=b', '--no-pager', 'reset', '--soft', 'x'], dir: '/w' }), { sub: 'reset', args: ['--soft', 'x'], dir: '/w/sub' })
  assert.equal(gitCall({ argv: ['gh', 'pr', 'create'], dir: '/w' }), null)
})

test('cd options, attached -C<dir>, and separate-value git options still resolve folder and subcommand', () => {
  assert.equal(commands('cd -- sub && git status', { cwd: '/w' })[1].dir, '/w/sub')
  assert.equal(commands('cd -P sub && git status', { cwd: '/w' })[1].dir, '/w/sub')
  assert.deepEqual(gitCall({ argv: ['git', '-Csub', 'reset', '--soft', 'x'], dir: '/w' }), { sub: 'reset', args: ['--soft', 'x'], dir: '/w/sub' })
  assert.deepEqual(gitCall({ argv: ['git', '--git-dir', '/r/.git', '--work-tree', '/r', 'reset', '--soft', 'x'], dir: '/w' }), { sub: 'reset', args: ['--soft', 'x'], dir: '/w' })
})
