// What an engine session is doing right now, from the engine's own structured signals (pure, tested in
// sessionstate.test.ts). The runner asks this instead of guessing from flags and error words: whether a message can be
// steered into the running turn now, must wait for an answer of ours first, or goes to the next turn.
//
// One small model for every engine; each engine's edge feeds it (`SessionState.on`):
// - ACP / Antigravity (antigravity.ts `Acp`): a `session/prompt` sent and answered, the agent's own requests
//   (`session/request_permission`, `elicitation/create`, …) open until Dreamshift answered them, `session/cancel`, the
//   process's exit. agy takes no new prompt while one of its requests waits for our answer.
// - Codex app-server (codexturn.ts, `codexSessionEvents`): `turn/started`, `turn/completed`, `thread/status/changed`
//   with its active flags, the server's approval and input requests, and a `turn/steer` refused as
//   `activeTurnNotSteerable` (a review or compact turn).
// - Claude Agent SDK (runner.ts readSession, `claudeSessionEvents`): `session_state_changed` (when the CLI sends it), the
//   turn's messages and its result, the compaction status and boundary.
// - Dreamshift's own loop (runner.ts runLoopTurn): the turn's start and end.
// A state lives in memory on the live `Run` (one per engine process): after a restart the reattach paths start a new one.

/** What the engine waits for Dreamshift to answer: a permission for a tool call, or a question (an elicitation). */
export type AskKind = 'permission' | 'question';

/** The engine's own phase, apart from the requests it waits on. */
export type Phase = 'idle' | 'prompting' | 'compacting' | 'cancelling' | 'ended';

export type Session = {
  phase: Phase;
  /** The engine's requests Dreamshift has not answered yet, by their id. */
  asks: ReadonlyMap<string | number, AskKind>;
  /** The running turn takes a steer (false: a review or compaction turn, or the engine said it is not steerable). */
  steerable: boolean;
};

export type SessionStateName = 'idle' | 'prompting' | 'awaitingPermission' | 'awaitingQuestion' | 'compacting' | 'cancelling' | 'ended';

export type SessionEvent =
  /** A prompt went in, or the engine says its turn runs. */
  | { type: 'prompt' }
  /** The engine compacts the conversation (a turn of its own, or in the middle of one). */
  | { type: 'compact' }
  /** The compaction ended; the turn goes on. */
  | { type: 'compacted' }
  /** The engine asks Dreamshift something and waits for the answer. */
  | { type: 'ask'; id: string | number; kind: AskKind }
  | { type: 'answered'; id: string | number }
  /** The running turn takes no steer (Codex `activeTurnNotSteerable`). */
  | { type: 'notSteerable' }
  /** The turn ended (its prompt answered, `turn/completed`, a result). */
  | { type: 'turnEnd' }
  /** Dreamshift asked the engine to stop the turn. */
  | { type: 'cancel' }
  /** The engine process ended. */
  | { type: 'exit' };

export const initialSession = (): Session => ({ phase: 'idle', asks: new Map(), steerable: true });

const NO_ASKS: ReadonlyMap<string | number, AskKind> = new Map();

/** The phases each event may move from, and where to. An event outside its table changes nothing (an answer after
 *  the process ended, a second cancel). `ended` is final: a new process has a new state. */
const MOVES: Partial<Record<SessionEvent['type'], Partial<Record<Phase, Phase>>>> = {
  prompt: { idle: 'prompting', prompting: 'prompting', compacting: 'compacting', cancelling: 'cancelling' },
  compact: { idle: 'compacting', prompting: 'compacting', compacting: 'compacting' },
  compacted: { compacting: 'prompting' },
  turnEnd: { prompting: 'idle', compacting: 'idle', cancelling: 'idle', idle: 'idle' },
  cancel: { prompting: 'cancelling', compacting: 'cancelling', cancelling: 'cancelling' },
};

/** The state after `e` (pure). */
export function nextSession(s: Session, e: SessionEvent): Session {
  if (s.phase === 'ended') return s;
  switch (e.type) {
    case 'exit':
      return { phase: 'ended', asks: NO_ASKS, steerable: false };
    case 'ask': {
      const asks = new Map(s.asks);
      asks.set(e.id, e.kind);
      return { ...s, asks };
    }
    case 'answered': {
      if (!s.asks.has(e.id)) return s;
      const asks = new Map(s.asks);
      asks.delete(e.id);
      return { ...s, asks };
    }
    case 'notSteerable':
      return s.phase === 'prompting' || s.phase === 'compacting' ? { ...s, steerable: false } : s;
    default: {
      const to = MOVES[e.type]?.[s.phase];
      if (!to) return s;
      // A turn that ended leaves nothing open: an unanswered request died with it, the next turn may be steerable again.
      if (e.type === 'turnEnd') return { phase: to, asks: NO_ASKS, steerable: true };
      // A new turn starts steerable; a steer into the running one changes nothing.
      if (e.type === 'prompt' && s.phase === 'idle') return { ...s, phase: to, steerable: true };
      return to === s.phase ? s : { ...s, phase: to };
    }
  }
}

/** The one name of the state (pure): the engine's own end or stop first, then what it waits on, then its phase. */
export function stateOf(s: Session): SessionStateName {
  if (s.phase === 'ended' || s.phase === 'cancelling') return s.phase;
  const kinds = [...s.asks.values()];
  if (kinds.includes('permission')) return 'awaitingPermission';
  if (kinds.length) return 'awaitingQuestion';
  return s.phase;
}

/** A message can be steered into the running turn now. */
export const canSteer = (s: Session): boolean => stateOf(s) === 'prompting' && s.steerable;

/**
 * Where a message for a running session goes (pure): `steer` into the turn now; `hold` until the engine got our answer
 * to its request (agy refuses a prompt meanwhile), then steer; `next-turn` when this turn takes none (not steerable,
 * compacting, stopping, ended, or no turn runs).
 */
export function steerDecision(s: Session): 'steer' | 'hold' | 'next-turn' {
  if (canSteer(s)) return 'steer';
  return s.phase === 'prompting' && s.steerable && s.asks.size ? 'hold' : 'next-turn';
}

/** No turn runs: a new prompt starts one. */
export const canSendPrompt = (s: Session): boolean => stateOf(s) === 'idle';

/** A turn runs that a cancel can stop (also while it waits for an answer of ours). */
export const canCancel = (s: Session): boolean => s.phase === 'prompting' || s.phase === 'compacting';

/** The live state of one engine process: the events in, listeners told after each change. */
export class SessionState {
  private s: Session = initialSession();
  private listeners = new Set<(s: Session) => void>();

  get now(): Session {
    return this.s;
  }
  get state(): SessionStateName {
    return stateOf(this.s);
  }

  on(e: SessionEvent) {
    const was = this.s;
    this.s = nextSession(was, e);
    if (this.s !== was) for (const l of [...this.listeners]) l(this.s);
  }

  /** Calls `l` after every change; returns the call that stops it. */
  subscribe(l: (s: Session) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

// ---- Adapters: an engine's structured messages as events (pure)

/** An ACP agent's request to the client: a permission for a tool call, or else something the agent waits on as a
 *  question (`elicitation/create`, `session/elicitation`, any other request; agy takes no prompt while one is open). */
export const acpAskKind = (method: string): AskKind => (method === 'session/request_permission' ? 'permission' : 'question');

/** Codex app-server requests that ask for an approval, and those that ask the person for input. Others (a token
 *  refresh, an attestation, a dynamic tool call) are no question to the person. */
const CODEX_APPROVALS = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval', 'applyPatchApproval', 'execCommandApproval']);
const CODEX_QUESTIONS = new Set(['item/tool/requestUserInput', 'mcpServer/elicitation/request']);

type Rpc = { id?: number | string; method?: string; params?: Record<string, unknown> };

/**
 * One message of Codex's app-server as events (pure). `thread/status/changed` says the whole state at once: `active`
 * with its flags (`waitingOnApproval`, `waitingOnUserInput`), `idle`, `systemError`. A request of the server opens an
 * ask under its id; Dreamshift's answer closes it (`{ type: 'answered' }`, fed by the caller).
 */
export function codexSessionEvents(m: Rpc, threadId?: string | null): SessionEvent[] {
  const p = m.params ?? {};
  if (threadId && typeof p.threadId === 'string' && p.threadId !== threadId) return [];
  if (m.method && m.id !== undefined) {
    const kind: AskKind | null = CODEX_APPROVALS.has(m.method) ? 'permission' : CODEX_QUESTIONS.has(m.method) ? 'question' : null;
    return kind ? [{ type: 'ask', id: `codex-${m.id}`, kind }] : [];
  }
  switch (m.method) {
    case 'turn/started':
      return [{ type: 'prompt' }];
    case 'turn/completed':
      return [{ type: 'turnEnd' }];
    case 'thread/status/changed': {
      const st = (p.status ?? {}) as { type?: unknown; activeFlags?: unknown };
      if (st.type === 'idle' || st.type === 'systemError') return [{ type: 'turnEnd' }];
      if (st.type !== 'active') return [];
      const flags = Array.isArray(st.activeFlags) ? st.activeFlags : [];
      // The flags carry no request id: one ask per kind, closed when the flag goes.
      return [
        { type: 'prompt' },
        flags.includes('waitingOnApproval') ? { type: 'ask', id: 'codex-approval', kind: 'permission' } : { type: 'answered', id: 'codex-approval' },
        flags.includes('waitingOnUserInput') ? { type: 'ask', id: 'codex-input', kind: 'question' } : { type: 'answered', id: 'codex-input' },
      ];
    }
    default:
      return [];
  }
}

type ClaudeMsg = { type?: string; subtype?: string; state?: unknown; status?: unknown };

/**
 * One message of the Claude Agent SDK as events (pure). `session_state_changed` (`idle` | `running` |
 * `requires_action`; the CLI sends it only with CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS) says it directly; else the turn's
 * own messages do: an assistant message or a streamed piece means it runs, a result that it ended. A compaction shows as
 * the status `compacting` and ends with its boundary.
 */
export function claudeSessionEvents(m: ClaudeMsg): SessionEvent[] {
  if (m.type === 'assistant' || m.type === 'stream_event') return [{ type: 'prompt' }];
  if (m.type === 'result') return [{ type: 'turnEnd' }];
  if (m.type !== 'system') return [];
  if (m.subtype === 'session_state_changed') {
    if (m.state === 'idle') return [{ type: 'turnEnd' }];
    if (m.state === 'running') return [{ type: 'prompt' }, { type: 'answered', id: 'claude-action' }];
    if (m.state === 'requires_action') return [{ type: 'prompt' }, { type: 'ask', id: 'claude-action', kind: 'permission' }];
    return [];
  }
  if (m.subtype === 'status') return m.status === 'compacting' ? [{ type: 'compact' }] : [{ type: 'compacted' }];
  if (m.subtype === 'compact_boundary') return [{ type: 'compacted' }];
  return [];
}
