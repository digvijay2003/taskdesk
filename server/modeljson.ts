// Reads the JSON object out of a small model's reply. Models often write prose around their JSON, and the prose can
// hold braces of its own ("edits the {title} placeholder"), so a greedy /\{[\s\S]*\}/ match spans both and no longer
// parses. This scans for balanced objects instead and skips braces inside JSON strings. Pure, tested in modeljson.test.ts.

export type JsonObject = Record<string, unknown>;

/** Starts tried at most: a reply with more braces than this before its JSON reads as no answer (the caller's fallback). */
const MAX_STARTS = 200;

/** The end index (inclusive) of the balanced `{…}` that starts at `from`, or -1 when it never closes. */
function closeOf(text: string, from: number): number {
  let depth = 0;
  let inString = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/** The first JSON object in `text` that parses and that `accept` takes (any object when not given), or null.
 *  Arrays and other JSON values do not count. Braces in prose before or after the object, and inside its strings,
 *  are ignored; a fenced ```json block reads the same as bare JSON. */
export function firstJsonObject(text: string, accept: (o: JsonObject) => boolean = () => true): JsonObject | null {
  let starts = 0;
  for (let i = text.indexOf('{'); i !== -1 && starts < MAX_STARTS; i = text.indexOf('{', i + 1), starts++) {
    const end = closeOf(text, i);
    if (end === -1) continue;
    try {
      const v: unknown = JSON.parse(text.slice(i, end + 1));
      if (v && typeof v === 'object' && !Array.isArray(v) && accept(v as JsonObject)) return v as JsonObject;
    } catch {
      // not JSON: try the next brace
    }
  }
  return null;
}
