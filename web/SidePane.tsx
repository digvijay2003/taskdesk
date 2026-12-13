// The task folder's Changes, its Files and the files opened from them: tabs of the right panel (RightPanel.tsx). A
// markdown file shows rendered or as source; Edit saves by itself while typing. The rules are in sidepane.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Changes, type FileList, type FileText } from "./api.ts";
import { I } from "./icons.tsx";
import { Md } from "./md.tsx";
import { useT } from "./i18n.ts";
import { baseName, crumbs, humanSize, isMarkdown, joinPath, splitDiff, statusWord, type FileDiff } from "./sidepane.ts";
import { Button, IconButton, Segmented, SkeletonRows } from "./ui.tsx";
import { Textarea } from "./components/ui/textarea.tsx";

// The Files tab keeps its folder per task while it is open (a breadcrumb in a file tab can set it).
const dirs = new Map<string, string>();
const dirListeners = new Set<() => void>();
export function setDir(taskId: string, path: string) {
  dirs.set(taskId, path);
  dirListeners.forEach((f) => f());
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    load()
      .then((d) => live && setData(d))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, seq]);
  return { data, error, reload: () => setSeq((s) => s + 1) };
}

function Crumbs({ folder, path, onDir }: { folder: string; path: string; onDir: (p: string) => void }) {
  const tr = useT();
  return (
    <nav className="sp-crumbs" aria-label={tr("Path")}>
      <Button variant="ghost" size="sm" onClick={() => onDir("")}>
        {folder}
      </Button>
      {crumbs(path).map((c) => (
        <span key={c.path}>
          <span className="sp-sep">/</span>
          <Button variant="ghost" size="sm" onClick={() => onDir(c.path)}>
            {c.name}
          </Button>
        </span>
      ))}
    </nav>
  );
}

export function ChangesView({ taskId, onOpen }: { taskId: string; onOpen: (path: string) => void }) {
  const tr = useT();
  const { data, error, reload } = useLoad<Changes>(() => api.changes(taskId), [taskId]);
  // While it shows: again every 10 s, so the agent's edits come in.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && reload(), 10_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  if (error) return <p className="sp-note">{error}</p>;
  if (!data) return <SkeletonRows rows={4} className="sp-note" label={tr("Loading…")} />;
  if (!data.repo) return <p className="sp-note muted">{tr("This folder is not a git repository.")}</p>;
  if (!data.files.length) return <p className="sp-note muted">{tr("No changes. The working tree matches the last commit.")}</p>;
  const diffs = new Map<string, FileDiff>(splitDiff(data.diff).map((d) => [d.path, d]));
  const adds = [...diffs.values()].reduce((n, d) => n + d.adds, 0);
  const dels = [...diffs.values()].reduce((n, d) => n + d.dels, 0);
  return (
    <div className="sp-changes">
      <div className="sp-bar">
        <span>
          {data.files.length === 1 ? tr("{n} file changed", { n: 1 }) : tr("{n} files changed", { n: data.files.length })}
        </span>
        <span className="diff-add">+{adds}</span>
        <span className="diff-del">−{dels}</span>
        <span className="sp-fill" />
        <IconButton onClick={reload} tip={tr("Reload")} label={tr("Reload")}>
          <I.reload />
        </IconButton>
      </div>
      {data.files.map((f) => {
        const d = diffs.get(f.path);
        const shut = folded.has(f.path);
        return (
          <section key={f.path} className="sp-diff">
            <header>
              <IconButton
                size="sm"
                className="sp-fold"
                label={tr("Show the changes of {path}", { path: f.path })}
                tip={shut ? tr("Show the changes") : tr("Hide the changes")}
                aria-expanded={!shut}
                onClick={() => setFolded((s) => {
                  const n = new Set(s);
                  if (n.has(f.path)) n.delete(f.path);
                  else n.add(f.path);
                  return n;
                })}
              >
                <I.chevron />
              </IconButton>
              <Button variant="ghost" size="sm" className="sp-path" onClick={() => onOpen(f.path)} title={tr("Open the file")}>
                <span>{f.path}</span>
              </Button>
              <span className="sp-status">{tr(statusWord(f.status))}</span>
              {d && (
                <>
                  <span className="diff-add">+{d.adds}</span>
                  <span className="diff-del">−{d.dels}</span>
                </>
              )}
            </header>
            {!shut && d && (
              <pre className="sp-lines">
                {d.lines.map((l, i) => (
                  <div key={i} className={`dl-${l.kind}`}>
                    <span className="dl-mark">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>
                    {l.kind === "meta" ? tr(l.text) : l.text || " "}
                  </div>
                ))}
              </pre>
            )}
            {!shut && !d && f.status === "??" && <p className="sp-note muted">{tr("New file, not added to git yet. Open it to see it.")}</p>}
          </section>
        );
      })}
      {data.cut && <p className="sp-note muted">{tr("The diff is long: the rest is cut off here.")}</p>}
    </div>
  );
}

export function FilesView({ taskId, folder, onOpen }: { taskId: string; folder: string; onOpen: (path: string) => void }) {
  const tr = useT();
  const [dir, setDirState] = useState(dirs.get(taskId) ?? "");
  useEffect(() => {
    const f = () => setDirState(dirs.get(taskId) ?? "");
    dirListeners.add(f);
    return () => void dirListeners.delete(f);
  }, [taskId]);
  const go = (p: string) => setDir(taskId, p);
  const { data, error, reload } = useLoad<FileList | FileText>(() => api.files(taskId, dir), [taskId, dir]);
  const list = data?.kind === "dir" ? data : null;
  return (
    <div className="sp-files">
      <div className="sp-bar">
        <Crumbs folder={folder} path={dir} onDir={go} />
        <span className="sp-fill" />
        <IconButton onClick={reload} tip={tr("Reload")} label={tr("Reload")}>
          <I.reload />
        </IconButton>
      </div>
      {error && <p className="sp-note">{error}</p>}
      {!error && !list && <SkeletonRows rows={6} meta={false} className="sp-note" label={tr("Loading…")} />}
      {list && !list.entries.length && <p className="sp-note muted">{tr("This folder is empty.")}</p>}
      {list && (
        <ul className="sp-list">
          {list.entries.map((e) => (
            <li key={e.name}>
              <button type="button" onClick={() => (e.dir ? go(joinPath(dir, e.name)) : onOpen(joinPath(dir, e.name)))}>
                {e.dir ? <I.folder /> : <I.code />}
                <span className="sp-name">{e.name}</span>
                {!e.dir && <span className="sp-size">{humanSize(e.size)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {list?.more && <p className="sp-note muted">{tr("More files than shown here.")}</p>}
    </div>
  );
}

type Save = "idle" | "saving" | "saved" | "error";

export function FileView({ taskId, folder, path, onFolder }: { taskId: string; folder: string; path: string; onFolder: (p: string) => void }) {
  const tr = useT();
  const { data, error, reload } = useLoad<FileList | FileText>(() => api.files(taskId, path), [taskId, path]);
  const file = data?.kind === "file" ? data : null;
  const md = isMarkdown(path);
  const [mode, setMode] = useState<"view" | "source" | "edit">(md ? "view" : "source");
  const [text, setText] = useState<string | null>(null);
  const [save, setSave] = useState<Save>("idle");
  const [saveError, setSaveError] = useState("");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string | null>(null);
  // The file's time on disk when it was read or last saved: a save is refused when the agent changed it since.
  const base = useRef(0);
  useEffect(() => {
    if (file?.text != null && pending.current === null) {
      setText(file.text);
      base.current = file.mtime;
      setSave("idle");
    }
  }, [file]);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const body = pending.current;
    if (body === null) return;
    setSave("saving");
    try {
      const r = await api.saveFile(taskId, path, body, base.current);
      base.current = r.mtime;
      if (pending.current === body) pending.current = null;
      setSave("saved");
      setSaveError("");
    } catch (e) {
      setSave("error");
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  }, [taskId, path]);
  // Leaving the file (another tab, closing the pane) saves what is still waiting.
  useEffect(() => () => void flush(), [flush]);

  const edit = (v: string) => {
    setText(v);
    pending.current = v;
    setSave("idle");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 700);
  };
  const copy = () => {
    if (text == null) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="sp-file">
      <div className="sp-bar">
        <Crumbs folder={folder} path={path} onDir={(p) => (p === path ? undefined : onFolder(p))} />
        <span className="sp-fill" />
        {save !== "idle" && <span className={`sp-save ${save}${save === "saving" ? " td-shimmer-text" : ""}`}>{save === "saving" ? tr("Saving…") : save === "saved" ? tr("Saved") : tr("Not saved")}</span>}
        {file?.text != null && (
          <Segmented
            className="sp-modes"
            label={tr("View")}
            value={mode}
            onChange={setMode}
            options={[
              ...(md ? [{ value: "view" as const, label: tr("Rendered") }] : []),
              { value: "source" as const, label: tr("Source") },
              { value: "edit" as const, label: <><I.pencil /> {tr("Edit")}</> },
            ]}
          />
        )}
        <IconButton onClick={copy} disabled={text == null} tip={copied ? tr("Copied") : tr("Copy the file")} label={tr("Copy the file")}>
          {copied ? <I.check /> : <I.copy />}
        </IconButton>
        <IconButton
          onClick={() => {
            // After a refused save: drop the unsaved text and read the file again.
            if (save === "error") pending.current = null;
            if (pending.current === null) reload();
          }}
          tip={save === "error" ? tr("Reload from disk (drops your unsaved edit)") : tr("Reload from disk")} label={tr("Reload from disk")}
        >
          <I.reload />
        </IconButton>
      </div>
      {save === "error" && <p className="sp-note">{saveError || tr("The file could not be saved.")}</p>}
      {error && <p className="sp-note">{error}</p>}
      {!error && !file && <SkeletonRows rows={8} meta={false} className="sp-note" label={tr("Loading…")} />}
      {file?.binary && <p className="sp-note muted">{tr("{name} is a binary file ({size}).", { name: baseName(path), size: humanSize(file.size) })}</p>}
      {file?.tooBig && !file.binary && <p className="sp-note muted">{tr("{name} is too big to show here ({size}).", { name: baseName(path), size: humanSize(file.size) })}</p>}
      {text != null && mode === "view" && <Md className="sp-md" text={text} />}
      {text != null && mode === "source" && <pre className="sp-source">{text}</pre>}
      {text != null && mode === "edit" && (
        <Textarea bare className="sp-edit" value={text} onChange={(e) => edit(e.target.value)} onBlur={() => void flush()} spellCheck={md} aria-label={tr("Edit {name}", { name: baseName(path) })} />
      )}
    </div>
  );
}
