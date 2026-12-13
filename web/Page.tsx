// A page with its own address (web/route.ts): the big screens that were dialogs (Hire a Bot, a Bot's settings). It
// takes the chat's place, the sidebar stays. A back link on top, the title, and the content in one card. Esc and Back go back; the page's
// own component handles Esc (it may close something inside first) and calls onBack.
import type { ReactNode } from "react";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { Button } from "./ui.tsx";

export function Page({
  title,
  lede,
  onBack,
  back = true,
  label,
  className = "",
  children,
}: {
  title: ReactNode;
  lede?: ReactNode;
  onBack: () => void;
  /** The Back button on top: only for settings-like pages (a Bot's settings, Hire a Bot). Lists like Later,
   *  Workflows and To-dos are places of their own, reached from the sidebar: no Back button (Esc still goes back). */
  back?: boolean;
  /** For screen readers when the title is not plain text. */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const tr = useT();
  return (
    <section className={`page ${className}`} aria-label={label ?? (typeof title === "string" ? title : undefined)}>
      <header className="page-top">
        {back && (
          <Button variant="ghost" size="sm" className="page-back" onClick={onBack} data-tip={tr("Back · esc")}>
            <I.back />
            <span>{tr("Back")}</span>
          </Button>
        )}
      </header>
      <div className="page-scroll">
        <div className="page-col">
          <div className="page-head">
            <h1>{title}</h1>
            {lede && <p className="page-lede">{lede}</p>}
          </div>
          <div className="page-card">{children}</div>
        </div>
      </div>
    </section>
  );
}
