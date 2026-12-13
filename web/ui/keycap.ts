// What a keycap (<Kbd>) shows: on the Mac its modifier and named keys as drawn glyphs (⇧ ⌘ ⌥ ⌃ ↵ ⌫ ⇥ and the arrows),
// sized to sit next to the letter; elsewhere the words Windows and Linux use ("Ctrl+Shift+K", keys.ts). Pure, tested.
import { isMacLike, keyText } from "../keys.ts";

export type KeyGlyph = "keyShift" | "keyCmd" | "keyOpt" | "keyCtrl" | "keyReturn" | "keyBack" | "keyUp" | "keyDown" | "keyLeft" | "keyRight" | "keyTab";
export type KeyPart = { glyph: KeyGlyph; name: string } | { text: string };

const GLYPHS: Record<string, [KeyGlyph, string]> = {
  "⇧": ["keyShift", "Shift"],
  "⌘": ["keyCmd", "Command"],
  "⌥": ["keyOpt", "Option"],
  "⌃": ["keyCtrl", "Control"],
  "↵": ["keyReturn", "Return"],
  "⏎": ["keyReturn", "Return"],
  "⌫": ["keyBack", "Delete"],
  "⇥": ["keyTab", "Tab"],
  "↑": ["keyUp", "Up"],
  "↓": ["keyDown", "Down"],
  "←": ["keyLeft", "Left"],
  "→": ["keyRight", "Right"],
};

export function keyParts(text: string, mac = isMacLike()): KeyPart[] {
  if (!mac) return [{ text: keyText(text, false) }];
  const out: KeyPart[] = [];
  for (const ch of text) {
    const g = GLYPHS[ch];
    if (g) out.push({ glyph: g[0], name: g[1] });
    else if (ch === " " && out.length && "glyph" in out[out.length - 1]) continue; // "⌥ ⌘ L": the gap is the cap's own
    else {
      const last = out[out.length - 1];
      if (last && "text" in last) last.text += ch;
      else out.push({ text: ch });
    }
  }
  return out;
}

/** The whole key as words, for screen readers ("Shift Command K"). */
export const keyName = (parts: KeyPart[]) => parts.map((p) => ("glyph" in p ? p.name : p.text.trim())).filter(Boolean).join(" ");
