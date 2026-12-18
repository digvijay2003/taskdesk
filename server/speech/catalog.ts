// The local speech-to-text models Dreamshift offers: a pinned catalog of GGUF models for transcribe.cpp, each with its
// Hugging Face revision, size, SHA-256, languages and measured error and speed (reference benchmarks). catalog.json
// comes from @handy-computer/models 0.2.3 (engine 0.4.1, the transcribe-cpp version in package.json); change both
// together. The recommendation rules and policy.json: MIT License, Copyright (c) 2026 T3 Tools Inc. Pure, tested in
// catalog.test.ts.
import catalog from './catalog.json' with { type: 'json' };
import policy from './policy.json' with { type: 'json' };

export type Tier = 'cpu' | 'accelerated';
export type Benchmark = {
  accuracy: Record<string, { grade: string; errorPercent: number }>;
  secondsPer30s: { cpu?: number | null; accelerated: number | null };
};
export type SpeechModel = {
  id: string;
  revision: string;
  name: string;
  description: string;
  filename: string;
  size: number;
  sha256: string;
  license: string;
  languages: string[];
  benchmark?: Benchmark;
  recommended: boolean;
  supportsStreaming: boolean;
  supportsLanguageDetection: boolean;
  supportsTranslation: boolean;
};
export type Role = 'recommended' | 'faster' | 'accurate';

export const ENGINE_VERSION = catalog.engineVersion;
export const SPEECH_MODELS = catalog.models as unknown as SpeechModel[];
export const speechModel = (id: string): SpeechModel | undefined => SPEECH_MODELS.find((m) => m.id === id);

/** Silero's voice detector: drops silence before the model sees it (MIT; downloaded and checked like a model). */
export const SILERO: Pick<SpeechModel, 'id' | 'revision' | 'filename' | 'size' | 'sha256'> = {
  id: 'handy-computer/silero-vad-v6.2-gguf',
  revision: '97bbd75179f535e4708bccdf61e9278b8b60dfc7',
  filename: 'silero-vad-v6.2-F32.gguf',
  size: 1_241_056,
  sha256: '0d871a800c420fdd5d1b17a3aea4296d1c39608f0ff4a9295eb76457eb1c88e6',
};

/** Where a model file comes from: its pinned revision on Hugging Face. */
export const modelUrl = (m: Pick<SpeechModel, 'id' | 'revision' | 'filename'>) => `https://huggingface.co/${m.id}/resolve/${m.revision}/${m.filename}`;

type Scored = { id: string; error: number; worst: number; wait: number; cost: number };

/** "Recommended", "Faster" and "More accurate" for the person's languages on this hardware tier: the error is the
 *  geometric mean over the languages, a wait over 3 s costs half a point per second. No languages: no badges. */
export function recommend(models: readonly SpeechModel[], languages: readonly string[], tier: Tier | undefined): Map<string, Role> {
  const wanted = [...new Set(languages)];
  const roles = new Map<string, Role>();
  if (!wanted.length || !tier) return roles;
  const scored: Scored[] = models.flatMap((m) => {
    if (!wanted.every((l) => m.languages.includes(l))) return [];
    const errors = wanted.map((l) => m.benchmark?.accuracy[l]?.errorPercent);
    const wait = m.benchmark?.secondsPer30s[tier];
    if (wait == null || !Number.isFinite(wait) || wait < 0 || errors.some((e) => e === undefined || !Number.isFinite(e) || e < 0)) return [];
    const measured = errors as number[];
    const error = Math.exp(measured.reduce((s, v) => s + Math.log(v), 0) / measured.length);
    return [{ id: m.id, error, worst: Math.max(...measured), wait, cost: error + policy.waitWeight * Math.max(0, wait - policy.freeWaitSeconds) }];
  });
  if (!scored.length) return roles;
  const useful = scored.filter((m) => m.worst < policy.maxLanguageErrorPercent);
  const pool = useful.length ? useful : scored;
  const lowest = (items: Scored[], score: (s: Scored) => number) => items.reduce<Scored | undefined>((b, s) => (b === undefined || score(s) < score(b) ? s : b), undefined);
  const within = pool.filter((m) => m.wait <= policy.overallMaxWaitSeconds);
  const best = (useful.length ? lowest(within.length ? within : pool, (m) => m.cost) : lowest(pool, (m) => m.worst + m.error / 1000))!;
  const quicker = pool.filter((m) => m.wait < best.wait);
  const fast = useful.length ? (lowest(quicker.filter((m) => m.wait <= policy.fastMaxWaitSeconds), (m) => m.error) ?? lowest(quicker, (m) => m.wait + m.error / 1000)) : undefined;
  const accurate = useful.length ? lowest(pool.filter((m) => m.error < best.error && m.wait <= policy.accurateMaxWaitSeconds), (m) => m.error) : undefined;
  for (const [m, role] of [
    [best, 'recommended'],
    [fast, 'faster'],
    [accurate, 'accurate'],
  ] as const) {
    if (m && !roles.has(m.id)) roles.set(m.id, role);
  }
  return roles;
}

/** The language to ask the model for: its only one, the person's pick when it has it, "auto" when it detects, else English. */
export function effectiveLanguage(m: Pick<SpeechModel, 'languages' | 'supportsLanguageDetection'>, intent: string): string {
  if (m.languages.length === 1) return m.languages[0];
  if (intent !== 'auto' && m.languages.includes(intent)) return intent;
  if (m.supportsLanguageDetection) return 'auto';
  return m.languages.find((l) => l === 'en') ?? m.languages[0] ?? 'auto';
}

/** The model a fresh install sets up for these languages: the recommended one that speaks all of them, else the
 *  recommended one for the first, else any that speaks it. */
export function setupModel(models: readonly SpeechModel[], languages: readonly string[], tier: Tier): SpeechModel | undefined {
  const all = recommend(models, languages, tier);
  const pick = [...all].find(([, r]) => r === 'recommended')?.[0];
  if (pick) return speechModel(pick);
  for (const l of languages) {
    const one = [...recommend(models, [l], tier)].find(([, r]) => r === 'recommended')?.[0];
    if (one) return speechModel(one);
    const any = models.find((m) => m.languages.includes(l));
    if (any) return any;
  }
  return undefined;
}

/** Whether a model is fast enough on this machine to offer it: it writes 30 s of speech down in at most
 *  `policy.accurateMaxWaitSeconds` on this hardware tier. Large models on a machine without a GPU wait half a minute
 *  and more with the CPU full, so they are not offered there. No tier known (no speech library here): none fits. */
export function fitsMachine(m: SpeechModel, tier: Tier | undefined): boolean {
  if (!tier) return false;
  const wait = m.benchmark?.secondsPer30s[tier];
  return typeof wait === 'number' && wait <= policy.accurateMaxWaitSeconds;
}

/** Download progress as a whole percent; 100 only once the file is checked. */
export const downloadPercent = (downloaded: number, size: number) => Math.min(99, Math.floor((downloaded * 100) / size));
