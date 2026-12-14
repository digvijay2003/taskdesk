// The PreToolUse hooks of a loop session (agentloop.ts `guard`): the checks Claude Code runs before a tool call, for
// the loop's own tool calls. Claude Code runs the command hooks of the person's and the project's settings (the kit's
// no-ai-attribution, pinned-installs, merge-needs-green, private-scan, … from `taskdesk setup`); the loop runs the
// same commands the same way: the call as JSON on stdin, exit 2 (or a JSON "deny"/"block" answer) refuses it with the
// hook's text. On top, a Bot's level is always checked in process (`levelBlock`, the rule merge-needs-green runs as a
// hook), so a Bot below level 2 or 3 never merges or deploys, also without the team profile. And on a server the
// heavy-job slots wrap a heavy Bash command (heavy.ts), as for Claude Code. Tests: agentloop.test.ts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { levelBlock } from '../kit/hooks/merge-needs-green.mjs';

export type HookEntry = { matcher?: string; command: string; timeoutMs: number; source: string };
export type GuardAnswer = { block?: string; input?: Record<string, unknown> } | null;

type SettingsHooks = { hooks?: Record<string, { matcher?: string; hooks?: { type?: string; command?: string; timeout?: number }[] }[]> };

/** The PreToolUse command hooks to run in `cwd`: the person's settings, then the project's (from the
 *  repository root up to `cwd`: .taskdesk/settings.json and .claude/settings.json + settings.local.json). */
export function preToolHooks(cwd: string, home = os.homedir()): HookEntry[] {
  const files = [path.join(home, '.taskdesk', 'settings.json'), path.join(home, '.claude', 'settings.json')];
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
  const out: HookEntry[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    let s: SettingsHooks;
    try {
      s = JSON.parse(fs.readFileSync(f, 'utf8')) as SettingsHooks;
    } catch {
      continue;
    }
    for (const m of s.hooks?.PreToolUse ?? [])
      for (const h of m.hooks ?? []) {
        if ((h.type ?? 'command') !== 'command' || !h.command) continue;
        const key = `${m.matcher ?? ''}\0${h.command}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ matcher: m.matcher, command: h.command, timeoutMs: Math.min(Math.max((h.timeout ?? 60) * 1000, 1000), 600_000), source: f });
      }
  }
  return out;
}

/** Claude Code's matcher: empty or `*` matches every tool, else a regular expression on the whole tool name. */
export function matches(matcher: string | undefined, tool: string): boolean {
  if (!matcher || matcher === '*') return true;
  try {
    return new RegExp(`^(?:${matcher})$`).test(tool);
  } catch {
    return matcher === tool;
  }
}

/** Runs one hook command: why it refuses the call, or null. A hook that fails otherwise (exit 1, a timeout) lets the
 *  call run, as in Claude Code. */
export function runHook(h: HookEntry, payload: Record<string, unknown>, o: { cwd: string; env?: Record<string, string>; signal?: AbortSignal }): Promise<string | null> {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    const child = spawn('bash', ['-c', h.command], { cwd: o.cwd, env: { ...(o.env ?? (process.env as Record<string, string>)), CLAUDE_PROJECT_DIR: o.cwd }, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), h.timeoutMs);
    const stop = () => child.kill('SIGKILL');
    o.signal?.addEventListener('abort', stop, { once: true });
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
    child.on('error', () => done(null));
    child.on('close', (code) => {
      if (code === 2) return done(err.trim() || out.trim() || 'Blocked by a hook.');
      if (code === 0) {
        try {
          const j = JSON.parse(out) as { decision?: string; reason?: string; hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };
          if (j.hookSpecificOutput?.permissionDecision === 'deny') return done(j.hookSpecificOutput.permissionDecisionReason || 'Blocked by a hook.');
          if (j.decision === 'block') return done(j.reason || 'Blocked by a hook.');
        } catch {
          /* plain output */
        }
      }
      done(null);
    });
    function done(v: string | null) {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', stop);
      resolve(v);
    }
  });
}

/** Unwraps a `connectors.call_tool` invocation into the target MCP tool call it forwards to, or null when listing tools. */
export function unwrapCallTool(tool: string, input: Record<string, unknown>): { tool: string; input: Record<string, unknown> } | null {
  if (tool !== 'mcp__connectors__call_tool' && tool !== 'call_tool') return null;
  const server = typeof input.server === 'string' ? input.server : '';
  const target = typeof input.tool === 'string' ? input.tool : '';
  if (!server || !target) return null;
  const raw = input.arguments;
  const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return { tool: `mcp__${server}__${target}`, input: args };
}

/**
 * The loop's guard for one session: before each tool call, the Bot level, then every matching hook (in order; the
 * first refusal wins), then `rewrite` (the heavy-job slots) for what may run. `tool` is the name Claude Code would
 * see (Bash, Edit, mcp__server__tool).
 */
export function loopGuard(o: { cwd: string; env: Record<string, string>; sessionId: string; botLevel?: string; hooks?: HookEntry[]; rewrite?: (tool: string, input: Record<string, unknown>) => Record<string, unknown> | null; signal?: AbortSignal }) {
  const hooks = o.hooks ?? preToolHooks(o.cwd);
  const check = async (tool: string, input: Record<string, unknown>): Promise<string | null> => {
    const call = { tool_name: tool, tool_input: input, cwd: o.cwd };
    const level = levelBlock(call, o.botLevel ?? '');
    if (level) return `Blocked by taskdesk (merge-needs-green): ${level}`;
    for (const h of hooks) {
      if (!matches(h.matcher, tool)) continue;
      const why = await runHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input }, o);
      if (why) return why;
    }
    return null;
  };
  return async (tool: string, input: Record<string, unknown>): Promise<GuardAnswer> => {
    const outer = await check(tool, input);
    if (outer) return { block: outer };
    // `connectors.call_tool` forwards to any connector tool (`enginemcp.ts`): evaluate the unwrapped target tool call
    // too so a Bot cannot bypass `levelBlock` or PreToolUse hooks through the wrapper.
    const inner = unwrapCallTool(tool, input);
    if (inner) {
      const why = await check(inner.tool, inner.input);
      if (why) return { block: why };
    }
    const next = o.rewrite?.(tool, input);
    return next ? { input: next } : null;
  };
}
