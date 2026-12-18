// The parts of a loop-engine turn (agentloop.ts) that know Dreamshift's providers: where to call (address, key, headers),
// the model's context window, tool names the API accepts, and the session's own prompt. Used by runLoopTurn in
// runner.ts. Tests: agentloop.test.ts.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KINDS, type Provider } from './providers.ts';
import { dayOf } from '../web/inboxcalendar.ts';

/** A function name chat completions accept (^[a-zA-Z0-9_-]{1,64}$) for an MCP tool, unique per server and tool. */
export function loopFunctionName(server: string, tool: string): string {
  const raw = `mcp__${server}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (raw.length <= 64) return raw;
  const hash = createHash('sha256').update(`${server}\0${tool}`).digest('hex').slice(0, 8);
  return `${raw.slice(0, 55)}_${hash}`;
}

/** Address and headers of a provider for the loop. OpenRouter and local servers take a bearer key; a custom
 *  (Anthropic-style) endpoint gets the key as x-api-key too. */
export function loopEndpoint(p: Provider, key: string | null): { baseUrl: string; apiKey: string | null; headers: Record<string, string> } {
  const baseUrl = (p.baseUrl ?? KINDS[p.kind].baseUrl ?? '').replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (p.kind === 'openrouter') Object.assign(headers, { 'HTTP-Referer': 'https://dreamshift.dev', 'X-Title': 'Dreamshift' });
  if (p.kind === 'anthropic' && key) headers['x-api-key'] = key;
  return { baseUrl, apiKey: key, headers };
}

/** Ollama's OpenAI endpoint takes no num_ctx per request: a model runs with the num_ctx of its Modelfile, else the
 *  server's default (OLLAMA_CONTEXT_LENGTH, often 4k-8k), never its trained length (model_info's context_length), and
 *  cuts a longer prompt silently. So: num_ctx from `/api/show`'s parameters, else OLLAMA_DEFAULT_WINDOW; never above the
 *  trained length. TASKDESK_LOOP_CONTEXT sets it for a server with a bigger default. */
export const OLLAMA_DEFAULT_WINDOW = 8192;
export function ollamaWindow(show: { model_info?: Record<string, unknown>; parameters?: string }): number {
  const trained = Object.entries(show.model_info ?? {}).find(([k]) => k.endsWith('.context_length'))?.[1];
  const set = Number(/(?:^|\n)\s*num_ctx\s+(\d+)/.exec(show.parameters ?? '')?.[1]);
  const n = set > 0 ? set : OLLAMA_DEFAULT_WINDOW;
  return typeof trained === 'number' && trained > 0 ? Math.min(n, trained) : n;
}

const WINDOW_TTL = 12 * 3_600_000;
/** Short cooldown after a failed lookup so a hanging endpoint does not add a 5-15 s timeout to every turn start,
 *  while an overestimated fallback (e.g. Ollama's 32k guess vs an 8k num_ctx) recovers quickly. */
const WINDOW_FAIL_TTL = 60_000;
const windows = new Map<string, { until: number; value: number }>();
/** Context windows of OpenRouter's models (its public list), kept for 12 h. */
let routerList: { at: number; list: Map<string, number> } | null = null;

/** Clear the in-memory window caches (for tests). */
export function _resetLoopWindowCache(): void {
  windows.clear();
  routerList = null;
}

/**
 * The model's context window in tokens: TASKDESK_LOOP_CONTEXT, else OpenRouter's model list, else what Ollama runs the
 * model with (ollamaWindow), else 32k for LM Studio and 128k for other endpoints.
 */
export async function loopWindow(p: Provider, model: string, key: string | null, f: typeof fetch = fetch): Promise<number> {
  const env = Number(process.env.TASKDESK_LOOP_CONTEXT);
  if (env > 0) return env;
  const id = `${p.id}\0${model}`;
  const now = Date.now();
  const hit = windows.get(id);
  if (hit && now < hit.until) return hit.value;
  let value = p.kind === 'ollama' || p.kind === 'lmstudio' ? 32_768 : 128_000;
  let ok = true;
  try {
    if (p.kind === 'openrouter') {
      if (!routerList || now - routerList.at >= WINDOW_TTL) {
        const r = await f('https://openrouter.ai/api/v1/models', { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(15_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json()) as { data?: { id: string; context_length?: number }[] };
        if (!Array.isArray(j.data)) throw new Error('missing model list');
        const list = new Map(j.data.filter((m) => (m.context_length ?? 0) > 0).map((m) => [m.id, m.context_length!]));
        if (!list.size) throw new Error('empty model list');
        routerList = { at: Date.now(), list };
      }
      value = routerList.list.get(model) ?? value;
    } else if (p.kind === 'ollama') {
      const r = await f(`${(p.baseUrl ?? KINDS.ollama.baseUrl)!.replace(/\/+$/, '')}/api/show`, { method: 'POST', body: JSON.stringify({ model }), signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as { model_info?: Record<string, unknown>; parameters?: string };
      value = ollamaWindow(j);
    }
  } catch {
    ok = false;
    if (p.kind === 'openrouter') value = routerList?.list.get(model) ?? value;
    /* the default (or a stale OpenRouter entry) */
  }
  windows.set(id, { until: Date.now() + (ok ? WINDOW_TTL : WINDOW_FAIL_TTL), value });
  return value;
}

/** The start of the loop's system prompt: what Claude Code's own prompt says for a Claude Code session. Today is the
 *  date where the person is (`tz`, their Settings `timeZone`), else this computer's own date, never the UTC date. */
export function loopIntro(cwd: string, person: string, tz?: string | null, now = Date.now()): string {
  const today = dayOf(now, tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  return `You are an autonomous agent that works for ${person} in Dreamshift, on this computer, in the folder ${cwd}. Work with the tools until the work is done: read before you change, change only what the work needs, check your work (run the tests or the command), then say in a few sentences what you did. Today is ${today}.\n`;
}

export const LOOP_NOTE = `
## In this session (Dreamshift agent loop)
Your own tools: Bash (a shell command in the chat's folder; each call is a new shell), Read, Write, Edit (exact text replacement; Read first), Glob, Grep, and TodoWrite (update the live step list next to the chat). The Dreamshift tools above are functions named mcp__taskdesk__<tool> (mcp__taskdesk__ask_user, mcp__taskdesk__report_done, …). The task's connectors are functions named mcp__<connector>__<tool>; when a connector's tools are not in your list, mcp__connectors__call_tool reaches them (\`server\`, \`tool\`, \`arguments\`; without \`tool\` it lists them). Skills, subagents and web search do not exist here: skip what you do not have and say so in your summary.
`;

/** At most this many characters of instructions files in the loop's system prompt (about 18k tokens): the person's
 *  own, then the project's. Claude Code loads them whole; a small model's window cannot. */
export const INSTRUCTIONS_MAX = { person: 24_000, project: 48_000 };

/** How many hops of imports Claude Code follows (a file, an import of it, … four deep). */
const IMPORT_HOPS = 4;

/**
 * A file with its `@path` imports, as Claude Code reads them: an `@` reference anywhere in the text (at the start or
 * after a space; `\ ` escapes a space in the path), relative to the file, `@~/…` in the home folder; none inside a code
 * span or a fenced code block, none in quotes, and only a file that exists. A line that is only an import is replaced by
 * the file; the files of imports inside a sentence ("See @README.md for …") follow the text. Up to IMPORT_HOPS deep.
 */
function withImports(file: string, depth = 0, seen = new Set<string>()): string {
  if (seen.has(file)) return '';
  seen.add(file);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
  if (depth >= IMPORT_HOPS) return text;
  // The imported file's text, or null when the reference is no file (a handle, a decorator, a path that is gone).
  const load = (ref: string): { p: string; inner: string } | null => {
    const raw = ref.replace(/\\ /g, ' ');
    if (/^["'`]/.test(raw)) return null;
    // "See @README.md." : the sentence's own punctuation is no part of the path, unless a file has that name.
    for (const r of new Set([raw, raw.replace(/[.,;:!?)\]]+$/, '')])) {
      if (!r) continue;
      const p = r.startsWith('~/') ? path.join(os.homedir(), r.slice(2)) : path.resolve(path.dirname(file), r);
      let isFile = false;
      try {
        isFile = fs.statSync(p).isFile();
      } catch {
        /* not there */
      }
      if (!isFile) continue;
      const inner = withImports(p, depth + 1, seen).trim();
      return inner ? { p, inner } : null;
    }
    return null;
  };
  const after: string[] = [];
  let fence: string | null = null;
  const lines = text.split('\n').map((line) => {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.slice(line.indexOf(f[1]) + f[1].length).trim()) fence = null;
      return line;
    }
    if (f) {
      fence = f[1];
      return line;
    }
    // Code spans become blanks of the same length, so an `@x` in backticks is no import and the places stay right.
    const masked = line.replace(/(`+)[\s\S]*?(?<!`)\1(?!`)/g, (m) => ' '.repeat(m.length));
    const refs = [...masked.matchAll(/(^|\s)@((?:\\ |[^\s\\])+)/g)].map((m) => m[2]);
    if (!refs.length) return line;
    // A line that is only one import: the file takes its place.
    if (refs.length === 1 && line.trim() === `@${refs[0]}`) {
      const got = load(refs[0]);
      return got ? `Contents of ${got.p}:\n\n${got.inner}\n` : line;
    }
    for (const ref of refs) {
      const got = load(ref);
      if (got) after.push(`Contents of ${got.p}:\n\n${got.inner}\n`);
    }
    return line;
  });
  return [lines.join('\n'), ...after].join('\n\n');
}

const capped = (file: string, text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max)}\n\n[Dreamshift: cut after ${max} of ${text.length} characters. Read ${file} for the rest when the task needs it.]`;

/**
 * The instructions Claude Code would load for a session in `cwd`: the person's `~/.claude/CLAUDE.md`, then each
 * CLAUDE.md and AGENTS.md from the repository's root (the folder with .git, at most up to the home folder) down to
 * `cwd`, with `@` imports, each part capped (INSTRUCTIONS_MAX). '' when there are none.
 */
export function loopInstructions(cwd: string, home = os.homedir()): string {
  const parts: string[] = [];
  for (const own of [path.join(home, '.taskdesk', 'AGENTS.md'), path.join(home, '.claude', 'CLAUDE.md')]) {
    const mine = withImports(own).trim();
    if (mine) {
      parts.push(`Contents of ${own} (the person's own instructions for all projects):\n\n${capped(own, mine, INSTRUCTIONS_MAX.person)}`);
      break;
    }
  }
  const dirs: string[] = [];
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    dirs.unshift(d);
    if (fs.existsSync(path.join(d, '.git')) || d === home || path.dirname(d) === d) break;
  }
  let left = INSTRUCTIONS_MAX.project;
  for (const d of dirs)
    for (const name of ['CLAUDE.md', 'AGENTS.md']) {
      const f = path.join(d, name);
      if (left <= 0 || !fs.existsSync(f)) continue;
      const text = withImports(f).trim();
      if (!text) continue;
      const shown = capped(f, text, left);
      left -= Math.min(text.length, left);
      parts.push(`Contents of ${f} (instructions for this project):\n\n${shown}`);
    }
  return parts.length ? `\n## Instructions files\nThese are the instructions of the person and the project. Follow them exactly; they override the defaults above.\n\n${parts.join('\n\n')}\n` : '';
}
