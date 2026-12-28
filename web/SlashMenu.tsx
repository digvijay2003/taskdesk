import { useEffect, useRef } from "react";
import type { Slash } from "./slash.ts";
import { useT } from "./i18n.ts";

/** A slash command picked or sent: App runs Dreamshift's own (a ⌘K command, the details panel, /clear). */
export const SLASH_RUN = "taskdesk:slash-run";
export type SlashRunDetail = { slash: Slash; args: string };

/** The "/" menu above the reply box (rules in slash.ts): ↑ ↓ choose, ↵ runs, ⇥ completes, esc closes. */
export function SlashMenu({ items, selected, onPick, onHover }: { items: Slash[]; selected: number; onPick: (s: Slash) => void; onHover: (i: number) => void }) {
  const tr = useT();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  if (!items.length) return <div className="slash-menu empty">{tr("No command with that name. ↵ sends it as a message.")}</div>;
  return (
    <div className="slash-menu" role="listbox" aria-label={tr("Slash commands")} ref={list}>
      {items.map((s, i) => (
        <button
          key={s.name}
          type="button"
          data-i={i}
          role="option"
          aria-selected={i === selected}
          className={`slash-row${i === selected ? " on" : ""}`}
          // Keep the focus in the reply box.
          onMouseDown={(e) => e.preventDefault()}
          onMouseMove={() => i !== selected && onHover(i)}
          onClick={() => onPick(s)}
        >
          <span className="slash-name">
            /{s.name}
            {s.argumentHint && <span className="slash-arg"> {s.argumentHint}</span>}
          </span>
          <span className="slash-desc">{tr(s.description)}</span>
          {!s.own && <span className="slash-tag" title={tr("Runs in the agent itself")}>{tr("agent")}</span>}
        </button>
      ))}
      <div className="slash-foot">{tr("↑ ↓ choose · ↵ run · ⇥ complete · esc close")}</div>
    </div>
  );
}
