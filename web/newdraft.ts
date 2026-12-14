// A start can fail (or be undone) long after the next New task has opened.
export type Draft = { text: string; project: string | null; error?: string };

// Keep edits in this tab if the browser blocks storage or runs out of space.
const unsaved = new Map<string, string | null>();
export const read = (k: string) => {
  if (unsaved.has(k)) return unsaved.get(k) ?? null;
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
export const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
    unsaved.delete(k);
  } catch {
    unsaved.set(k, v);
  }
};
export const saveDraft = (text = '', project: string | null = null) => {
  write('new-draft', text || null);
  write('new-draft:project', text ? project : null);
};

// Choose once, on opening. A late failure never changes the text, selection or project under the cursor.
export function openDraft(waiting: Draft[], project: string | null = null): Draft {
  const text = read('new-draft');
  if (text) return { text, project: project ?? read('new-draft:project') };
  return waiting.find((d) => !project || d.project === project) ?? { text: '', project };
}

const key = 'new-draft:waiting';

export function readWaiting(): Draft[] {
  try {
    const rows = JSON.parse(read(key) ?? '[]');
    return rows
      .filter((d: Draft) => d && typeof d.text === 'string' && d.text && (d.project === null || typeof d.project === 'string'))
      .map(({ text, project }: Draft) => ({ text, project }));
  } catch {
    return [];
  }
}

export function saveWaiting(drafts: Draft[]) {
  // Only persist the draft, never the service's error.
  write(key, drafts.length ? JSON.stringify(drafts, ['text', 'project']) : null);
}

// The error a failed start left on its draft, as shown now. The offline refusal (api.ts VIEW_ONLY) is about the
// connection, not the draft: it shows only while the app is still view only and goes once Taskdesk is reachable again.
export function shownError(error: string | null | undefined, viewOnly: boolean, offlineText: string): string | null {
  if (!error) return null;
  if (error === offlineText && !viewOnly) return null;
  return error;
}
