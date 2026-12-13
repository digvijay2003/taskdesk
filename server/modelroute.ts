// Automatic model routing ("Automatic" in New tasks use and New task). It works the same on every subscription (Claude,
// ChatGPT through Codex, Google through Antigravity; fallback.ts): one small model call at the start of a task picks
// the strong or the fast model for it (Claude: Opus or Sonnet; others: their own most capable and default model), the
// subscription comes from the person's order or the one with the most room left, and a task on the fast model that
// gets stuck moves up to the strong one by itself for the rest of the task. A model the person picks by hand always
// wins and turns routing off for that task.
//
// Pure parts here (tested in modelroute.test.ts); the calls and the task updates are in runner.ts and tools.ts.

/** The provider and model id of "Automatic" on the wire (settings `use`, New task, POST /api/tasks). */
export const AUTO_PROVIDER = 'auto';
export const AUTO_MODEL = 'auto';
export const isAuto = (v: { provider?: unknown; model?: unknown } | null | undefined) => !!v && (v.provider === AUTO_PROVIDER || v.model === AUTO_MODEL);

/** A task's routing state (Task.route): `pending` until the start call picked; `up`: it moved up after getting stuck.
 *  `pick` names the tier with Claude's model names for stored tasks: `opus` = strong, `sonnet` = fast, on every provider. */
/** `turns`: turns done on Sonnet (the early check runs after EARLY_CHECK_TURN of them); `checked`: the early check ran. */
export type Route = { pick: 'pending' | 'opus' | 'sonnet'; reason?: string; up?: boolean; errors?: number; turns?: number; checked?: boolean };

/** How much Automatic leans to the strong model (Settings › Models, each person's own). Economy: one start call, doubt →
 *  fast. Balanced (default): two start calls, fast only when both agree, doubt → strong. Quality: every task on the strong
 *  model, no call. */
export type RouteMode = 'economy' | 'balanced' | 'quality';
export const ROUTE_MODES: RouteMode[] = ['economy', 'balanced', 'quality'];
export const routeModeOf = (v: unknown): RouteMode => (ROUTE_MODES.includes(v as RouteMode) ? (v as RouteMode) : 'balanced');
/** Start calls per mode (0: no call, the task stays on the strong model). */
export const routeCalls = (mode: RouteMode) => (mode === 'quality' ? 0 : mode === 'economy' ? 1 : 2);

/** The model a task starts on until the router picked: Opus, the fail-safe. */
export const ROUTE_START = 'opus';

export const routeSystem = `You pick the model for a coding agent's task: "strong" (the most capable model) or "fast" (a quicker, cheaper one). Reply with ONLY one JSON object: {"model":"strong"|"fast","reason":"<one short sentence, max 15 words>"}.
Pick "strong" when the agent must change or build something non-trivial: backend or server logic, security, auth, payments, secrets, databases and migrations, deploys or changes to production, architecture or work across many files or apps, long tasks with many steps, and every bug or "fix" whose cause is not obvious (crashes, races, state or sync mismatches, flaky behaviour).
Pick "fast" when the work is small or only reads: questions and lookups (also about production or a server, when nothing is changed), web research, price or product comparisons, reading and summarising mail, Slack, calls or documents, a small one-setting change on a computer, UI tweaks and styling, copy and text, docs, tests, simple well-described features with an obvious place in the code.
When still in doubt, pick "strong".`;

/** The start call's system text in a mode: Economy turns the doubt rule round. */
export const routeSystemFor = (mode: RouteMode) => (mode === 'economy' ? routeSystem.replace('When still in doubt, pick "strong".', 'When still in doubt, pick "fast": only clearly hard work gets "strong".') : routeSystem);

/** The question for the start call: the task text (cut) and its folder. */
export function routePrompt(t: { prompt: string; cwd: string; title?: string }): string {
  const text = t.prompt.length > 5000 ? `${t.prompt.slice(0, 5000)}\n…(cut)` : t.prompt;
  return `Working folder: ${t.cwd}\n\nTask:\n${text}\n\nWhich model? JSON only.`;
}

/** The small model's answer as a pick. Anything unclear is Opus (fail safe). */
export function parsePick(text: string): { model: 'opus' | 'sonnet'; reason: string } {
  const m = text.match(/\{[\s\S]*\}/);
  try {
    const o = JSON.parse(m ? m[0] : text) as { model?: unknown; reason?: unknown };
    const reason = typeof o.reason === 'string' ? o.reason.trim().replace(/\s+/g, ' ').slice(0, 160) : '';
    if (o.model === 'fast' || o.model === 'sonnet') return { model: 'sonnet', reason: reason || 'A simpler task.' };
    if (o.model === 'strong' || o.model === 'opus') return { model: 'opus', reason: reason || 'A harder task.' };
  } catch {
    // below
  }
  return { model: 'opus', reason: 'The router gave no clear answer, so the task runs on the strong model.' };
}

/** Two answers of the start call: Sonnet only when both say so (borderline tasks flip between runs; they get Opus). */
export function combinePicks(a: ReturnType<typeof parsePick>, b: ReturnType<typeof parsePick>): ReturnType<typeof parsePick> {
  if (a.model === 'sonnet' && b.model === 'sonnet') return a;
  return a.model === 'opus' ? a : b;
}

/** A parsed pick from an Economy call: no clear answer is Sonnet there (the doubt rule of that mode). */
export function parsePickIn(mode: RouteMode, text: string): ReturnType<typeof parsePick> {
  const p = parsePick(text);
  if (mode === 'economy' && p.model === 'opus' && !/"model"\s*:\s*"(opus|strong)"/.test(text)) return { model: 'sonnet', reason: 'The router gave no clear answer; Economy runs it on the fast model.' };
  return p;
}

/** Sonnet turns after which the early check looks at the task once more (is it bigger than it looked?). */
export const EARLY_CHECK_TURN = 2;

export const earlySystem = `A coding agent works on a task with a fast model. It has done a few turns. Decide if the task turned out bigger or harder than it looked and should move up to the strongest model for the rest. Reply with ONLY one JSON object: {"model":"strong"|"fast","reason":"<one short sentence, max 15 words>"}.
Pick "strong" when the work now clearly needs it: it changes backend or server logic, security, auth, payments, secrets, databases, deploys or production; it spans many files or apps; it hunts a bug whose cause is not obvious; or the agent struggles (wrong guesses, failed attempts, confusion, no progress).
Pick "fast" when the work stays small, reads or answers, or goes well. When in doubt, pick "fast": the task already passed the start check.`;

/** The early check's question: the task and the conversation so far (its newest part when long). */
export function earlyPrompt(t: { prompt: string; cwd: string }, transcript: string): string {
  const task = t.prompt.length > 3000 ? `${t.prompt.slice(0, 3000)}\n…(cut)` : t.prompt;
  const conv = transcript.length > 12000 ? `…(older part cut)\n${transcript.slice(-12000)}` : transcript;
  return `Working folder: ${t.cwd}\n\nTask:\n${task}\n\nConversation so far:\n${conv}\n\nMove up to the strong model? JSON only.`;
}

/** The early check's answer: Opus only when it says so clearly; anything else keeps Sonnet. */
export function parseEarly(text: string): { up: boolean; reason: string } {
  const m = text.match(/\{[\s\S]*\}/);
  try {
    const o = JSON.parse(m ? m[0] : text) as { model?: unknown; reason?: unknown };
    const reason = typeof o.reason === 'string' ? o.reason.trim().replace(/\s+/g, ' ').slice(0, 160) : '';
    if (o.model === 'strong' || o.model === 'opus') return { up: true, reason: reason || 'the task is bigger than it looked' };
  } catch {
    // below
  }
  return { up: false, reason: '' };
}

/** Whether a turn that just ended is the one after which the early check runs. */
export const earlyCheckDue = (route: Route | null | undefined, turnsAfter: number) => !!route && route.pick === 'sonnet' && !route.checked && turnsAfter >= EARLY_CHECK_TURN;

/** Claude Code's built-in Explore subagent runs on the main model ("inherit", 2.1.328), so an Opus task searched files
 *  with Opus. The same agent on Haiku: read-only search is what the small model does well, and it costs a fraction.
 *  Given as the SDK's `agents.Explore` (a session's own agents replace the built-in of that name). */
export const EXPLORE_AGENT = {
  description:
    'Fast agent for exploring codebases: find files by pattern, search code for keywords, answer questions about how the code works. Say how thorough it should be: "quick", "medium" or "very thorough". Read-only.',
  model: 'haiku',
  // Search is shallow work: low effort answers faster and thinks less (the caller still says how thorough).
  effort: 'low' as const,
  disallowedTools: ['Edit', 'Write', 'NotebookEdit', 'Agent', 'Task', 'ExitPlanMode'],
  prompt: `You are a file search specialist. You find files and code fast and explain what you found.
READ-ONLY: never create, change, move or delete files (no Write or Edit, no rm, mv, cp, mkdir, touch, no redirects or heredocs into files, no git add or commit, no installs). Use Bash only for read-only commands (ls, git status, git log, git diff, find, grep, cat, head, tail).
Use Glob for file patterns, Grep for contents, Read for known paths. Run several searches in parallel where you can. Match the thoroughness the caller asks for.
End with a clear report as a plain message: the files (with paths and line numbers) and what they show. Do not write files.`,
};

/** Explore on Haiku only in Economy mode; Balanced and Quality keep Claude Code's own Explore agent, as in a terminal
 *  session (a weak search summary can mislead the main agent without any sign). */
export const exploreOnHaiku = (providerKind: string, mode: RouteMode) => providerKind === 'claude' && mode === 'economy';

/** Economy only: general-purpose subagents on Sonnet (they ran on the task's Opus before). Balanced and Quality keep
 *  Claude Code's own general-purpose agent on the main model: quality first. */
export const ECONOMY_GENERAL_AGENT = {
  description: 'General-purpose agent for researching complex questions, searching for code, and executing multi-step tasks. Use it when a search or a piece of work needs several steps of its own.',
  model: 'sonnet',
  prompt: `You are an agent for a coding assistant. Do the task you are given completely, with the tools you have: search, read, run and change what the task needs. Do not stop halfway and do not ask questions back. Verify your work where it matters (run the tests or the command). End with a short, clear report: what you did, what you found (file paths with line numbers), and anything that is not done.`,
};

/** The session options per mode for a Claude task (main session):
 *  - effort: Quality runs at "high" (more checking of its own work); the other modes keep Claude Code's default.
 *  - agents: Economy only: Explore on Haiku and general-purpose on Sonnet.
 *  - fallbackModel: an Opus turn that gets "overloaded" goes on with Sonnet for that turn instead of failing.
 *  - advisorModel (setting): a routed Sonnet task in Balanced gets Opus as its advisor (Claude Code's advisor tool,
 *    experimental, Claude Code 2.1.333+): Sonnet asks Opus before it commits to an approach, on a repeating error and
 *    before it says it is done. Cheaper than the whole task on Opus; the cache of the main model stays warm. */
export function sessionOptions(providerKind: string, mode: RouteMode, model: string, routed = false): { effort?: 'high'; agents?: Record<string, typeof EXPLORE_AGENT | typeof ECONOMY_GENERAL_AGENT>; fallbackModel?: string; advisorModel?: string } {
  if (providerKind !== 'claude') return {};
  const agents: Record<string, typeof EXPLORE_AGENT | typeof ECONOMY_GENERAL_AGENT> = {};
  if (exploreOnHaiku(providerKind, mode)) agents.Explore = EXPLORE_AGENT;
  if (mode === 'economy') agents['general-purpose'] = ECONOMY_GENERAL_AGENT;
  return {
    ...(mode === 'quality' ? { effort: 'high' as const } : {}),
    ...(Object.keys(agents).length ? { agents } : {}),
    ...(/opus/i.test(model) ? { fallbackModel: 'sonnet' } : {}),
    ...(routed && mode === 'balanced' && /sonnet/i.test(model) ? { advisorModel: 'opus' } : {}),
  };
}

/** One line of the route log (<data>/route/YYYY-MM-DD.jsonl): every pick and move up, for the nightly retro. */
export type RouteLogRow = { at: number; task: string; owner?: string | null; event: 'pick' | 'up' | 'early-keep'; model: 'opus' | 'sonnet'; provider?: string; mode: RouteMode; reason: string; title?: string };

/** The person asks for the strong model in a message ("use opus", "use strong model", "switch to strong", "nimm Opus"). */
export function wantsOpus(text: string): boolean {
  return /\b(use|switch to|move to|go to|take|try|nimm|nutze|wechsel(?:e)? (?:zu|auf))\s+(?:the\s+)?(?:(claude\s+)?opus|strong(?:\s+model)?)\b/i.test(text) || /^\s*opus[.!]?\s*$/i.test(text);
}

/** Turn errors in a row after which a Sonnet task moves up to Opus. */
export const STUCK_ERRORS = 2;

/** Why a routed Sonnet task moves up to Opus now, or null. `errors`: turn errors in a row so far (this one counted). */
export function upgradeReason(route: Route | null | undefined, s: { personText?: string; errors?: number; stuck?: boolean }): string | null {
  if (!route || route.pick !== 'sonnet') return null;
  if (s.personText && wantsOpus(s.personText)) return 'you asked for Opus';
  if ((s.errors ?? 0) >= STUCK_ERRORS) return `${s.errors} errors in a row`;
  if (s.stuck) return 'the orchestrator saw it was stuck';
  return null;
}

/** The model of a scheduled run: the job's own, else Sonnet for fresh runs. Null: the task's model. A run in the task's
 *  own session keeps the task's model (also for a routed task on Opus): the prompt cache is per model, so Sonnet there
 *  would write the whole long session again, and the next Opus turn once more. A routed Sonnet task is on Sonnet anyway. */
export function runModelOf(job: { model?: string; fresh?: boolean }, _routed: boolean): string | null {
  if (job.model) return job.model;
  return job.fresh ? 'sonnet' : null;
}

/** The orchestrator's model: Sonnet on Claude (never the task's Opus or Fable). Other providers: the task's model. */
export const judgeModel = (kind: string, taskModel: string) => (kind === 'claude' ? 'sonnet' : taskModel);

/** How a model shows in an activity row: Claude's by name, others by id ('' = the provider's default model). */
export const modelWords = (model: string) => ({ opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5' })[model] ?? (model || 'default model');
/** The activity row of a pick: the subscription and its model. */
export const pickText = (provider: string, model: string, reason: string) => `Automatic: ${provider} · ${modelWords(model)} · ${reason.replace(/\.?$/, '.')}`;
export const upText = (provider: string, model: string, why: string) => `Automatic: moved up to ${provider} · ${modelWords(model)} · ${why.replace(/^./, (c) => c.toUpperCase()).replace(/\.?$/, '.')}`;
