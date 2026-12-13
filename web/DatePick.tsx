// The app's own date and time pickers (instead of the browser's native date and time inputs, which look different in
// every browser): DatePick is a button that opens a month calendar with quick days; TimePick is a Select with times.
// Labels and placeholders come in English (the callers' keys) and are translated here.
import { useId, useMemo, useRef, useState } from "react";
import { I } from "./icons.tsx";
import { Button, Chip, IconButton, Select } from "./ui.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { langLocale, useLang, useT } from "./i18n.ts";
import { dayKey, dayLabel, monthGrid, parseDay as parse, plusDays as plus, timeOptions } from "./calendar.ts";

export function DatePick({ value, onChange, ariaLabel = "Date", placeholder = "Set date", className = "" }: { value: string; onChange: (v: string) => void; ariaLabel?: string; placeholder?: string; className?: string }) {
  const tr = useT();
  const [lang] = useLang();
  const loc = lang === "en" ? undefined : langLocale(lang);
  const [open, setOpen] = useState(false);
  const sel = parse(value);
  const today = new Date();
  const [hi, setHi] = useState<Date>(sel ?? today);
  const [month, setMonth] = useState<Date>(sel ?? today);
  const uid = useId();
  const grid = useRef<HTMLDivElement>(null);
  const days = useMemo(() => monthGrid(month), [month]);
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => plus(new Date(2024, 0, 1), i).toLocaleDateString(loc, { weekday: "narrow" })), [loc]);
  const show = () => {
    const d = sel ?? today;
    setHi(d);
    setMonth(d);
    setOpen(true);
  };
  const pick = (d: Date | null) => {
    setOpen(false);
    const v = d ? dayKey(d) : "";
    if (v !== value) onChange(v);
  };
  const move = (n: number) => {
    const d = plus(hi, n);
    setHi(d);
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) setMonth(d);
  };
  const shiftMonth = (n: number) => {
    const m = new Date(month.getFullYear(), month.getMonth() + n, 1);
    setMonth(m);
    setHi(new Date(m.getFullYear(), m.getMonth(), Math.min(hi.getDate(), new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate())));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const k: Record<string, () => void> = {
      ArrowLeft: () => move(-1),
      ArrowRight: () => move(1),
      ArrowUp: () => move(-7),
      ArrowDown: () => move(7),
      PageUp: () => shiftMonth(-1),
      PageDown: () => shiftMonth(1),
      Enter: () => pick(hi),
      " ": () => pick(hi),
      Escape: () => setOpen(false),
    };
    if (k[e.key]) {
      e.preventDefault();
      e.stopPropagation();
      k[e.key]();
    }
  };
  const tk = dayKey(today);
  const quick: [string, Date][] = [
    ["Today", today],
    ["Tomorrow", plus(today, 1)],
    ["Next week", plus(today, 7 - ((today.getDay() + 6) % 7))],
  ];
  // shadcn's Popover: Radix places the calendar below the button (above when there is no room), keeps it in the
  // window, closes it on Esc or a click outside and gives the focus back to the button. The grid takes the focus.
  return (
    <span className={`select date-pick ${open ? "open" : ""} ${className}`}>
      <Popover open={open} onOpenChange={(o) => (o ? show() : setOpen(false))}>
        <PopoverTrigger asChild>
          <Button size="sm" className="select-btn" aria-labelledby={`${uid}n ${uid}v`} onKeyDown={(e) => !open && e.key === "ArrowDown" && (e.preventDefault(), show())}>
            <I.calendar />
            <span id={`${uid}n`} hidden>
              {tr(ariaLabel)}
            </span>
            <span id={`${uid}v`} className={`select-val ${value ? "" : "ph"}`}>{value ? dayLabel(value) : tr(placeholder)}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="date-pop" aria-label={tr(ariaLabel)} onOpenAutoFocus={(e) => (e.preventDefault(), grid.current?.focus())}>
          <div className="date-head">
            <IconButton size="sm" className="date-nav" label={tr("Previous month")} onClick={() => shiftMonth(-1)}>
              <span className="flip"><I.chevron /></span>
            </IconButton>
            <b>{month.toLocaleDateString(loc, { month: "long", year: "numeric" })}</b>
            <IconButton size="sm" className="date-nav" label={tr("Next month")} onClick={() => shiftMonth(1)}>
              <I.chevron />
            </IconButton>
          </div>
          <div ref={grid} className="date-grid" role="grid" tabIndex={0} onKeyDown={onKey} aria-activedescendant={`d-${dayKey(hi)}`}>
            {weekdays.map((w, i) => (
              <span key={i} className="date-wd" aria-hidden>{w}</span>
            ))}
            {days.map((d) => {
              const k = dayKey(d);
              const cls = [d.getMonth() !== month.getMonth() && "out", k === tk && "today", value === k && "on", k === dayKey(hi) && "hi"].filter(Boolean).join(" ");
              return (
                // design-lint: allow a day cell of the calendar grid (role gridcell, roving focus via aria-activedescendant)
                <button type="button" key={k} id={`d-${k}`} tabIndex={-1} role="gridcell" aria-selected={value === k} className={`date-day ${cls}`} onMouseEnter={() => setHi(d)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(d)}>
                  {d.getDate()}
                </button>
              );
            })}
          </div>
          <div className="date-quick">
            {quick.map(([l, d]) => (
              <Chip key={l} on={value === dayKey(d)} onClick={() => pick(d)}>{tr(l)}</Chip>
            ))}
            {value && (
              <Button variant="ghost" size="sm" className="date-clear" onClick={() => pick(null)}>{tr("Clear")}</Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}

export function TimePick({ value, onChange, ariaLabel = "Time", empty = "No time", disabled }: { value: string; onChange: (v: string) => void; ariaLabel?: string; empty?: string; disabled?: boolean }) {
  const tr = useT();
  const opts = [{ value: "", label: tr(empty) }, ...timeOptions(value).map((t) => ({ value: t, label: t }))];
  return <Select className="time-pick" value={value} options={opts} onChange={onChange} ariaLabel={tr(ariaLabel)} disabled={disabled} />;
}
