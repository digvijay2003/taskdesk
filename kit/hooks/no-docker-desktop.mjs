#!/usr/bin/env node
// taskdesk no-docker-desktop: a PreToolUse hook for Bash that stops Claude from starting Docker Desktop.
// The team uses Colima. When `docker info` fails, agents tend to run `open -a Docker` or
// `docker desktop start`; Docker Desktop then grows a VM disk of many GB (Docker.raw) next to Colima's.
// Blocked, as a command (not as text inside grep or echo):
//   open -a Docker / open -a "Docker Desktop" / open /Applications/Docker.app / open -b com.docker.docker
//   docker desktop start|restart|enable, docker context use desktop-linux
//   brew services start|restart colima (Colima runs only while needed, never as a login service)
// A hit exits 2: the call does not run, and stderr tells Claude to use Colima. Everything else exits 0.
// Turned on by a profile that lists "no-docker-desktop" under "hooks" (profiles/team).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Start of a command: line start, after ; & | ( or a shell keyword, with an optional sudo/env/timeout/command prefix.
const AT = String.raw`(?:^|[;&|(\n]|\b(?:then|do|else)\s)\s*(?:(?:sudo|command|exec|nohup|env|timeout\s+\S+)\s+)*`
const RULES = [
  [new RegExp(AT + String.raw`open\s+(?:-\w+\s+)*-[a-zA-Z]*a\s+['"]?(?:\/Applications\/)?Docker(?:\.app|\s+Desktop)?['"]?(?=[\s;&|)]|$)`, 'i'), 'open -a Docker'],
  [new RegExp(AT + String.raw`open\s+(?:-\w+\s+)*['"]?\/Applications\/Docker\.app`, 'i'), 'open Docker.app'],
  [new RegExp(AT + String.raw`open\s+(?:-\w+\s+)*-b\s+['"]?com\.docker\.docker`, 'i'), 'open -b com.docker.docker'],
  [new RegExp(AT + String.raw`docker\s+desktop\s+(?:start|restart|enable)\b`, 'i'), 'docker desktop start'],
  [new RegExp(AT + String.raw`docker\s+context\s+use\s+['"]?desktop-linux\b`, 'i'), 'docker context use desktop-linux'],
  [new RegExp(AT + String.raw`brew\s+services\s+(?:start|restart|run)\s+colima\b`, 'i'), 'brew services start colima'],
]

/** The blocked commands found in one tool call, as short labels; empty when it may run. */
export function check(call) {
  if (call?.tool_name !== 'Bash') return []
  const cmd = String(call?.tool_input?.command ?? '')
  return RULES.filter(([re]) => re.test(cmd)).map(([, label]) => label)
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let call = {}
  try {
    call = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  } catch {
    process.exit(0)
  }
  const found = check(call)
  if (found.length) {
    process.stderr.write(
      `Blocked by taskdesk (no-docker-desktop): ${found.join(', ')}. ` +
        'The team uses Colima, not Docker Desktop. When docker cannot reach its daemon, run ' +
        '`colima status || colima start` (docker context "colima"), and `colima stop` when the work is done. ' +
        'No `brew services start colima`.\n',
    )
    process.exit(2)
  }
  process.exit(0)
}
