// Shared UI parts (docs/ui.md, docs/design-system.md): shadcn components (web/components/ui/, Radix + Tailwind on our
// tokens) behind the app's own props, so pages import one place.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { Select as UiSelect, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "./components/ui/select.tsx";
import { cn } from "./lib/utils.ts";

// The shared parts: one import for every page (docs/design-system.md).
export { Button, IconButton, CloseX, Badge, Card, Dot, Chip, Menu, MenuSep, Empty, Progress, Segmented, type SegOption, Notice, Kbd, Switch, Icon, type IconName } from "./ui/parts.tsx";
export { Skeleton, SkeletonRows } from "./components/ui/skeleton.tsx";
export { Shimmer } from "./components/ui/shimmer.tsx";
export { Surface as Dialog, CloseButton } from "./surface.tsx";
export type { ButtonVariant, ButtonSize, BadgeTone, DotTone, ProgressTone, NoticeTone, IconButtonSize } from "./ui/classes.ts";

/** An ⓘ next to a title or a settings row: extra detail people can skip (never a cost, a risk or a state: those stay
 *  on the page). A tap or click opens its card and closes it again; Esc or a tap outside closes it too. On a device with
 *  a mouse the card also shows on hover (links inside it can be clicked). `label` names what it explains ("Keep awake"),
 *  so a screen reader says "More about Keep awake". */
export function InfoTip({ children, label, side = "start" }: { children: ReactNode; label?: string; side?: "start" | "end" }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const cardId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <span ref={box} className={`infotip ${side} ${open ? "open" : ""}`}>
      <button
        type="button"
        className="infotip-btn"
        aria-label={label ? tr("More about {name}", { name: label }) : tr("More info")}
        aria-expanded={open}
        aria-controls={cardId}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        <I.info />
      </button>
      <span id={cardId} className="infotip-card" role="tooltip">
        {children}
      </span>
    </span>
  );
}

/** A note is short when it fits one line next to the title; longer ones go behind an ⓘ. */
export const shortNote = (note: ReactNode) => typeof note === "string" && note.length <= 90;

export type SelectOption = { value: string; label: ReactNode; /** shorter text for the closed button */ short?: string; disabled?: boolean; /** its sign in the list (a status icon, an avatar, a group's colour): every row of a list with signs keeps the same room for it */ icon?: ReactNode; /** a group's heading in the list ("On this computer", "Cloud"): not a choice */ heading?: boolean };

/** Our dropdown (docs/ui.md rule 2): shadcn's Select (Radix, web/components/ui/select.tsx) behind the app's props. A
 *  button with the current choice and a chevron, a list in a small card below (in a portal, kept on screen). Keys:
 *  Enter, Space, ↑ or ↓ open it; ↑ ↓ move, Home and End jump, Enter picks, Esc closes, typing jumps to a match.
 *  `short` is the closed button's text for an option; `withIcon` shows the picked option's icon there too. The value
 *  "" works (Radix refuses it, so it travels as EMPTY). Never put it inside a <label>: the label would open it from a
 *  click anywhere on its row (scripts/design-lint.mjs, select-in-label). */
const EMPTY = "\u0000";
const enc = (v: string) => (v === "" ? EMPTY : v);
export function Select({ value, options, onChange, ariaLabel, className = "", disabled, placeholder, tip, invalid, withIcon }: { value: string; options: SelectOption[]; onChange: (v: string) => void; ariaLabel: string; className?: string; disabled?: boolean; placeholder?: string; tip?: string; invalid?: boolean; withIcon?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const uid = useId();
  const cur = options.find((o) => o.value === value);
  const signs = options.some((o) => o.icon && !o.heading);
  return (
    <span className={cn("select", open && "open", className)}>
      <UiSelect value={cur ? enc(value) : ""} open={open} onOpenChange={setOpen} disabled={disabled} onValueChange={(v) => { const out = v === EMPTY ? "" : v; if (out !== value) onChange(out); }}>
        <SelectTrigger className="select-btn" aria-labelledby={`${uid}n ${uid}v`} aria-invalid={invalid || undefined} data-tip={open ? undefined : tip}>
          {/* The name is "<label> <value>", so the visible value is part of it (WCAG 2.5.3, label in name). */}
          <span id={`${uid}n`} hidden>
            {ariaLabel}
          </span>
          {withIcon && cur?.icon && <span className="select-ico grid w-[18px] shrink-0 place-items-center text-ink-muted" aria-hidden="true">{cur.icon}</span>}
          <span id={`${uid}v`} className={cn("select-val min-w-0 flex-1 truncate text-left", !cur && "ph text-ink-faint")}>
            <SelectValue placeholder={placeholder ?? tr("Choose…")}>{cur ? (cur.short ?? cur.label) : undefined}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent aria-label={ariaLabel}>
          {options.some((o) => o.heading)
            ? options
                .reduce<{ heading?: SelectOption; items: SelectOption[] }[]>((groups, o) => {
                  if (o.heading) groups.push({ heading: o, items: [] });
                  else {
                    if (!groups.length) groups.push({ items: [] });
                    groups[groups.length - 1].items.push(o);
                  }
                  return groups;
                }, [])
                .map((g, gi) => (
                  <SelectGroup key={g.heading?.value ?? `g:${gi}`}>
                    {g.heading && <SelectLabel className="select-heading">{g.heading.label}</SelectLabel>}
                    {g.items.map((o) => (
                      <SelectItem key={o.value} value={enc(o.value)} disabled={o.disabled} icon={signs ? (o.icon ?? null) : false}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))
            : options.map((o) => (
                <SelectItem key={o.value} value={enc(o.value)} disabled={o.disabled} icon={signs ? (o.icon ?? null) : false}>
                  {o.label}
                </SelectItem>
              ))}
        </SelectContent>
      </UiSelect>
    </span>
  );
}
