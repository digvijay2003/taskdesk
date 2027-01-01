// The PreToolUse hooks Claude Code runs, for the other engines (shared by server/loophooks.ts, the agent loop's guard,
// and kit/hooks/engine-guard.mjs, the hook Codex runs): the person's and the project's command hooks, Claude Code's
// matcher rules, and one hook's run with its answer. Plain Node, no dependencies.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import dreamshiftPaths from './dreamshift-paths.cjs'
import { OWN_FILE_MAX, readJsonFile, REPO_FILE_MAX } from './safefile.mjs'
import { signalGroup } from './endprocess.cjs'

/** The PreToolUse command hooks to run in `cwd`: the person's settings, then the project's (from `cwd` up to the
 *  repository root: .taskdesk/ and .claude/ settings.json + settings.local.json); a hook found twice runs once. */
export function preToolHooks(cwd, home = os.homedir()) {
  const own = [path.join(dreamshiftPaths.homeDataDir(home), 'settings.json'), path.join(home, '.claude', 'settings.json')];
  const files = [...own];
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    if (d !== home) {
      files.push(
        path.join(d, '.taskdesk', 'settings.json'),
        path.join(d, '.taskdesk', 'settings.local.json'),
        path.join(d, '.claude', 'settings.json'),
        path.join(d, '.claude', 'settings.local.json'),
      );
    }
    if (fs.existsSync(path.join(d, '.git')) || d === home || path.dirname(d) === d) break;
  }
  const out = [];
  const seen = new Set();
  for (const f of files) {
    // Never blocking on a named pipe (this runs in the service for the agent loop's guard), never reading a device; a
    // project's settings are the repository's, up to REPO_FILE_MAX, the person's own up to OWN_FILE_MAX. A file that is
    // there but cannot be read or is not JSON runs no hooks, as Claude Code skips a broken settings file and a hook
    // that fails lets the call run (runHook), but never without a trace: readJsonFile logs it.
    const s = readJsonFile(f, own.includes(f) ? OWN_FILE_MAX : REPO_FILE_MAX);
    if (!s || typeof s !== 'object') continue;
    for (const m of s.hooks?.PreToolUse ?? [])
      for (const h of m.hooks ?? []) {
        if ((h.type ?? 'command') !== 'command' || !h.command) continue;
        const key = `${m.matcher ?? ''}\0${h.command}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // Claude Code's default: a command hook may run 600 s (a test gate before a commit takes minutes).
        out.push({ matcher: m.matcher, command: h.command, timeoutMs: Math.min(Math.max((h.timeout ?? 600) * 1000, 1000), 600_000), source: f });
      }
  }
  return out;
}

/** Claude Code's matcher ("Matcher patterns" in its hooks reference): empty or `*` matches every tool; only letters,
 *  digits, `_`, `-`, spaces, `,` and `|` is a tool name or a list of them (`Edit|Write`, `Edit, Write`); anything else
 *  is a regular expression tested anywhere in the name (`^mcp__github`; `Edit.*` matches NotebookEdit too). */
export function matches(matcher, tool) {
  if (!matcher || matcher === '*') return true;
  if (/^[\w ,|-]+$/.test(matcher)) return matcher.split(/[|,]/).some((name) => name.trim() === tool);
  try {
    return new RegExp(matcher).test(tool);
  } catch {
    return matcher === tool;
  }
}

/** Unwraps a `connectors.call_tool` invocation (server/enginemcp.ts) into the target MCP tool call it forwards to, or
 *  null when listing tools. Only an object counts as `arguments`: enginemcp.ts refuses to send anything else. */
export function unwrapCallTool(tool, input) {
  if (tool !== 'mcp__connectors__call_tool' && tool !== 'call_tool') return null;
  const server = typeof input.server === 'string' ? input.server : '';
  const target = typeof input.tool === 'string' ? input.tool : '';
  if (!server || !target) return null;
  const raw = input.arguments;
  return { tool: `mcp__${server}__${target}`, input: raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {} };
}

/** After the hook's own process exits, how long its pipes may still drain (as agentloop.ts DRAIN_MS). */
const DRAIN_MS = 200

/** Lets go of a finished hook's output, so a background child it left never keeps this process waiting. */
function releasePipes(child) {
  for (const p of [child.stdout, child.stderr]) {
    p?.removeAllListeners('data').resume()
    p?.unref?.()
  }
  child.unref()
}

/** Runs one hook command: why it refuses the call (`block`), the input it changed (`input`, Claude Code's
 *  `hookSpecificOutput.updatedInput`), or null. A hook that fails otherwise (exit 1, a timeout) lets the call run, as
 *  in Claude Code. The timeout and Stop end its whole process group (its tree on Windows, signalGroup): a child it started (the test run of a gate)
 *  would else keep the pipes open and the guard waiting. */
export function runHook(h, payload, o) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    const child = spawn('bash', ['-c', h.command], { cwd: o.cwd, env: { ...(o.env ?? process.env), CLAUDE_PROJECT_DIR: o.cwd }, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const stop = () => signalGroup(child, 'SIGKILL');
    const timer = setTimeout(stop, h.timeoutMs);
    let drain;
    let settled = false;
    o.signal?.addEventListener('abort', stop, { once: true });
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
    child.on('error', () => done(null));
    // 'close' waits for the pipes too, which a background child (`server &`) may hold for ever: else 'exit' plus the drain.
    child.on('close', finish);
    child.on('exit', (code) => {
      clearTimeout(timer);
      drain = setTimeout(() => finish(code), DRAIN_MS);
    });
    function finish(code) {
      if (settled) return;
      if (code === 2) return done({ block: err.trim() || out.trim() || 'Blocked by a hook.' });
      if (code === 0) {
        try {
          const j = JSON.parse(out);
          const d = j.hookSpecificOutput?.permissionDecision;
          const why = j.hookSpecificOutput?.permissionDecisionReason;
          if (d === 'deny') return done({ block: why || 'Blocked by a hook.' });
          // "ask"/"defer": nobody can answer in the middle of a loop turn, so the call is refused like "deny".
          if (d === 'ask' || d === 'defer') return done({ block: `Refused: a hook wants the person's OK first${why ? ` (${why})` : ''}, and nobody can answer during this turn. Ask the person in your reply instead.` });
          if (j.decision === 'block') return done({ block: j.reason || 'Blocked by a hook.' });
          // The hook rewrote the call (a wrapper around a command, a path made safe): it runs as the hook says.
          const u = j.hookSpecificOutput?.updatedInput;
          if (u && typeof u === 'object' && !Array.isArray(u)) return done({ input: u });
        } catch {
          /* plain output */
        }
      }
      done(null);
    }
    function done(v) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(drain);
      o.signal?.removeEventListener('abort', stop);
      releasePipes(child);
      resolve(v);
    }
  });
}

