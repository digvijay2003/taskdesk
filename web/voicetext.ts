// Dictation into a box (the reply box, New task): the mic records, the text comes into the box to edit, and Send while
// it is still being transcribed sends the text once it is ready. The speech goes the way the person picked
// (Settings › Voice): through Taskdesk (the service transcribes the uploaded recording and cleans it up, server/voice.ts)
// or Apple Speech on this Mac (the desktop app, electron/dictation.cjs `appleTest`, with the same clean-up).
// The jobs live here, not in a box: leaving the task (or closing the box) keeps them. A text nobody shows goes into that
// box's saved draft; a send waits for it in the background (with Taskdesk transcribing, the service does the wait, so
// even closing the app loses nothing once the upload is done).
import { api } from "./api.ts";
import { getLang, translate } from "./i18n.ts";
import type { Recording } from "./voice.ts";

/** The pure parts (tested in voicetext.test.ts). */

/** `said` put into `text` at the cursor, with a space or a line break on each side as needed. */
export function insertAt(text: string, at: number, said: string): { text: string; caret: number } {
  const s = said.trim();
  if (!s) return { text, caret: at };
  const i = Math.max(0, Math.min(at, text.length));
  const before = text.slice(0, i);
  const after = text.slice(i);
  const pre = before && !/\s$/.test(before) ? " " : "";
  const post = after && !/^\s/.test(after) ? " " : "";
  const out = before + pre + s + post + after;
  return { text: out, caret: (before + pre + s).length };
}

/** The box's text around where dictated text goes in (the cursor of a focused box, else the end): the clean-up reads it
 *  to write names and terms the way the box does (server/dictate.ts boxContext). */
export type BoxDraft = { before: string; after: string };
export function around(el: { value: string; selectionStart: number | null } | null | undefined, focused: boolean): BoxDraft {
  const text = el?.value ?? "";
  const at = focused && el?.selectionStart != null ? el.selectionStart : text.length;
  return { before: text.slice(0, at).slice(-1500), after: text.slice(at).slice(0, 1500) };
}

/** Typed text and dictated text as one message (as server/voice.ts joinVoice). */
export const joinSaid = (typed: string, said: string) => [typed.trim(), said.trim()].filter(Boolean).join("\n\n");

/** A box's saved text with dictated text added at its end. */
export const appendSaid = (saved: string, said: string) => (saved.trim() ? `${saved.replace(/\s+$/, "")} ${said.trim()}` : said.trim());

type Job = {
  seq: number;
  /** the box: a task id, or "new" (New task) */
  box: string;
  /** the service's recording (Taskdesk transcribes), null for Apple Speech on this Mac */
  rec: Promise<string | null>;
  text: Promise<string>;
  /** the recording's length, for the sent message's wave while it is written down */
  seconds: number;
  /** live on-device preview heard while recording (shown in grey until the final cleaned text replaces it) */
  preview: string;
  done: boolean;
  /** sent with Send before the text was ready: it goes nowhere else */
  sent: boolean;
};

const jobs = new Map<number, Job>();
let seq = 0;
const watchers = new Set<() => void>();
/** The box that shows a text now (its cursor); else the text goes into the box's saved draft. */
const boxes = new Map<string, (said: string) => void>();
/** Errors per box, shown in it until the next recording. */
const errors = new Map<string, string>();

const changed = () => watchers.forEach((w) => w());

/** Where a box keeps its text when it is not open (Chat.tsx `draft:<id>`, NewSession.tsx `new-draft`). */
export const draftKey = (box: string) => (box === "new" ? "new-draft" : `draft:${box}`);

type DesktopSpeech = { appleSpeech?: () => Promise<{ on: boolean }>; appleSpeechTest?: (wav: ArrayBuffer) => Promise<{ raw: string; text: string }> };
const desktop = () => (typeof window === "undefined" ? undefined : (window as Window & { taskdeskApp?: DesktopSpeech }).taskdeskApp);

/** Apple Speech on this Mac is on (Settings › Voice, the desktop app showing a server): asked once per recording. */
async function appleHere(): Promise<boolean> {
  const d = desktop();
  if (!d?.appleSpeech || !d.appleSpeechTest) return false;
  return d.appleSpeech().then((s) => !!s?.on, () => false);
}

/** The service's text of a recording: asks until it is ready (each ask waits up to 50 s there). */
async function serverText(id: string): Promise<string> {
  for (let tries = 0; tries < 30; tries++) {
    const r = await api.voiceText(id);
    if (r.state === "done") return r.text;
    if (r.state === "empty") return "";
    if (r.state === "failed") throw new Error(r.error || translate(getLang(), "The transcription failed."));
  }
  throw new Error(translate(getLang(), "The transcription takes too long."));
}

/** Starts writing down a recording for a box. */
export function dictate(box: string, recording: Recording, draft?: BoxDraft): void {
  errors.delete(box);
  const n = ++seq;
  let resolveRec: (id: string | null) => void = () => {};
  const rec = new Promise<string | null>((ok) => (resolveRec = ok));
  const text = (async () => {
    if (await appleHere()) {
      resolveRec(null);
      const r = await desktop()!.appleSpeechTest!(await recording.wav.arrayBuffer());
      // With text in the box, the clean-up runs again with it (the desktop app's own clean-up does not see the box).
      if (r.raw && draft && (draft.before.trim() || draft.after.trim())) return (await api.cleanupDictated(r.raw, draft).catch(() => r.text || r.raw)).trim();
      return (r.text || r.raw || "").trim();
    }
    let id: string;
    try {
      id = (await api.voice(recording.wav, draft)).id;
    } catch (e) {
      resolveRec(null);
      throw e;
    }
    resolveRec(id);
    return (await serverText(id)).trim();
  })();
  const job: Job = { seq: n, box, rec, text, seconds: recording.seconds, preview: (recording.live ?? "").trim(), done: false, sent: false };
  jobs.set(n, job);
  changed();
  void text.then(
    (said) => {
      job.done = true;
      jobs.delete(n);
      if (!job.sent && said) deliver(box, said);
      changed();
    },
    (e: Error) => {
      job.done = true;
      jobs.delete(n);
      if (!job.sent) errors.set(box, e.message);
      changed();
    },
  );
}

/** A text for a box: into the open box at its cursor, else at the end of its saved draft. */
function deliver(box: string, said: string) {
  const open = boxes.get(box);
  if (open) return open(said);
  try {
    const k = draftKey(box);
    localStorage.setItem(k, appendSaid(localStorage.getItem(k) ?? "", said));
  } catch {
    // storage blocked
  }
}

/** Dictated text a Send took along before it was ready. */
export type Dictated = { rec: Promise<string | null>; text: () => Promise<string>; /** all the recordings' length */ seconds: number };

/** Texts of this box still being written down (not sent). */
export const working = (box: string) => [...jobs.values()].filter((j) => j.box === box && !j.sent).length;
/** Combined live preview of pending jobs for this box (shown in grey until the final cleaned text replaces it). */
export const previewOf = (box: string) =>
  [...jobs.values()]
    .filter((j) => j.box === box && !j.sent && j.preview)
    .sort((a, b) => a.seq - b.seq)
    .map((j) => j.preview)
    .join(" ");
export const errorOf = (box: string) => errors.get(box) ?? null;
export const clearError = (box: string) => {
  if (errors.delete(box)) changed();
};

/** Drops the box's texts still being written down (the box's ×). */
export function dropWorking(box: string) {
  for (const j of jobs.values()) if (j.box === box && !j.sent) j.sent = true;
  changed();
}

/** What Send does while the box's text is still being written down: the service's recording when it is the only one
 *  and Taskdesk transcribes it (the service then waits for the text, also when the app closes), else a promise of the
 *  text (Apple Speech here, or several recordings). Null when nothing is being written down. The jobs are taken: their
 *  text no longer comes into the box. */
export function takeWorking(box: string): Dictated | null {
  const mine = [...jobs.values()].filter((j) => j.box === box && !j.sent).sort((a, b) => a.seq - b.seq);
  if (!mine.length) return null;
  for (const j of mine) j.sent = true;
  changed();
  const all = async () => {
    const got = await Promise.allSettled(mine.map((j) => j.text));
    const texts = got.flatMap((g) => (g.status === "fulfilled" && g.value ? [g.value] : []));
    const failed = got.find((g): g is PromiseRejectedResult => g.status === "rejected");
    if (!texts.length && failed) throw failed.reason;
    return texts.join(" ");
  };
  return { rec: mine.length === 1 ? mine[0].rec : Promise.resolve(null), text: all, seconds: Math.round(mine.reduce((s, j) => s + j.seconds, 0) * 10) / 10 };
}

/** A box that shows texts: `put` gets each text that is ready while it is open. */
export function showBox(box: string, put: (said: string) => void): () => void {
  boxes.set(box, put);
  return () => {
    if (boxes.get(box) === put) boxes.delete(box);
  };
}

export function watch(w: () => void): () => void {
  watchers.add(w);
  return () => void watchers.delete(w);
}

/** Tests. */
export function _reset() {
  jobs.clear();
  boxes.clear();
  errors.clear();
  watchers.clear();
}
