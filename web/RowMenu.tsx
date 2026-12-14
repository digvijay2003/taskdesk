// A row's actions for the quiet lists of Settings (Models, Places, Connectors, Your Mac).
// A wide row shows them as direct buttons; only a narrow row folds them into a ⋯ menu.
import { ariaKeys } from './keys.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { I } from './icons.tsx';
import { useT } from './i18n.ts';
import { Button, IconButton, Kbd } from './ui.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu.tsx';

/** `keys`: the item's key, shown at its right (keyboard first). `icon`: a short sign for the direct button
 * (↑ ↓), the label then goes into its tooltip. `disabled`: shown greyed as a direct button (keeps the
 * columns of a list in line), left out of the menu. `movesFocus`: the item opens something in place that takes the
 * focus itself (an inline confirm), so the menu does not give it back to its ⋯ button. */
export type Item = { label: string; danger?: boolean; confirm?: string; keys?: string; icon?: string; disabled?: boolean; movesFocus?: boolean; run: () => void };

/** Room the row's own content needs besides the buttons (name, badges, usage). */
const ROW_CONTENT = 720;
const buttonWidth = (it: Item) => (it.icon ? 28 : it.label.length * 6.6 + 22) + 4;

/** A row's actions: direct buttons when the row has room, else a ⋯ menu. A dangerous item asks once
 * more in place ("Remove" → "Click again to remove"). */
/** `menu`: always the ⋯ menu, also on a wide row (a card's corner). */
export function RowMenu({ items, label, menu = false }: { items: Item[]; label: string; menu?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState<string | null>(null);
  const focusMoves = useRef(false);
  const [wide, setWide] = useState(true);
  const ref = useRef<HTMLSpanElement>(null);
  const need = ROW_CONTENT + items.reduce((n, it) => n + buttonWidth(it), 0);
  useLayoutEffect(() => {
    const row = ref.current?.closest('.mrow-main, .mrow') as HTMLElement | null;
    if (!row) return;
    const check = () => setWide(row.clientWidth >= need);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(row);
    return () => ro.disconnect();
  }, [need]);
  useEffect(() => {
    if (!armed || open) return;
    const t = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(t);
  }, [armed, open]);
  if (!items.length) return null;
  if (wide && !menu)
    return (
      <span className="rowacts" ref={ref} onMouseLeave={() => setArmed(null)}>
        {items.map((it) => (
          <Button
            key={it.label}
            variant="ghost"
            size="sm"
            className={`rowact ${it.icon ? 'icon' : ''} ${it.danger ? 'danger' : ''} ${armed === it.label ? 'armed' : ''}`}
            disabled={it.disabled}
            aria-label={`${it.label}: ${label}`}
            data-tip={it.icon || it.keys ? `${it.label}${it.keys ? ` · ${it.keys}` : ''}` : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (it.confirm && armed !== it.label) return setArmed(it.label);
              setArmed(null);
              it.run();
            }}
          >
            {armed === it.label ? it.confirm : it.icon ?? it.label}
          </Button>
        ))}
      </span>
    );
  const shown = items.filter((it) => !it.disabled);
  if (!shown.length) return null;
  return (
    <span className="rowmenu" ref={ref}>
      <DropdownMenu open={open} onOpenChange={(o) => (setOpen(o), o || setArmed(null))}>
        <DropdownMenuTrigger asChild>
          <IconButton size="sm" label={tr('More for {label}', { label })} tip={tr('More')}>
            <I.more />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-label={tr('More for {label}', { label })}
          // An item that opens something in place (an inline confirm) moves the focus there itself: the menu then does
          // not give it back to its button.
          onCloseAutoFocus={(e) => {
            if (focusMoves.current) e.preventDefault();
            focusMoves.current = false;
          }}
        >
          {shown.map((it) => (
            <DropdownMenuItem
              key={it.label}
              variant={it.danger ? 'destructive' : undefined}
              onSelect={(e) => {
                // A dangerous item asks once more in place: the menu stays open for the second click.
                if (it.confirm && armed !== it.label) return (e.preventDefault(), setArmed(it.label));
                setArmed(null);
                focusMoves.current = !!it.movesFocus;
                it.run();
              }}
              aria-keyshortcuts={ariaKeys(armed !== it.label && it.keys)}
            >
              {armed === it.label ? it.confirm : it.label}
              {it.keys && armed !== it.label && <Kbd hint>{it.keys}</Kbd>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** True while a ⋯ menu is open: a page's own Esc handler leaves that Esc to the menu. */
export const rowMenuOpen = () => typeof document !== 'undefined' && !!document.querySelector('[data-slot=dropdown-menu-content]');
