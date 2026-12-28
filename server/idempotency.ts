// Sends the phone apps may repeat (docs/mesh.md, "Requests and the connection"): a phone that lost the answer to a
// send (a new task, a reply, an action) on a network switch or while the Dreamshift network's node starts again sends
// the same request once more with the same `Idempotency-Key`. The first request's answer is kept for a while and the
// repeat gets that answer instead of doing the thing a second time (a second task, the reply twice). A repeat that comes
// while the first still runs waits for it.
//
// Kept in memory only: a repeat comes within seconds or minutes, and a restart between the two is rare; a new task's
// own id (routes/tasks.ts, "the same id again is the same request") still covers that case for new tasks.
import crypto from 'node:crypto';
import type http from 'node:http';

/** Set on every answer of the phone listener: this server dedups sends with an Idempotency-Key. */
export const IDEMPOTENT_SERVER_HEADER = 'x-taskdesk-idempotent';
/** The header the apps send (the name of the IETF draft). */
export const IDEMPOTENCY_HEADER = 'idempotency-key';
/**
 * How long an answer is kept. The apps reuse a reply's key for at most 10 minutes (SendKeys); a new task's key
 * (`new-task:<id>`) and a voice recording's (`voice:<id>`) can come back later from the outbox. After this a repeat
 * runs again: a new task is still the same task (its id, routes/tasks.ts), a recording is saved a second time (an
 * unused copy: only the id the app got is sent with the message).
 */
export const KEEP_MS = 15 * 60_000;
/** At most this many answers are kept (the oldest go first)… */
export const MAX_KEPT = 2000;
/** …and at most this many bytes of them. */
export const MAX_BYTES = 32 * 1024 * 1024;
/** Bigger answers are not kept (a repeat then runs again). The answers of sends are small JSON. */
export const MAX_BODY = 512 * 1024;
/** How long a handler that returned may still take to end its answer before the request counts as unanswered. */
const END_GRACE_MS = 120_000;

type Answer = { status: number; headers: Record<string, string>; body: Buffer };
type Entry = { at: number; answer?: Answer; body?: string; waiting: Promise<Answer | null> };

const kept = new Map<string, Entry>();
let bytes = 0;

/** Bytes of the kept answers (tests). */
export function keptBytes() {
  return bytes;
}

/** A key the apps may send: 8 to 128 characters of letters, digits and `-_:.`. Anything else is ignored. */
export function validKey(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_:.-]{8,128}$/.test(v);
}

/** Only answers that would be the same again are kept: 2xx, and 4xx but 408, 409 and 429 (they may change). */
export function keepable(status: number): boolean {
  return (status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429);
}

function drop(id: string) {
  const e = kept.get(id);
  if (!e) return;
  if (e.answer) bytes -= e.answer.body.length;
  kept.delete(id);
}

function sweep(now: number) {
  for (const [k, e] of kept) {
    // Map keeps insertion order: the oldest come first. A running first request is never dropped here.
    if (now - e.at < KEEP_MS && kept.size <= MAX_KEPT && bytes <= MAX_BYTES) break;
    if (!e.answer) continue;
    drop(k);
  }
}

/** Tests only. */
export function resetIdempotency() {
  kept.clear();
  bytes = 0;
}

// The body's SHA-256, taken while the request comes in (patched `push`, which Node's HTTP parser feeds the body
// through), so neither the handler nor the repeat check has to buffer it.
const digests = new WeakMap<http.IncomingMessage, Promise<string>>();

/**
 * Starts hashing the request's body. Call it synchronously in the request listener, before anything awaits (later,
 * part of the body may already be buffered unseen); `idempotent` calls it too, as a no-op when it ran already.
 */
export function tapBody(req: http.IncomingMessage) {
  if (digests.has(req)) return;
  const hash = crypto.createHash('sha256');
  let done: (d: string) => void = () => {};
  digests.set(req, new Promise((r) => (done = r)));
  // Too late to see the body: unknown ("" never compares).
  if (req.readableEnded || req.complete || typeof req.push !== 'function') return void done('');
  const push = req.push.bind(req);
  req.push = ((chunk: unknown, enc?: BufferEncoding) => {
    if (chunk === null) done(hash.digest('hex'));
    else if (chunk !== undefined) hash.update(chunk instanceof Uint8Array ? chunk : Buffer.from(String(chunk), enc));
    return push(chunk, enc);
  }) as typeof req.push;
}

/** The body's hash once it all came in (undefined when it does not within `ms`). */
function digestOf(req: http.IncomingMessage, ms: number): Promise<string | undefined> {
  const d = digests.get(req);
  if (!d) return Promise.resolve(undefined);
  return Promise.race([d, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms).unref())]);
}

/**
 * Runs `handle` once per (who, method, path, key). `who` names the caller (the person, or "" single-user), so one
 * person's key never answers another's request. The key is the `Idempotency-Key` header unless the caller names one
 * (a webhook's delivery id). Without a valid key, or for GET/HEAD, `handle` just runs.
 * A repeat of a finished request gets the kept answer (with `Idempotent-Replay: true`), or 422 when its body differs;
 * a repeat of a running one waits for it first. The answer is kept even when the phone left before it came (the
 * repeat then gets it). A first request whose handler threw or never answered, or whose answer is not worth keeping
 * (`keep`, by default `keepable`), is forgotten: one waiting repeat becomes the first and runs, the others wait for it.
 */
export async function idempotent(who: string, req: http.IncomingMessage, res: http.ServerResponse, handle: () => Promise<unknown> | unknown, now = Date.now(), key: unknown = req.headers[IDEMPOTENCY_HEADER], keep: (status: number) => boolean = keepable): Promise<void> {
  const method = req.method ?? 'GET';
  if (method === 'GET' || method === 'HEAD' || !validKey(key)) {
    await handle();
    return;
  }
  tapBody(req);
  sweep(now);
  const id = `${who}\n${method}\n${(req.url ?? '').split('?')[0]}\n${key}`;
  // Checked again after every wait: of several repeats waiting for a first that kept nothing, the first to wake
  // becomes the new first (it sets its entry before it awaits anything) and the others wait for it.
  for (;;) {
    const have = kept.get(id);
    if (!have) break;
    if (have.answer && now - have.at >= KEEP_MS) {
      drop(id);
      break;
    }
    if (!have.answer) {
      await have.waiting;
      continue;
    }
    // A repeat runs no handler: read its body to compare it.
    req.resume?.();
    const body = await digestOf(req, 30_000);
    if (have.body && body && body !== have.body) {
      res.writeHead(422, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'This Idempotency-Key was used for another request.' }));
      return;
    }
    return replay(res, have.answer);
  }
  let done: (a: Answer | null) => void = () => {};
  const entry: Entry = { at: now, waiting: new Promise((r) => (done = r)) };
  kept.set(id, entry);
  const answer = capture(res);
  let a: Answer | null = null;
  try {
    await handle();
    a = await answer.after();
  } catch (e) {
    // The caller answers the error itself; a repeat runs again.
    drop(id);
    done(null);
    throw e;
  }
  if (a && keep(a.status) && kept.get(id) === entry) {
    entry.body = await digestOf(req, 5_000);
    entry.answer = a;
    bytes += a.body.length;
    sweep(Date.now());
  } else if (kept.get(id) === entry) {
    kept.delete(id);
  }
  done(entry.answer ?? null);
}

function replay(res: http.ServerResponse, a: Answer) {
  res.writeHead(a.status, { ...a.headers, 'idempotent-replay': 'true', 'content-length': String(a.body.length) });
  res.end(a.body);
}

/**
 * What the handler writes into `res`. It is captured until the handler ends it, also after the phone left: that answer
 * is what its repeat must get. `after()`, once the handler returned: the answer, or null when it is too big or does not
 * end (the connection closed and it did not end it, or `END_GRACE_MS` passed).
 */
function capture(res: http.ServerResponse): { after: () => Promise<Answer | null> } {
  let ended: (a: Answer | null) => void = () => {};
  const result = new Promise<Answer | null>((r) => (ended = r));
  let got: Answer | null | undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  let tooBig = false;
  const writeHead = res.writeHead.bind(res) as (...a: unknown[]) => http.ServerResponse;
  const write = res.write.bind(res) as (...a: unknown[]) => boolean;
  const end = res.end.bind(res) as (...a: unknown[]) => http.ServerResponse;
  const add = (chunk: unknown, enc?: unknown) => {
    if (chunk === undefined || chunk === null || typeof chunk === 'function') return;
    const b = Buffer.isBuffer(chunk) ? chunk : chunk instanceof Uint8Array ? Buffer.from(chunk) : Buffer.from(String(chunk), typeof enc === 'string' ? (enc as BufferEncoding) : 'utf8');
    size += b.length;
    if (size > MAX_BODY) tooBig = true;
    else chunks.push(b);
  };
  // Headers given to writeHead are not in getHeaders(): set them first, so the kept answer has them too (the JSON
  // content type, a gzipped answer's encoding).
  res.writeHead = ((status: number, ...rest: unknown[]) => {
    const h = rest.find((x) => x && typeof x === 'object' && !Array.isArray(x)) as http.OutgoingHttpHeaders | undefined;
    if (h && !res.headersSent) for (const [k, v] of Object.entries(h)) if (v !== undefined) res.setHeader(k, v);
    return writeHead(status, ...rest.filter((x) => typeof x === 'string'));
  }) as typeof res.writeHead;
  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    add(chunk, rest[0]);
    return write(chunk, ...rest);
  }) as typeof res.write;
  res.end = ((chunk?: unknown, ...rest: unknown[]) => {
    add(chunk, rest[0]);
    const out = end(chunk, ...rest);
    if (got !== undefined) return out;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(res.getHeaders())) {
      // The length is set again for the kept body; an encoding stays (the body is kept as it was sent).
      if (v === undefined || k === 'content-length' || k === 'date' || k === 'connection' || k === 'keep-alive') continue;
      headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
    }
    got = tooBig ? null : { status: res.statusCode, headers, body: Buffer.concat(chunks) };
    ended(got);
    return out;
  }) as typeof res.end;
  return {
    after: () => {
      if (got !== undefined) return Promise.resolve(got);
      // The handler returned without ending the answer: it may still end it (an answer written later), unless the
      // connection is gone and nothing ended it by then.
      const gone = new Promise<null>((r) => {
        const check = () => setTimeout(() => r(null), 1_000).unref();
        if (res.destroyed || res.writableFinished) check();
        else res.once('close', check);
        setTimeout(() => r(null), END_GRACE_MS).unref();
      });
      return Promise.race([result, gone]);
    },
  };
}
