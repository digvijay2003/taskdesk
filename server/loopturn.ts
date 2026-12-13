// The parts of a loop-engine turn (agentloop.ts) that know Taskdesk's providers: where to call (address, key, headers),
// the model's context window, tool names the API accepts, and the session's own prompt. Used by runLoopTurn in
// runner.ts. Tests: agentloop.test.ts.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KINDS, type Provider } from './providers.ts';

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
  if (p.kind === 'openrouter') Object.assign(headers, { 'HTTP-Referer': 'https://taskdesk.dev', 'X-Title': 'Taskdesk' });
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

const windows = new Map<string, { at: number; value: number }>();
/** Context windows of OpenRouter's models (its public list), kept for 12 h. */
let routerList: { at: number; list: Map<string, number> } | null = null;

/**
 * The model's context window in tokens: TASKDESK_LOOP_CONTEXT, else OpenRouter's model list, else what Ollama runs the
 * model with (ollamaWindow), else 32k for LM Studio and 128k for other endpoints.
 */
export async function loopWindow(p: Provider, model: string, key: string | null, f: typeof fetch = fetch): Promise<number> {
  const env = Number(process.env.TASKDESK_LOOP_CONTEXT);
  if (env > 0) return env;
  const id = `${p.id}\0${model}`;
  const hit = windows.get(id);
  if (hit && Date.now() - hit.at < 12 * 3_600_000) return hit.value;
  let value = p.kind === 'ollama' || p.kind === 'lmstudio' ? 32_768 : 128_000;
  try {
    if (p.kind === 'openrouter') {
      if (!routerList || Date.now() - routerList.at > 12 * 3_600_000) {
        const r = await f('https://openrouter.ai/api/v1/models', { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(15_000) });
        const j = (await r.json()) as { data?: { id: string; context_length?: number }[] };
        routerList = { at: Date.now(), list: new Map((j.data ?? []).filter((m) => (m.context_length ?? 0) > 0).map((m) => [m.id, m.context_length!])) };
      }
      value = routerList.list.get(model) ?? value;
    } else if (p.kind === 'ollama') {
      const r = await f(`${(p.baseUrl ?? KINDS.ollama.baseUrl)!.replace(/\/+$/, '')}/api/show`, { method: 'POST', body: JSON.stringify({ model }), signal: AbortSignal.timeout(5000) });
      const j = (await r.json()) as { model_info?: Record<string, unknown>; parameters?: string };
      value = ollamaWindow(j);
    }
  } catch {
    /* the default */
  }
  windows.set(id, { at: Date.now(), value });
  return value;
}

/** The start of the loop's system prompt: what Claude Code's own prompt says for a Claude Code session. */
export function loopIntro(cwd: string, person: string): string {
  return `You are an autonomous agent that works for ${person} in Taskdesk, on this computer, in the folder ${cwd}. Work with the tools until the task is done: read before you change, change only what the task needs, check your work (run the tests or the command), then say in a few sentences what you did. Today is ${new Date().toISOString().slice(0, 10)}.\n`;
}

export const LOOP_NOTE = `
## In this session (Taskdesk agent loop)
Your own tools: Bash (a shell command in the task folder; each call is a new shell), Read, Write, Edit (exact text replacement; Read first), Glob, Grep, and TodoWrite (update the live step list next to the chat). The Taskdesk tools above are functions named mcp__taskdesk__<tool> (mcp__taskdesk__ask_user, mcp__taskdesk__report_done, …). The task's connectors are functions named mcp__<connector>__<tool>; when a connector's tools are not in your list, mcp__connectors__call_tool reaches them (\`server\`, \`tool\`, \`arguments\`; without \`tool\` it lists them). Skills, subagents and web search do not exist here: skip what you do not have and say so in your summary.
`;

/** At most this many characters of instructions files in the loop's system prompt (about 18k tokens): the person's
 *  own, then the project's. Claude Code loads them whole; a small model's window cannot. */
export const INSTRUCTIONS_MAX = { person: 24_000, project: 48_000 };

/** A file with its `@path` imports (lines that are only `@/abs`, `@~/…` or `@relative`), as Claude Code reads them. */
function withImports(file: string, depth = 0, seen = new Set<string>()): string {
  if (seen.has(file)) return '';
  seen.add(file);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
  if (depth >= 4) return text;
  return text.replace(/^@(\S+)\s*$/gm, (line, ref: string) => {
    const p = ref.startsWith('~/') ? path.join(os.homedir(), ref.slice(2)) : path.resolve(path.dirname(file), ref);
    const inner = withImports(p, depth + 1, seen);
    return inner ? `Contents of ${p}:\n\n${inner.trim()}\n` : line;
  });
}

const capped = (file: string, text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max)}\n\n[Taskdesk: cut after ${max} of ${text.length} characters. Read ${file} for the rest when the task needs it.]`;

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
