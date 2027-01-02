/**
 * Card parts: how the markdown of a card (ask_user's question and context, report_done's summary) turns into the
 * controls the person uses, so the agent composes a card freely from plain markdown:
 * - a paragraph or list item that is only one link (bare, `<…>` or `[label](…)`) → a link row with an Open button;
 * - only `code` → a copy line (copyline.ts, also in the chat);
 * - a numbered list → steps;
 * - a quote that starts with [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION] → a callout;
 * - any other quote → a text to send or keep, with a Copy button;
 * - a table → key facts.
 * The pure rules here are shared with the iPhone and Android apps: the cases in cardparts.cases.json.
 */
import type { Token, Tokens } from 'marked';
import { unmarkedLine } from './headline.ts';
import { urlChar, urlEnd } from './urlfind.ts';

export type LinkLine = { url: string; label: string };
export type Callout = 'note' | 'tip' | 'important' | 'warning' | 'caution';

// A bare link ends where every link finder ends it (urlChar, urlEnd in urlfind.ts): a paragraph is only a link when
// nothing of it is cut off, so the Open button goes where the chat's own link goes. The plain-text end (a sign-in
// token's last `_` stays), as the link row opens exactly the address the agent wrote.
const IN = urlChar('<>`()[\\]');
const BARE = new RegExp(String.raw`^(https?:\/\/(?:${IN}|\(${IN}*\)|\[${IN}*\]){1,2000})$`, 'u');
const ANGLE = /^<(https?:\/\/[^\s<>`]{1,2000})>$/;
const MDLINK = /^\[([^\]\n`]{1,160})\]\((https?:\/\/(?:[^\s<>`()]|\([^\s<>`()]*\)){1,2000})\)$/;

/** The link row of one paragraph or list item's markdown source (only one link, nothing else), or null. */
export function linkLine(src: string): LinkLine | null {
  const s = src.trim();
  const bare = BARE.exec(s);
  if (bare && urlEnd(bare[1]) === bare[1]) return { url: bare[1], label: '' };
  const b = ANGLE.exec(s);
  if (b) return { url: b[1], label: '' };
  const m = MDLINK.exec(s);
  if (m) return { url: m[2], label: m[1].trim() === m[2] ? '' : m[1].trim() };
  return null;
}

/** In a line of a quote: a code span (kept as is); a link's address, `[label](url "title")` (an image too, the address
 *  also in `<…>`, a label may hold an image or brackets, an address up to three levels of brackets), `<url>` or a bare
 *  `https://…`/`www.…` address in any case (`urlChar`: it ends at punctuation outside ASCII and at a direction mark); a
 *  sign escaped with `\\`. */
// \x60 is the backtick. A link's address and title are split by ASCII spaces only, as in CommonMark (a no-break
// space is part of the address). Then: what looks like a link but is none in Markdown (a space in the address, an open
// title) is kept as written, so its address never turns into its label. Last: a U+0001 of the text itself waits too, so
// it is never read as a placeholder.
const INNER = String.raw`(?:\\.|[^\[\]\x60\n\\]|\x60[^\x60\n]*\x60)*`;
const LABEL = String.raw`(?:\\.|[^\[\]\x60\n\\]|\x60[^\x60\n]*\x60|!\[${INNER}\]\([^()\n]*\)|\[${INNER}\](?!\())*`;
// Up to three levels of brackets, each level read one way only (no backtracking that grows with the text).
const nested = (c: string) => String.raw`(?:${c}|\((?:${c}|\((?:${c}|\(${c}*\))*\))*\))*`;
const QUOTE_PARTS = new RegExp(
  String.raw`(\x60[^\x60\n]*\x60)|!?\[${LABEL}\]\([ \t\n]*(?:<([^<>\n]*)>|(${nested(String.raw`[^()\x00-\x20]`)}))(?:[ \t\n]+(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\([^()\n]*\)))?[ \t\n]*\)|<([hH][tT][tT][pP][sS]?:\/\/${urlChar('<>\\x60')}+)>|((?:[hH][tT][tT][pP][sS]?:\/\/|[wW][wW][wW]\.)${urlChar('<>\\x60')}+)|\\([!-\/:-@\[-\x60{-~])|(!?\[${LABEL}\]\(${nested(String.raw`[^()\n]`)}\))|(\x01)`,
  'gu',
);
// What the chat would take into an address right after one: a letter, a digit or an ASCII sign.
const URL_RUN = new RegExp(String.raw`^${urlChar('<>\\x60')}+`, 'u');
// A fence: its indent, then ``` (with no backtick after it on the line, that is a code span) or ~~~.
const FENCE = /^([ \t]*)(?:(`{3,})(?![^\n]*`)|(~{3,}))/;
// A list's mark and the spaces or tabs after it (Markdown: never another space, so a no-break space is text).
const LIST_MARK = /^([ \t]*)(?:[*+-]|(\d{1,9}[.)]))[ \t]+/;
// An address or an escaped sign waits as \u0001<n>\u0001 while the marks go (`unmarkedLine`), so a `_`, `*` or
// backtick in it stays and the emphasis around it goes: "**https://example.com/a**" copies the address alone.
const HELD = /\u0001(\d+)\u0001/g;

/** What Copy on a card's quote (a text to send) writes, from its Markdown: each line as it reads (`unmarkedLine`:
 *  emphasis, backticks and heading marks out), every link as its whole address (a bare one ends as in the chat,
 *  `urlEnd`), a list item with its mark ("- ", "1.", "2)") and its indent, and a code block's lines as written. The card
 *  shows a link on its own line as a row with a shortened address and "Open", and a named link as its label. */
export function quoteCopy(md: string): string {
  let fence = '';
  // Where the last list item's text starts: a fence may be indented that far (and 3 more), as under a list item.
  let item = 0;
  const lines: string[] = [];
  for (const line of md.split('\n')) {
    const m = FENCE.exec(line);
    const f = m?.[2] ?? m?.[3];
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length)) fence = '';
      else lines.push(line);
      continue;
    }
    if (m && f && m[1].length <= item + 3) {
      fence = f;
      continue;
    }
    const list = LIST_MARK.exec(line);
    if (list) item = list[0].length;
    else if (line.trim() && /^[ \t]*/.exec(line)![0].length < item) item = 0;
    const held: string[] = [];
    // Which of them are addresses: one never runs on into what follows it.
    const address = new Set<number>();
    const hold = (s: string, isAddress = false) => {
      if (isAddress) address.add(held.length);
      return `\u0001${held.push(s) - 1}\u0001`;
    };
    const rest = (list ? line.slice(list[0].length) : line).replace(
      QUOTE_PARTS,
      (all: string, code?: string, angle?: string, dest?: string, auto?: string, bare?: string, sign?: string, loose?: string, raw?: string) => {
        if (code !== undefined) return code;
        // An empty address, or what is no link in Markdown: as written.
        if (loose !== undefined || dest === '') return hold(all);
        if (sign !== undefined || raw !== undefined) return hold(sign ?? raw ?? '');
        // A link's address as marked reads it: an escaped sign in it is the sign.
        if (bare === undefined) return hold((angle ?? dest ?? auto ?? '').replace(/\\([!-\/:-@\[-\x60{-~])/g, '$1'), true);
        const url = urlEnd(bare, true);
        return hold(url, true) + bare.slice(url.length);
      },
    );
    // What is left of link syntax is no link (one of its parts waits already): it stays as written, never its label.
    const plain = unmarkedLine(rest.replace(/\]\(/g, () => hold('](')));
    let text = '';
    const ends: [number, number][] = [];
    let from = 0;
    for (const m of plain.matchAll(HELD)) {
      text += plain.slice(from, m.index);
      const n = Number(m[1]);
      text += held[n] ?? m[0];
      if (address.has(n)) ends.push([text.length - held[n].length, text.length]);
      from = m.index + m[0].length;
    }
    text += plain.slice(from);
    // A space after an address where the chat would take what follows into it: "[a](…/a)[b](…/b)" and "[Docs](…)s".
    for (const [start, end] of ends.reverse()) {
      const run = URL_RUN.exec(text.slice(end))?.[0] ?? '';
      const url = text.slice(start, end);
      if (run && urlEnd(url + run, true).length > url.length) text = `${text.slice(0, end)} ${text.slice(end)}`;
    }
    lines.push(list ? `${list[1]}${list[2] ?? '-'} ${text}` : text);
  }
  // Only empty lines go at the ends: a code line keeps its indent.
  return lines.join('\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '');
}

/** The Markdown of each outermost quote in `tokens` (marked's lexer), in the order the HTML has them. A <blockquote>
 *  written as HTML is a quote on screen too, without Markdown of its own: it keeps its place (null: Copy writes its
 *  text), so every later quote still gets its own Markdown. */
export function quoteSources(tokens: Token[]): (string | null)[] {
  const out: (string | null)[] = [];
  // HTML <blockquote> tags may open in one token and close in a later one (or sit inline in a paragraph): one stack of
  // open tags for the whole walk. A container's end tag closes a quote left open in it, as the browser does, and so does
  // the end of a list item or a table cell. A tag inside a comment is no tag.
  const open: string[] = [];
  const html = (raw: string) => {
    for (const m of raw.replace(/<!--[\s\S]*?(?:-->|$)/g, '').matchAll(/<(\/?)(blockquote|details|div|li|td|th|pre|section|table)\b[^>]*>/gi)) {
      const tag = m[2].toLowerCase();
      if (!m[1]) {
        if (tag === 'blockquote' && !open.includes('blockquote')) out.push(null);
        open.push(tag);
      } else if (open.includes(tag)) open.length = open.lastIndexOf(tag);
    }
  };
  const inside = (list: Token[]) => {
    const was = open.length;
    walk(list);
    open.length = Math.min(open.length, was);
  };
  const walk = (list: Token[]) => {
    for (const t of list) {
      if (t.type === 'blockquote') {
        if (!open.includes('blockquote')) out.push((t as Tokens.Blockquote).text);
      } else if (t.type === 'html') html(t.raw);
      else if ('items' in t) for (const it of (t as Tokens.List).items) inside(it.tokens);
      else if ('rows' in t) for (const row of [(t as Tokens.Table).header, ...(t as Tokens.Table).rows]) for (const c of row) inside(c.tokens);
      else if ('tokens' in t && t.tokens) walk(t.tokens);
    }
  };
  walk(tokens);
  return out;
}

/** The site a link row names under its label: host and path, without "www." and the query. */
export function linkPlace(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return u.hostname.replace(/^www\./, '') + path;
  } catch {
    return url;
  }
}

/** Second-level labels that are part of a country's suffix (co.uk, com.au, ac.jp), not a site's name. A short name
 *  alone is not enough: web.de, gmx.de and x.ai are sites. The same list is in the iPhone and Android apps. */
const SUFFIX_SECOND = new Set(['ac', 'co', 'com', 'edu', 'gob', 'gov', 'ltd', 'mil', 'ne', 'net', 'nhs', 'or', 'org', 'plc', 'sch']);

/** The site's own name for a link row's icon and its label when the link has none: "stripe" for
 *  dashboard.stripe.com, "bbc" for www.bbc.co.uk, "gmx" for mail.gmx.de. */
export function siteOf(url: string): string {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
  const parts = host.split('.');
  if (parts.length < 2 || /^\d+$/.test(parts[parts.length - 1])) return host;
  const i = parts.length >= 3 && SUFFIX_SECOND.has(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? parts.length - 3 : parts.length - 2;
  return parts[i];
}

const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i;

/** The callout kind of a quote's text (its first line is `[!WARNING]` etc.) and the text after it, or null. */
export function calloutOf(text: string): { kind: Callout; rest: string } | null {
  const m = ALERT.exec(text.trimStart());
  if (!m) return null;
  return { kind: m[1].toLowerCase() as Callout, rest: text.trimStart().slice(m[0].length).trim() };
}

/** The message a card's form sends (ask_user `fields`): one "label: value" line per field; a value of several lines
 *  goes below its label, indented. Empty fields say so, so the agent knows they were left out on purpose. */
export function fieldsReply(fields: { label: string }[], values: string[]): string {
  return fields
    .map((f, i) => {
      const v = (values[i] ?? '').trim();
      if (!v) return `${f.label}: (left empty)`;
      return v.includes('\n') ? `${f.label}:\n${v.split('\n').map((l) => `  ${l}`).join('\n')}` : `${f.label}: ${v}`;
    })
    .join('\n');
}

/** An option's reply with the card's filled-in fields in front (ask_user `fields` + `options`): a value the person typed
 *  must reach the agent whichever button they press. Empty fields are left out; no filled field: the reply as it is. */
export function replyWithFields(fields: { label: string }[] | undefined, values: string[], reply: string): string {
  if (!fields?.length) return reply;
  const filled = fields.map((f, i) => ({ f, v: values[i] ?? '' })).filter((x) => x.v.trim());
  if (!filled.length) return reply;
  return `${fieldsReply(filled.map((x) => x.f), filled.map((x) => x.v))}\n${reply}`;
}

/** URLs already shown as link rows in a card's markdown (trailing slash stripped), so LinkChips does not repeat them. */
export function linkRowUrls(...texts: (string | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    let fence = false;
    for (const raw of t.replace(/\r\n/g, '\n').split('\n')) {
      const s = raw.trim();
      if (s.startsWith('```') || s.startsWith('~~~')) {
        fence = !fence;
        continue;
      }
      if (fence) continue;
      const line = s.replace(/^(?:>\s*)+/, '').replace(/^(?:[-*+•]|\d{1,3}[.)])\s+/, '');
      const row = linkLine(line);
      if (row) out.add(row.url.replace(/\/$/, ''));
    }
  }
  return out;
}

/** Links not already shown as link rows in the card's own text. */
export function extraLinks<T extends { url: string }>(links: T[], ...texts: (string | undefined)[]): T[] {
  if (!links.length) return links;
  const shown = linkRowUrls(...texts);
  return shown.size ? links.filter((l) => !shown.has(l.url.replace(/\/$/, ''))) : links;
}
