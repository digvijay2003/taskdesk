// The shortcut hint pill (rules in keyhints.ts): a click with the mouse on a button with `data-hint` may show
// "Next time: E to archive" for a moment, in the toast's place (below the toast when one shows).
import { useEffect, useState } from "react";
import { Kbd } from './ui.tsx';
import { HINTS, LIMITS, isHintId, onKey, onMouse, type HintId } from "./keyhints.ts";
import { inField as isField, isTyping } from "./typing.ts";
import { useT, useTN } from "./i18n.ts";

const storage = () => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

const inField = (t: EventTarget | null) => isField(t) || isTyping();

export function KeyHint({ below }: { below: boolean }) {
  const tn = useTN();
  const tr = useT();
  const [hint, setHint] = useState<{ id: HintId; key: string; at: number } | null>(null);

  useEffect(() => {
    const s = storage();
    if (!s) return;
    const click = (e: MouseEvent) => {
      // detail 0: a button pressed with the keyboard (↵, space), not the mouse.
      if (e.detail === 0 || !(e.target instanceof Element)) return;
      const el = e.target.closest<HTMLElement>("[data-hint]");
      if (!el || (el as HTMLButtonElement).disabled) return;
      const id = el.dataset.hint;
      if (!isHintId(id)) return;
      const now = Date.now();
      if (onMouse(s, id, now)) setHint({ id, key: el.dataset.hintKey || HINTS[id].key, at: now });
    };
    const key = (e: KeyboardEvent) => {
      if (e.repeat) return;
      // In a text field a plain letter is typing; only key combos there (⌃⌥R) count.
      if (inField(e.target) && !(e.ctrlKey || e.metaKey || e.altKey)) return;
      onKey(s, e);
    };
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
    };
  }, []);

  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint((h) => (h === hint ? null : h)), LIMITS.showFor);
    return () => clearTimeout(t);
  }, [hint]);

  if (!hint) return null;
  return (
    <div className={`key-hint${below ? " below" : ""}`} role="status" key={hint.at}>
      {tn("Next time: {key} {say}", { key: <Kbd>{hint.key}</Kbd>, say: tr(HINTS[hint.id].say) })}
    </div>
  );
}
