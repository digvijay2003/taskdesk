// A text field that saves on blur while other windows may save the same text (a to-do's title and notes, #7592).
// Pure, tested in fielddraft.test.ts.

/** `text`: what the field shows. `from`: the saved text the person started from; the two differ while they have typed
 *  something that is not saved yet. */
export type FieldDraft = { text: string; from: string };

export const fieldDraft = (saved: string): FieldDraft => ({ text: saved, from: saved });

/** The saved text changed, here or in another window: the field follows it, unless the person has typed something. */
export const followSaved = (d: FieldDraft, saved: string): FieldDraft => (d.text === d.from ? fieldDraft(saved) : d);

/** The field lost the focus: the text to save, or null when there is nothing to save. A field the person did not change
 *  (or changed back) saves nothing, so it never puts its older text over a newer save. */
export const draftToSave = (d: FieldDraft, saved: string): string | null => (d.text === d.from || d.text === saved ? null : d.text);
