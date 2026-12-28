// Live text on the web (Settings › Voice › Live text): a quick preview of the words while you speak, made by the
// browser's own speech recognition, and only when it runs on this computer (`processLocally`, the on-device Web Speech
// API: Chrome and Edge from 139, Firefox from 160). Safari's and the older Chrome recognition may send the audio to
// Apple's or Google's servers, so they never get it: Dreamshift is self-hosted and the final text stays the one
// Dreamshift makes (voicetext.ts), the preview only stands in until then. The phones have the same setting
// (ios/Dreamshift/LiveText.swift, android/…/LiveText.kt): the language of the preview, kept per device as `liveLocale`.

/** Settings › Voice › Live text: "auto" (this browser's language when it is one the app speaks, else English) or one
 *  of the app's languages (web/i18n.ts). */
export type LiveLanguage = 'auto' | 'de-DE' | 'en-US' | 'es-ES' | 'fr-FR';
export const LIVE_LANGUAGES: readonly LiveLanguage[] = ['auto', 'de-DE', 'en-US', 'es-ES', 'fr-FR'];
/** The key in this browser's storage, the same name the phones use. */
export const LIVE_KEY = 'liveLocale';

export function readLiveLanguage(raw: string | null | undefined): LiveLanguage {
  return (LIVE_LANGUAGES as readonly string[]).includes(raw ?? '') ? (raw as LiveLanguage) : 'auto';
}

export function loadLiveLanguage(): LiveLanguage {
  try {
    return readLiveLanguage(localStorage.getItem(LIVE_KEY));
  } catch {
    return 'auto';
  }
}

export function saveLiveLanguage(id: LiveLanguage): void {
  try {
    localStorage.setItem(LIVE_KEY, id);
  } catch {
    /* private mode: this page only */
  }
}

/** The recognizer's language (one at a time, as on Android: SettingsRules.liveLocale). */
export function liveLocale(setting: LiveLanguage, browserLanguage: string): Exclude<LiveLanguage, 'auto'> {
  if (setting !== 'auto') return setting;
  const language = browserLanguage.toLowerCase();
  if (language.startsWith('de')) return 'de-DE';
  if (language.startsWith('es')) return 'es-ES';
  if (language.startsWith('fr')) return 'fr-FR';
  return 'en-US';
}

/** The text of the live preview: the finished pieces and the current guess (Android's liveJoin). */
export function liveJoin(done: readonly string[], partial: string): string {
  return [...done, partial].map((s) => s.trim()).filter(Boolean).join(' ');
}

/** What the browser says about on-device recognition for a language; `unsupported`: no on-device API at all. */
export type LiveStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';

/** The parts of the Web Speech API live text uses. */
type Alternative = { transcript: string };
type ResultList = ArrayLike<ArrayLike<Alternative> & { isFinal: boolean }>;
export type RecognitionEvent = { resultIndex: number; results: ResultList };
type Options = { langs: string[]; processLocally: boolean };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: (track?: MediaStreamTrack) => void;
  stop: () => void;
  abort: () => void;
};
export type RecognitionCtor = {
  new (): Recognition;
  available?: (o: Options) => Promise<string>;
  install?: (o: Options) => Promise<boolean>;
};

/** The browser's recognizer, only when it can promise to run on this computer (the static `available` of the
 *  on-device API, and `processLocally` on an instance). Older Chrome, Safari and the desktop app have none. */
export function localRecognition(w: unknown = typeof window !== 'undefined' ? window : undefined): RecognitionCtor | null {
  const g = w as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined;
  const C = g?.SpeechRecognition ?? g?.webkitSpeechRecognition;
  if (!C || typeof C.available !== 'function' || typeof C.install !== 'function') return null;
  return 'processLocally' in C.prototype ? C : null;
}

const STATES: readonly LiveStatus[] = ['available', 'downloadable', 'downloading', 'unavailable'];
/** The browser's answer, read as a LiveStatus (anything else counts as unavailable). */
export function readStatus(s: unknown): LiveStatus {
  return (STATES as readonly unknown[]).includes(s) ? (s as LiveStatus) : 'unavailable';
}

/** Whether on-device recognition of `lang` is ready here. Never asks a server: `processLocally` only. */
export async function liveStatus(lang: string, C: RecognitionCtor | null = localRecognition()): Promise<LiveStatus> {
  if (!C?.available) return 'unsupported';
  try {
    return readStatus(await C.available({ langs: [lang], processLocally: true }));
  } catch {
    return 'unavailable';
  }
}

/** Downloads the language for on-device recognition (the browser keeps it). Started by the person's own click: picking
 *  the language in Settings or the mic. */
export async function installLive(lang: string, C: RecognitionCtor | null = localRecognition()): Promise<boolean> {
  if (!C?.install) return false;
  try {
    return !!(await C.install({ langs: [lang], processLocally: true }));
  } catch {
    return false;
  }
}

/** The finished pieces of an event and the current guess. */
export function readResults(e: RecognitionEvent, done: string[]): { done: string[]; partial: string } {
  const out = done.slice();
  let partial = '';
  for (let i = e.resultIndex; i < e.results.length; i++) {
    const r = e.results[i];
    const t = r[0]?.transcript ?? '';
    if (r.isFinal) out[i] = t;
    else partial += t;
  }
  return { done: out, partial };
}

/** One live preview while a recording runs: on-device only (`processLocally`), the recording's own microphone track
 *  where the browser takes one. `onText` gets the text so far. Ends quietly on any error: the recording goes on. */
export class LivePreview {
  private r: Recognition | null = null;
  private pieces: string[] = [];
  private stopped = false;

  private C: RecognitionCtor;
  private lang: string;
  private onText: (text: string) => void;

  constructor(C: RecognitionCtor, lang: string, onText: (text: string) => void) {
    this.C = C;
    this.lang = lang;
    this.onText = onText;
  }

  start(track?: MediaStreamTrack): void {
    const r = new this.C();
    r.lang = this.lang;
    r.continuous = true;
    r.interimResults = true;
    r.processLocally = true;
    let session: string[] = [];
    r.onresult = (e) => {
      const got = readResults(e, session);
      session = got.done;
      this.onText(liveJoin([...this.pieces, ...session.filter(Boolean)], got.partial));
    };
    r.onerror = () => this.stop();
    // The recognizer ends by itself after a pause: start again while the recording runs, keeping what it heard.
    r.onend = () => {
      this.pieces.push(...session.filter(Boolean));
      session = [];
      if (this.stopped || this.r !== r) return;
      try {
        r.start(track);
      } catch {
        this.stop();
      }
    };
    this.r = r;
    try {
      r.start(track);
    } catch {
      // An older start() without a track argument opens the default microphone itself.
      try {
        r.start();
      } catch {
        this.stop();
      }
    }
  }

  stop(): void {
    this.stopped = true;
    const r = this.r;
    this.r = null;
    if (!r) return;
    r.onresult = null;
    r.onend = null;
    r.onerror = null;
    try {
      r.abort();
    } catch {
      /* already ended */
    }
  }
}
