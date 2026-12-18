// Display names of models whose id is a path (OpenRouter's "moonshotai/kimi-k3.1-pro"): the name the provider itself
// gives the model ("Kimi K3.1 Pro"), learned from OpenRouter's models API whenever Dreamshift reads it (the model list,
// the weekly open-model refresh) and kept in <data>/model-names.json, so labels read the same after a restart and
// before the next list load. Every list that names a model (the model picker, a task's label, the clean-up list)
// asks `displayName`; an id it does not know keeps its old short form.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.ts';

const FILE = path.join(DATA_DIR, 'model-names.json');
let names: Record<string, string> | null = null;

const load = (): Record<string, string> => {
  if (names) return names;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8')) as unknown;
    names = raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
  } catch {
    names = {};
  }
  return names;
};

/** OpenRouter's name without its "Maker: " prefix: "Z.ai: GLM 5.4" → "GLM 5.4", "Amazon Ergo" stays. Pure, tested. */
export function cleanName(name: string): string {
  const n = name.trim();
  const i = n.indexOf(': ');
  return i > 0 && i < 30 ? n.slice(i + 2).trim() || n : n;
}

/** Keeps the names of a models API answer (`{id, name}` rows); writes the file only when something changed. */
export function learnNames(models: { id?: unknown; name?: unknown }[]): void {
  const cur = load();
  let changed = false;
  for (const m of models) {
    if (typeof m.id !== 'string' || typeof m.name !== 'string' || !m.id || !m.name.trim()) continue;
    const name = cleanName(m.name);
    if (cur[m.id] !== name) (cur[m.id] = name), (changed = true);
  }
  if (!changed) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(cur));
    fs.renameSync(`${FILE}.tmp`, FILE);
  } catch {
    // read-only data folder: the names stay in memory
  }
}

/** The display name of a model id, or undefined when none is known. */
export const displayName = (id: string): string | undefined => (id ? load()[id] : undefined);

/** Tests only. */
export const resetNames = (next: Record<string, string> | null = null) => {
  names = next;
};
