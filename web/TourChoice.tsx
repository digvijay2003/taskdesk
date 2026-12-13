// The welcome tour's choice card: a big radio with a title, a short text and its key. Every choice of the tour uses
// this one part (where agents live, how to set up the server, the provider, computer use), so it is the only place
// that draws the card. It stays a <button>: the whole card is the click target (a radio card, or with `multi` a
// checkbox card in a group where several may be picked), with the focus ring of .tour-use:focus-visible.
import { ariaKeys } from './keys.ts';
import type { ReactNode } from 'react';
import { Kbd } from './ui.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './components/ui/collapsible.tsx';
import { I } from './icons.tsx';

export function TourChoice({ on, k, title, children, onPick, className = '', icon, badge, disabled, multi = false }: { on: boolean; multi?: boolean; k?: string; title: string; children?: ReactNode; onPick: () => void; className?: string; icon?: ReactNode; badge?: ReactNode; disabled?: boolean }) {
  return (
    // design-lint: allow the tour's one choice card (a radio with a title and a text), shared by every tour choice
    <button type="button" role={multi ? "checkbox" : "radio"} aria-checked={on} aria-disabled={disabled || undefined} className={`tour-use ${on ? 'on' : ''} ${disabled ? 'off' : ''} ${className}`} onClick={onPick} title={k ? `${title} (${k})` : title} aria-keyshortcuts={ariaKeys(k)}>
      {icon && <span className="tour-use-icon">{icon}</span>}
      {k && <Kbd hint>{k}</Kbd>}
      <b>
        {title}
        {badge}
      </b>
      {children && <span>{children}</span>}
    </button>
  );
}

/** The tour's "Other ways to sign in" / "Details": a quiet line that opens more below it (shadcn's Collapsible: a
 *  button with aria-expanded, Enter or Space toggles it). `open` + `onOpenChange` make it controlled. */
export function TourMore({ summary, defaultOpen, open, onOpenChange, className = '', children }: { summary: ReactNode; defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; className?: string; children: ReactNode }) {
  return (
    <Collapsible className={`tm-alternatives ${className}`} defaultOpen={defaultOpen} open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="tm-alt-head">
        <I.chevron />
        {summary}
      </CollapsibleTrigger>
      <CollapsibleContent className="tm-alt-body">{children}</CollapsibleContent>
    </Collapsible>
  );
}
