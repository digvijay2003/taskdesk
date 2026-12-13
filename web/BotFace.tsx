// A Bot's icon, like a project's icon in Claude Code for desktop: one drawn glyph in one color, no background tile.
// A face is "g:<glyph>:<color>" (color optional; none = the text color). Older Bots keep their emoji, drawn as before.
// BotFaceEdit adds the inline picker: hover (or focus) the icon and the colors and glyphs open below it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Chip } from "./ui.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { useT } from "./i18n.ts";

/** The glyphs: thin outlines on a 24 grid (1.5 stroke, round caps, no fills), like the desktop app's project icons. */
const GLYPHS: Record<string, ReactNode> = {
  flask: <path d="M9.5 3h5M10 3v6.2L4.8 18.3A1.8 1.8 0 0 0 6.4 21h11.2a1.8 1.8 0 0 0 1.6-2.7L14 9.2V3M7.2 15h9.6" />,
  coffee: <><path d="M4.5 9h12v4.5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z" /><path d="M16.5 10.5h1.2a2.3 2.3 0 0 1 0 4.6h-1.5M8 3.5v2.5M11.5 3.5v2.5" /></>,
  bell: <><path d="M3.5 18h17M5 18a7 7 0 0 1 14 0" /><path d="M12 8.5V11M2.5 21h19" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M8 3v4M16 3v4M3.5 10h17" /></>,
  checklist: <><path d="M3.5 6.5l1.8 1.8 3.2-3.5" /><circle cx="6" cy="17" r="2.2" /><path d="M12.5 7h8M12.5 17h8" /></>,
  timer: <><circle cx="12" cy="13.5" r="7.5" /><path d="M9.5 2.5h5M12 13.5l3-3" /></>,
  note: <><path d="M6.5 3.5h11a3 3 0 0 1 3 3V14l-6.5 6.5H6.5a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3z" /><path d="M14 20.5V16a2 2 0 0 1 2-2h4.5" /></>,
  heart: <path d="M12 20.5s-8.5-5-8.5-11A4.7 4.7 0 0 1 12 6.9a4.7 4.7 0 0 1 8.5 2.6c0 6-8.5 11-8.5 11z" />,
  bolt: <path d="M13.5 2.5L5 13.5h6l-1 8 8.5-11h-6z" />,
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />,
  inbox: <><path d="M3.5 13.5l2.6-7.2A2 2 0 0 1 8 5h8a2 2 0 0 1 1.9 1.3l2.6 7.2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /><path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5" /></>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5c.9 1.4 2.1 2.1 3.5 2.1s2.6-.7 3.5-2.1M9 9.5h.01M15 9.5h.01" /></>,
  ghost: <><path d="M5 20.5V11a7 7 0 0 1 14 0v9.5l-2.3-2-2.3 2-2.4-2-2.4 2-2.3-2z" /><path d="M9.5 10.5h.01M14.5 10.5h.01" /></>,
  owl: <><path d="M5 4.5l2.5 2h9l2.5-2v10a7 7 0 0 1-7 7 7 7 0 0 1-7-7z" /><circle cx="9.2" cy="11" r="2" /><circle cx="14.8" cy="11" r="2" /><path d="M12 13.5v1.5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  moon: <><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /><path d="M17 3.5v3M15.5 5h3" /></>,
  cloud: <path d="M7 19a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.9 9.6 4.7 4.7 0 0 1 17.5 19z" />,
  home: <><path d="M3.5 10.5L12 3.5l8.5 7V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19z" /><path d="M9.5 20.5v-6h5v6" /></>,
  gift: <><rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v7a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7M12 8v12.5M12 8C10.5 4 7 4 7 6s3 2 5 2zm0 0c1.5-4 5-4 5-2s-3 2-5 2z" /></>,
  ticket: <><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M14 6v2M14 11v2M14 16v2" /></>,
  book: <><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z" /><path d="M12 6.5v13" /></>,
  cap: <><path d="M12 4.5L2 9.5l10 5 10-5z" /><path d="M6 11.5v4.5c1.5 1.8 3.8 2.5 6 2.5s4.5-.7 6-2.5v-4.5M22 9.5v5" /></>,
  atom: <><ellipse cx="12" cy="12" rx="9.5" ry="3.8" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(60 12 12)" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(120 12 12)" /><path d="M12 12h.01" /></>,
  dna: <path d="M8 2.5c0 5 8 4.5 8 9.5s-8 4.5-8 9.5M16 2.5c0 5-8 4.5-8 9.5s8 4.5 8 9.5M9 5h6M8.2 12h7.6M9 19h6" />,
  planet: <><circle cx="12" cy="12" r="5.5" /><ellipse cx="12" cy="12" rx="10.5" ry="3.2" transform="rotate(-22 12 12)" /></>,
  bulb: <><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.200 1 2V16h5v-.1c0-.8.4-1.500 1-2A6 6 0 0 0 12 3z" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2.200-.6-1.300.2-2.300 1.500-2.300H17a4 4 0 0 0 4-4C21 6.500 17 3 12 3z" /><path d="M7.500 11.500h.01M10.500 7.500h.01M15.500 8h.01" /></>,
  brush: <><path d="M18.4 2.8a2 2 0 0 1 2.8 2.8L12 14.8 9.2 12z" /><path d="M9.2 12C6.9 12 5.2 13.7 5.2 16c0 2-1.5 3-2.7 3.5 1.400.9 3.400 1.500 5.500 1.500 3 0 5-2 5-4.700" /></>,
};

export const GLYPH_NAMES = Object.keys(GLYPHS);

/** The colors of the picker (the first row of the desktop app); "" is the text color. */
export const FACE_COLORS: { id: string; css: string }[] = [
  { id: "red", css: "#d65a55" },
  { id: "orange", css: "#d9784a" },
  { id: "yellow", css: "#e5a840" },
  { id: "green", css: "#669f4f" },
  { id: "teal", css: "#54998a" },
  { id: "blue", css: "#5b8fd9" },
  { id: "purple", css: "#7a67cc" },
  { id: "pink", css: "#c25a85" },
];

export function parseFace(face: string): { glyph: string; color: string } | null {
  const m = /^g:([a-z]+)(?::([a-z]*))?$/.exec(face);
  return m && GLYPHS[m[1]] ? { glyph: m[1], color: m[2] ?? "" } : null;
}

export const makeFace = (glyph: string, color: string) => `g:${glyph}${color ? `:${color}` : ""}`;

/** The text form of a face for sentences ("Take over ... ?", titles): empty for a drawn glyph. */
export const faceText = (face: string) => (parseFace(face) ? "" : face);

export function BotFace({ face, size }: { face: string; size?: number }) {
  const g = parseFace(face);
  if (!g) return <>{face}</>;
  const css = FACE_COLORS.find((c) => c.id === g.color)?.css;
  return (
    <svg className="bot-glyph" width={size ?? "1em"} height={size ?? "1em"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color: css ?? "currentColor" }}>
      {GLYPHS[g.glyph]}
    </svg>
  );
}

/** The colors and glyphs to pick from. */
export function FacePicker({ face, onPick }: { face: string; onPick: (f: string) => void }) {
  const tr = useT();
  const cur = parseFace(face) ?? { glyph: "", color: "" };
  const glyph = cur.glyph || "ghost";
  return (
    <div className="face-picker">
      <div className="face-colors" role="radiogroup" aria-label={tr("Color")}>
        {FACE_COLORS.map((c) => (
          <Chip key={c.id} radio square on={cur.color === c.id} aria-label={c.id} style={{ background: c.css }} onClick={() => onPick(makeFace(glyph, c.id))} />
        ))}
        <Chip radio square on={!!cur.glyph && !cur.color} aria-label={tr("No color")} className="none" onClick={() => onPick(makeFace(glyph, ""))}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></svg>
        </Chip>
      </div>
      <div className="face-glyphs" role="radiogroup" aria-label={tr("Icon")}>
        {GLYPH_NAMES.map((n) => (
          <Chip key={n} radio square on={cur.glyph === n} aria-label={n} onClick={() => onPick(makeFace(n, cur.color))}>
            <BotFace face={makeFace(n, "")} size={20} />
          </Chip>
        ))}
      </div>
    </div>
  );
}

/** The icon with the inline picker: hover the icon (or click it, or Enter on it) and the picker opens below it in a
 *  Popover; a pick is saved at once. Radix keeps it on screen, closes it on Esc or a click outside, and a click or key
 *  open moves the focus into it (a hover open leaves the focus where it is). */
export function BotFaceEdit({ face, onPick, size, className }: { face: string; onPick: (f: string) => void; size?: number; className?: string }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  // The face picked here shows at once and is the base of the next pick: the Bot list catches up only after the save.
  const [shown, setShown] = useState(face);
  useEffect(() => setShown(face), [face]);
  const pick = (f: string) => {
    setShown(f);
    onPick(f);
  };
  const t = useRef<number>(0);
  const byHover = useRef(false);
  const show = () => {
    window.clearTimeout(t.current);
    if (!open) byHover.current = true;
    setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(t.current);
    if (byHover.current) t.current = window.setTimeout(() => setOpen(false), 180);
  };
  useEffect(() => () => window.clearTimeout(t.current), []);
  return (
    <span className="face-edit" onMouseEnter={show} onMouseLeave={hide}>
      <Popover
        open={open}
        onOpenChange={(o) => {
          window.clearTimeout(t.current);
          byHover.current = false;
          setOpen(o);
        }}
      >
        <PopoverTrigger asChild>
          <Button variant="ghost" className={`face-edit-btn ${className ?? ""}`} aria-label={tr("Change the icon")}>
            <BotFace face={shown} size={size} />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="face-pop" aria-label={tr("Change the icon")} onMouseEnter={show} onMouseLeave={hide} onClick={(e) => e.stopPropagation()} onOpenAutoFocus={(e) => byHover.current && e.preventDefault()}>
          <FacePicker face={shown} onPick={pick} />
        </PopoverContent>
      </Popover>
    </span>
  );
}
