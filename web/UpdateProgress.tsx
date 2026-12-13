// The update panel top right: Update Now's steps from the click until the new version runs (web/updateprogress.ts).
// Its steps, a progress bar (the download's real bytes or percent where known, else a moving bar for the step), what
// happens right now and how long it has been running. It stays until the update ends; a failure stays until closed.
import { useEffect, useState } from "react";
import { updateView, type UpdateFeed } from "./updateprogress.ts";
import { Button, CloseX, Dot, Progress, Kbd } from "./ui.tsx";
import { useT } from "./i18n.ts";

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function UpdatePanel({ feed, startedAt, onClose, onRetry }: { feed: UpdateFeed; startedAt: number; onClose: () => void; onRetry?: () => void }) {
  const tr = useT();
  const v = updateView(feed);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (v.tone !== "busy") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [v.tone]);
  return (
    <div className={`update-panel ${v.tone}`} role="status" aria-live="polite">
      <div className="up-head">
        <Dot tone={v.tone === "done" ? "ok" : v.tone === "failed" ? "bad" : "info"} pulse={v.tone === "busy"} />
        <strong>{v.title}</strong>
        {v.tone === "busy" && <span className="up-clock">{clock(now - startedAt)}</span>}
        <CloseX label={tr("Close")} tip={v.tone === "busy" ? tr("Hide · it goes on, ⇧U shows it again") : tr("Close")} onClick={onClose} />
      </div>
      <ol className="up-steps">
        {v.steps.map((s) => (
          <li key={s.label} className={`up-${s.state}`}>
            {s.label}
          </li>
        ))}
      </ol>
      <Progress value={v.percent} tone={v.tone === "done" ? "ok" : v.tone === "failed" ? "bad" : "info"} moving={v.moving} label={tr("Update progress")} />
      <div className="up-line">
        <span>{v.line}</span>
        {v.detail && <span className="up-detail">{v.detail}</span>}
      </div>
      {v.tone === "failed" && onRetry && (
        <Button size="sm" onClick={onRetry} data-tip={tr("Try again · ⇧U")}>
          {tr("Try again")} <Kbd>⇧U</Kbd>
        </Button>
      )}
    </div>
  );
}
