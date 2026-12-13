// claude.ai artifacts: a card in the chat and a preview pane next to the chat.
// The pane is an Electron <webview> with its own persistent claude.ai session. The person signs in there once,
// or copies the claude.ai sign-in of a Chrome profile into it (desktop app, through window.taskdeskApp;
// only the Mac's Chrome profiles can be read: Chrome on Windows binds its cookies to Chrome itself).
// claude.ai blocks iframes (CSP frame-ancestors), so outside the desktop app "View" opens a new browser tab.
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { api, type Link } from "./api.ts";
import { I } from "./icons.tsx";
import { Button, Dot, Empty, IconButton, Select, Kbd } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Button as UiButton } from "./components/ui/button.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { linkTarget } from "./mode.ts";
import { openLink, PREVIEW_OK, previewNavKey } from "./links.ts";
import { previewUrlHere } from "./netlinks.ts";
import { FrameHost, framePlace, frameShot, frameSrc, isFilePreview, shownAddress } from "./framehost.ts";
import { pickScript, type Picked } from "./picker.ts";
import { isTyping } from "./typing.ts";
import { t, useT, useTN } from "./i18n.ts";
import { previewAddress, previewFailure, restartAsk } from "./previews.ts";
import { devFixAsk, devServerFor, logTail, type DevServer } from "./devservers.ts";

/** A picked element for a task's reply box (Chat listens): `{ taskId, pick, file }`, `file` its screenshot or null. */
export const PICKED_EVENT = "taskdesk:picked";
/** P, ⌘K "Pick an element in the preview": the shown preview starts or stops picking. */
export const ELEMENT_PICK = "taskdesk:element-pick";
/** ⌥⇧R, ⌘K "Restart the preview's dev server": the shown preview restarts the dev server its page belongs to. */
export const DEV_RESTART = "taskdesk:dev-restart";
/** The key of DEV_RESTART: ⌥⇧R (by key code: ⌥ changes the letter on a Mac). */
export const isDevRestartKey = (e: { altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; code: string }) => e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === "KeyR";
export type PickedDetail = { taskId: string; pick: Picked; file: File | null; note?: string };

export const inElectron = navigator.userAgent.includes("Electron");

type ChromeProfile = { dir: string; name: string; lastUsed: boolean };
type ChromeImport = {
  chromeProfiles: () => Promise<ChromeProfile[]>;
  useChromeSignIn: (dir: string) => Promise<{ ok: boolean; count?: number; error?: string }>;
};
// Only the desktop app on macOS has these two calls (electron/preload.cjs ONLY_ON): elsewhere the pane shows no Chrome row.
const app = (window as Window & { taskdeskApp?: Partial<ChromeImport> }).taskdeskApp;
const desktop: ChromeImport | undefined = app?.chromeProfiles && app.useChromeSignIn ? (app as ChromeImport) : undefined;

/** Copy the claude.ai sign-in of a Chrome profile into the preview session. */
function ChromeSignIn({ onDone }: { onDone: (profile: string) => void }) {
  const tr = useT();
  const [profiles, setProfiles] = useState<ChromeProfile[] | null>(null);
  const [dir, setDir] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    desktop
      ?.chromeProfiles()
      .then((list) => {
        if (!live) return;
        setProfiles(list);
        setDir(list[0]?.dir ?? "");
      })
      .catch(() => live && setProfiles([]));
    return () => {
      live = false;
    };
  }, []);

  if (!desktop) return null;
  if (!profiles) return <span className="preview-signin muted">{tr("Looking for Chrome sign-ins…")}</span>;
  if (!profiles.length) return <span className="preview-signin muted">{tr("No Chrome profile is signed in to claude.ai.")}</span>;

  const go = async () => {
    setBusy(true);
    setError("");
    const r = await desktop.useChromeSignIn(dir).catch((e: unknown) => ({ ok: false, error: String(e) }));
    setBusy(false);
    if (r.ok) onDone(profiles.find((p) => p.dir === dir)?.name ?? dir);
    else setError(r.error || tr("The sign-in could not be copied."));
  };

  return (
    <span className="preview-signin">
      <span>{tr("Use the sign-in of Chrome profile")}</span>
      <Select value={dir} onChange={setDir} disabled={busy} ariaLabel={tr("Chrome profile")} options={profiles.map((p) => ({ value: p.dir, label: p.lastUsed ? tr("{name} (last used)", { name: p.name }) : p.name }))} />
      <Button busy={busy} variant="primary" size="sm" onClick={go} disabled={busy || !dir}>
        {busy ? tr("Copying…") : tr("Use Chrome sign-in")}
      </Button>
      {busy && <span className="preview-hint">{tr("If macOS asks for Keychain access, click “Allow”, not “Always Allow”.")}</span>}
      {error && <span className="preview-error">{error}</span>}
    </span>
  );
}

const ARTIFACT_RE =
  /^https:\/\/(?:claude\.ai\/(?:artifact|artifacts|public\/artifacts)\/|(?:[\w-]+\.)?claude\.site\/artifacts?\/)[\w-]+/i;
const URL_RE =
  /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)<>"'`\]]+)/g;

export const isArtifact = (url: string) => ARTIFACT_RE.test(url);

/** A tailnet page over https: a browser can show it in an <iframe> too (claude.ai refuses frames; localhost is not
 *  this device's, and an https page cannot frame http). */
const TAILNET = /^https:\/\/[\w-]+\.[\w-]+\.ts\.net(:\d+)?(\/|$)/;
/** In an <iframe> (not the desktop app's webview): a task's files everywhere, tailnet pages in a browser. */
/** A share link of the server (server/meshshare.ts) on this page's own origin: `/s/<id>/`, which the server sends on to
 *  the share's tailnet address or serves in a sandbox (a browser; the desktop app shows it in its webview). */
const sharePage = (url: string) => !inElectron && typeof location !== "undefined" && /^\/s\/[a-f0-9]{12,32}(\/|$)/.test(url.startsWith(location.origin) ? url.slice(location.origin.length) : url);
const inFrame = (url: string) => isFilePreview(url) || sharePage(url) || (!inElectron && TAILNET.test(url));
/** A task's files (/preview/…) show in every client, tailnet pages in a browser too; the rest only in the desktop
 *  app's webview (links.ts `PREVIEW_OK`). */
export const canPreview = (url: string) => inFrame(url) || (inElectron && PREVIEW_OK.test(url));

const shortId = (url: string) =>
  url.replace(/[?#].*$/, "").split("/").filter(Boolean).pop() ?? "";

/** Artifact links of a message: card links first, then links in its text. One entry per artifact. */
export function artifactsIn(links: Link[], ...texts: (string | undefined)[]): Link[] {
  const out = new Map<string, Link>();
  for (const l of links) if (isArtifact(l.url) && !out.has(l.url)) out.set(l.url, l);
  for (const text of texts) {
    for (const m of (text ?? "").matchAll(URL_RE)) {
      const url = (m[2] ?? m[3]).replace(/[.,;:]+$/, "");
      if (isArtifact(url) && !out.has(url))
        out.set(url, { label: m[1] ?? "", url });
    }
  }
  return [...out.values()];
}

export type Preview = Link;

/** Opens the preview pane (App listens). Outside the desktop app the artifact opens in a new browser tab. */
export function viewArtifact(l: Link) {
  if (!inElectron && !inFrame(previewUrlHere(l.url, location.origin))) {
    openLink(l.url);
    return;
  }
  window.dispatchEvent(new CustomEvent("taskdesk:artifact", { detail: l }));
}

/** "Open in your browser" or "Open in the server browser" (mode.ts `linkTarget`), one key each. */
const openIn = (tr: (key: string) => string) => (linkTarget() === "your browser" ? tr("Open in your browser") : tr("Open in the server browser"));

export function ArtifactCards({ items }: { items: Link[] }) {
  const tr = useT();
  if (!items.length) return null;
  return (
    <div className="artifacts">
      {items.map((a) => (
        <div className="artifact-card" key={a.url}>
          <span className="artifact-icon">
            <I.artifact />
          </span>
          <UiButton
            type="button"
            variant="ghost"
            className="artifact-main"
            onClick={() => viewArtifact(a)}
            title={a.url}
          >
            <span className="artifact-title">
              {a.label && a.label !== a.url ? a.label : tr("Claude artifact")}
            </span>
            {/* i18n-ignore */}
            <span className="artifact-sub">claude.ai · {shortId(a.url)}</span>
          </UiButton>
          <Button
            variant="primary" size="sm"
            onClick={() => viewArtifact(a)}
            tip={inElectron ? tr("Show next to the chat") : openIn(tr)}
          >
            {tr("View")}
          </Button>
          <UiButton asChild variant="ghost" size="icon" className="icon-btn">
            <a href={a.url} target="_blank" rel="noreferrer" data-here="" data-tip={openIn(tr)} aria-label={openIn(tr)}>
              <I.external />
            </a>
          </UiButton>
        </div>
      ))}
    </div>
  );
}

/** ⌘K "Preview: full screen" toggles the open preview through this event. */
export const PREVIEW_FULL = "taskdesk:preview-full";

type WebviewEl = HTMLElement & {
  reload: () => void;
  getURL: () => string;
  canGoBack: () => boolean;
  goBack: () => void;
  canGoForward: () => boolean;
  goForward: () => void;
  loadURL: (url: string) => Promise<void>;
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>;
  capturePage: (rect?: { x: number; y: number; width: number; height: number }) => Promise<{ toDataURL: () => string; isEmpty: () => boolean }>;
  focus: () => void;
};

/** The screenshot of a picked element: what is in view of it, with a little room around, as a PNG file. */
async function shotOf(wv: WebviewEl, p: Picked, n: number): Promise<File | null> {
  const v = p.visible;
  if (!v) return null;
  try {
    // The page took its overlay away; let it paint once more before the picture.
    await wv.executeJavaScript("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))");
    const pad = 6;
    const x = Math.max(0, v.x - pad);
    const y = Math.max(0, v.y - pad);
    const rect = { x, y, width: Math.min(p.viewport.width - x, v.width + pad * 2), height: Math.min(p.viewport.height - y, v.height + pad * 2) };
    if (rect.width < 1 || rect.height < 1) return null;
    const img = await wv.capturePage(rect);
    if (img.isEmpty()) return null;
    const blob = await (await fetch(img.toDataURL())).blob();
    return new File([blob], `element-${n}.png`, { type: "image/png" });
  } catch {
    return null;
  }
}


/** `onFail`: whether the page failed to load (App forgets such a preview on close, so no chip points to a dead page). */
export function ArtifactPane({ preview: given, onClose, hidden, onFail, taskId }: { preview: Preview; onClose: () => void; hidden?: boolean; onFail?: (failed: boolean) => void; taskId: string }) {
  // A share link (taskdesk://netshare/<id>, web/netlinks.ts) shows at this client's own address for it.
  const preview = useMemo(() => ({ ...given, url: previewUrlHere(given.url, location.origin) }), [given]);
  const tr = useT();
  const tn = useTN();
  const ref = useRef<WebviewEl | null>(null);
  const [title, setTitle] = useState(preview.label || t(isArtifact(preview.url) ? "Claude artifact" : "Preview"));
  const shown = canPreview(preview.url);
  // A task's files: an <iframe> that talks with the page's own script (framehost.ts), not a webview.
  const framed = inFrame(preview.url);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [frameUrl, setFrameUrl] = useState("");
  const [frameKey, setFrameKey] = useState(0);
  // The frame's own history (a sandboxed frame's history is not readable from here): the pages it showed, and where
  // Back and Forward stand in it. `jump` is the page a Back or Forward is loading, so its arrival is no new step.
  const hist = useRef<{ list: string[]; at: number; jump: string | null }>({ list: [], at: -1, jump: null });
  const host = useRef<FrameHost | null>(null);
  // The page has Taskdesk's script (an HTML page; not a PDF or an image): only then can it pick.
  const [talks, setTalks] = useState(false);
  const [loading, setLoading] = useState(shown);
  const [signIn, setSignIn] = useState(false);
  const [account, setAccount] = useState(false);
  const [done, setDone] = useState("");
  // Where the page is: Back, Forward and Start page (the page the agent opened) are on only when they lead somewhere.
  const [nav, setNav] = useState({ back: false, forward: false, away: false });
  // The address bar (like a browser's): the page's address, or what the person types until ↵ or Esc.
  const [here, setHere] = useState("");
  const [typed, setTyped] = useState<string | null>(null);
  // The page did not load (its server is down, a wrong port): say so instead of a blank pane.
  const [failed, setFailed] = useState("");
  // Electron throws when reload() runs before the webview emitted dom-ready. Each new webview (a new address) starts
  // not ready; a Reload before then waits (only one) and runs at dom-ready, and the Reload button is off until then.
  const [ready, setReady] = useState(false);
  const pending = useRef(false);
  const reload = () => {
    if (framed) {
      // The sandboxed page is another origin: load its address again (the iframe anew when it is the start page).
      const f = frameRef.current;
      if (f && frameUrl && frameUrl !== new URL(frameSrc(preview.url), location.href).href) f.src = frameUrl;
      else setFrameKey((k) => k + 1);
      return;
    }
    const wv = ref.current;
    if (!wv) return;
    if (!ready) {
      pending.current = true;
      return;
    }
    try {
      wv.reload();
    } catch {
      pending.current = true;
    }
  };

  // The element picker (picker.ts): P or the pointer button; a click in the page puts the element into the reply box.
  // Each run has its number: a page that navigates away mid-pick never answers, and a late answer of an old run is dropped.
  const [picking, setPicking] = useState(false);
  const run = useRef(0);
  const picked = useRef(0);
  // After each pick: the comment field right at it (like a comment on a design). ↵ adds the pick with the comment to the
  // reply box (the comment may stay empty), esc drops this pick. Picking goes on until Done, P or esc in the page.
  const [ask, setAsk] = useState<{ pick: Picked; done: (note: string | null) => void } | null>(null);
  const askRef = useRef(ask);
  askRef.current = ask;
  const askNote = (pick: Picked) => new Promise<string | null>((done) => setAsk({ pick, done: (note) => (setAsk(null), done(note)) }));
  const stopPick = () => {
    if (!run.current) return;
    run.current = 0;
    setPicking(false);
    ask?.done(null);
    if (framed) host.current?.stop();
    else void ref.current?.executeJavaScript(pickScript({ stop: true })).catch(() => {});
  };
  const startPick = async () => {
    if (framed) return startFramePick();
    const wv = ref.current;
    if (!wv || !ready || run.current) return;
    const mine = Date.now();
    run.current = mine;
    setPicking(true);
    try {
      wv.focus();
      for (;;) {
        const got = (await wv.executeJavaScript(pickScript(), true)) as Picked | null;
        if (run.current !== mine || !got) break;
        const file = await shotOf(wv, got, picked.current + 1);
        const note = await askNote(got);
        if (run.current !== mine) break;
        if (note !== null) {
          picked.current++;
          window.dispatchEvent(new CustomEvent<PickedDetail>(PICKED_EVENT, { detail: { taskId, pick: got, file, note } }));
        }
        // The keys go back to the page (↑ ↓, Enter, Esc) for the next pick.
        setTimeout(() => run.current === mine && wv.focus(), 60);
      }
    } catch {
      // The page went away (navigated, closed): nothing was picked.
    } finally {
      if (run.current === mine) {
        run.current = 0;
        setPicking(false);
      }
    }
  };
  const startFramePick = async () => {
    const h = host.current;
    const f = frameRef.current;
    if (!h || !f || !ready || !talks || run.current) return;
    const mine = Date.now();
    run.current = mine;
    setPicking(true);
    try {
      h.focus();
      for (;;) {
        const got = await h.pick();
        if (run.current !== mine || !got) break;
        // The picture first: frameShot takes it from the window, the comment field must not be in it.
        const file = await frameShot(f, got, picked.current + 1);
        const note = await askNote(got);
        if (run.current !== mine) break;
        if (note !== null) {
          picked.current++;
          window.dispatchEvent(new CustomEvent<PickedDetail>(PICKED_EVENT, { detail: { taskId, pick: got, file, note } }));
        }
        setTimeout(() => run.current === mine && h.focus(), 60);
      }
    } finally {
      if (run.current === mine) {
        run.current = 0;
        setPicking(false);
      }
    }
  };
  // The iframe's talk: its title and address; a new page ends a running pick (its answer never comes).
  useEffect(() => {
    if (!framed) return;
    const h = new FrameHost(() => frameRef.current, {
      onPage: (t, said) => {
        // The page says where it is; it could say anything (a javascript: address for Reload or Open). Only an
        // address under this preview's own token counts.
        const u = framePlace(preview.url, said);
        if (!u) return;
        setTalks(true);
        if (t) setTitle(t.slice(0, 200));
        const hs = hist.current;
        const page = u.split("#")[0];
        if (hs.jump === page) hs.jump = null;
        else if (hs.list[hs.at] !== page) {
          hs.list = [...hs.list.slice(0, hs.at + 1), page];
          hs.at = hs.list.length - 1;
        }
        setFrameUrl((old) => {
          if (old && old.split("#")[0] !== u.split("#")[0] && run.current) {
            run.current = 0;
            setPicking(false);
            h.stop();
          }
          return u;
        });
      },
    });
    host.current = h;
    return () => {
      h.dispose();
      host.current = null;
    };
  }, [framed, preview.url]);
  useEffect(() => {
    if (!framed) return;
    const hs = hist.current;
    setNav({ back: hs.at > 0, forward: hs.at < hs.list.length - 1, away: !!frameUrl && frameUrl.split("#")[0] !== new URL(frameSrc(preview.url), location.href).href.split("#")[0] });
  }, [framed, frameUrl, preview.url]);

  const pickRef = useRef({ startPick, stopPick });
  pickRef.current = { startPick, stopPick };
  const togglePick = () => (run.current ? pickRef.current.stopPick() : void pickRef.current.startPick());
  // P (App) toggles it on the shown preview; Esc in Taskdesk's own page stops it too (in the page the picker has its own).
  useEffect(() => {
    if (hidden || !shown) return;
    const onToggle = () => (run.current ? pickRef.current.stopPick() : void pickRef.current.startPick());
    window.addEventListener(ELEMENT_PICK, onToggle);
    return () => window.removeEventListener(ELEMENT_PICK, onToggle);
  }, [hidden, shown]);
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // In the comment field: only that pick goes; picking goes on.
      if (askRef.current) askRef.current.done(null);
      else pickRef.current.stopPick();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [picking]);
  // Hidden (another task) or another page: the pick ends.
  useEffect(() => {
    if (hidden) pickRef.current.stopPick();
  }, [hidden]);
  useEffect(() => () => pickRef.current.stopPick(), [preview.url]);

  // A new page starts with its label; the same page with a new label keeps the title its page told (a file preview).
  const lastUrl = useRef("");
  useEffect(() => {
    const same = lastUrl.current === preview.url;
    lastUrl.current = preview.url;
    if (same && framed && talks) return;
    setTitle(preview.label || t(isArtifact(preview.url) ? "Claude artifact" : "Preview"));
    if (!same) setLoading(canPreview(preview.url));
  }, [preview.url, preview.label]);

  useEffect(() => {
    setReady(false);
    pending.current = false;
    if (framed) {
      setFrameUrl("");
      hist.current = { list: [], at: -1, jump: null };
      return;
    }
    const wv = ref.current;
    if (!wv) return;
    const onReady = () => {
      setReady(true);
      if (!pending.current) return;
      pending.current = false;
      try {
        wv.reload();
      } catch {
        // detached again
      }
    };
    const onTitle = (e: Event) => {
      const t = String((e as Event & { title?: string }).title ?? "");
      const login = /anmeld|log ?in|sign ?in/i.test(t);
      setSignIn(login);
      if (t && !login && !/^claude( artifact)?$/i.test(t.trim())) setTitle(t.replace(/\s*[|–-]\s*Claude$/, ""));
    };
    const onStart = () => {
      setLoading(true);
      setFailed("");
      // A new page: a running pick is gone with the old one.
      if (run.current) {
        run.current = 0;
        setPicking(false);
      }
    };
    const sync = () => {
      try {
        const url = wv.getURL();
        setNav({ back: wv.canGoBack(), forward: wv.canGoForward(), away: !!url && url !== preview.url });
        if (url) setHere(url);
      } catch {
        // not attached yet
      }
    };
    const onStop = () => {
      setLoading(false);
      sync();
    };
    // -3 is an aborted load (a redirect or a new navigation), not a failure.
    const onFail = (e: Event) => {
      const f = e as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean };
      if (f.isMainFrame === false || f.errorCode === -3) return;
      setFailed(f.errorDescription || "the page did not load");
    };
    // tailscale serve returns HTTP 502 with an empty body when the local dev server is not running: Electron does not
    // emit did-fail-load for HTTP errors, only did-navigate with httpResponseCode. Show the dead-server state instead
    // of a blank white pane.
    const onNavigate = (e: Event) => {
      const code = (e as Event & { httpResponseCode?: number }).httpResponseCode;
      if (code === 502 || code === 503 || code === 504) setFailed(`HTTP_${code}`);
      sync();
    };
    wv.addEventListener("dom-ready", onReady);
    wv.addEventListener("page-title-updated", onTitle);
    wv.addEventListener("did-start-loading", onStart);
    wv.addEventListener("did-stop-loading", onStop);
    wv.addEventListener("did-fail-load", onFail);
    wv.addEventListener("did-navigate", onNavigate);
    wv.addEventListener("did-navigate-in-page", sync);
    return () => {
      wv.removeEventListener("dom-ready", onReady);
      wv.removeEventListener("did-navigate", onNavigate);
      wv.removeEventListener("did-navigate-in-page", sync);
      wv.removeEventListener("page-title-updated", onTitle);
      wv.removeEventListener("did-start-loading", onStart);
      wv.removeEventListener("did-stop-loading", onStop);
      wv.removeEventListener("did-fail-load", onFail);
    };
  }, [preview.url]);

  const go = (to: "back" | "forward" | "start") => {
    if (framed) {
      if (to === "start") return setFrameKey((k) => k + 1);
      const hs = hist.current;
      const at = hs.at + (to === "back" ? -1 : 1);
      const f = frameRef.current;
      if (!f || at < 0 || at >= hs.list.length) return;
      hs.at = at;
      hs.jump = hs.list[at];
      f.src = hs.list[at];
      return;
    }
    const wv = ref.current;
    if (!wv) return;
    try {
      if (to === "back" && wv.canGoBack()) wv.goBack();
      else if (to === "forward" && wv.canGoForward()) wv.goForward();
      else if (to === "start") void wv.loadURL(preview.url).catch(() => {});
    } catch {
      // not attached yet
    }
  };
  const goRef = useRef(go);
  goRef.current = go;

  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  // The dev server this page belongs to (the task's .taskdesk/launch.json, server/devservers.ts): Taskdesk starts and
  // restarts it in one click. Looked up again when the page fails or when entering the chat, so a running server counts.
  const [dev, setDev] = useState<DevServer | null>(null);
  const [devBusy, setDevBusy] = useState<"" | "start" | "restart">("");
  const [devErr, setDevErr] = useState<{ error: string; log: string } | null>(null);
  useEffect(() => {
    setDevErr(null);
    if (framed || !shown || !taskId || !/^https?:\/\//.test(preview.url)) return setDev(null);
    let gone = false;
    api.devServers(taskId).then((l) => !gone && setDev(devServerFor(preview.url, l.servers)), () => !gone && setDev(null));
    return () => {
      gone = true;
    };
  }, [taskId, preview.url, framed, shown, failed !== "", !!hidden]);
  const runDev = async (kind: "start" | "restart") => {
    if (!dev || devBusy) return;
    setDevBusy(kind);
    setDevErr(null);
    try {
      const r = kind === "start" ? await api.devServerStart(taskId, dev.name) : await api.devServerRestart(taskId, dev.name);
      if (r.ok) {
        setFailed("");
        setDev((d) => (d ? { ...d, running: true, url: r.url ?? d.url, port: r.port ?? d.port } : d));
        let moved = false;
        if (r.url && r.url !== preview.url && PREVIEW_OK.test(r.url)) {
          try {
            moved = new URL(r.url).port !== new URL(preview.url).port;
          } catch {
            moved = false;
          }
        }
        if (moved && r.url) void ref.current?.loadURL(r.url).catch(() => {});
        else reload();
      } else setDevErr({ error: r.error ?? tr("The server did not start."), log: logTail(r.log) });
    } catch (e) {
      setDevErr({ error: (e as Error).message, log: "" });
    } finally {
      setDevBusy("");
    }
  };
  const dead = Boolean(failed || (dev && !dev.running));
  useEffect(() => {
    onFail?.(dead);
  }, [dead, onFail]);
  // Returning to a chat whose preview failed to load (e.g. brief offline/reconnect): try reloading once automatically.
  const wasHidden = useRef(!!hidden);
  useEffect(() => {
    const entered = wasHidden.current && !hidden;
    wasHidden.current = !!hidden;
    if (entered && shown && dead) reloadRef.current();
  }, [hidden, shown, dead]);
  useEffect(() => {
    if (hidden || !shown || !dead) return;
    const onOnline = () => reloadRef.current();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [hidden, shown, dead]);
  const runDevRef = useRef(runDev);
  runDevRef.current = runDev;
  useEffect(() => {
    if (hidden || !dev) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || !isDevRestartKey(e)) return;
      e.preventDefault();
      void runDevRef.current("restart");
    };
    const onEv = () => void runDevRef.current("restart");
    window.addEventListener("keydown", onKey);
    window.addEventListener(DEV_RESTART, onEv);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(DEV_RESTART, onEv);
    };
  }, [hidden, dev]);
  // Full screen (the expand button, ⇧V): the pane covers the whole window; Esc or the button again ends it.
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (hidden) setFull(false);
  }, [hidden, preview.url]);
  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      if (e.key === "V" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setFull((f) => !f);
      } else if (e.key === "Escape" && full && !document.querySelector("dialog[open], .modal, .palette")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setFull(false);
      }
    };
    const onToggle = () => setFull((f) => !f);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener(PREVIEW_FULL, onToggle);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener(PREVIEW_FULL, onToggle);
    };
  }, [hidden, full]);
  useEffect(() => {
    if (hidden || !shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const to = previewNavKey(e);
      if (!to) return;
      e.preventDefault();
      goRef.current(to);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden, shown]);

  /** ↵ in the address bar: a task's file page opens in the pane (a path is read in the preview's folder); a web page
   *  opens in the desktop app's webview, else in the person's browser (a sandboxed frame cannot show other sites). */
  const openAddress = (text: string) => {
    const want = text.trim();
    if (!want) return;
    if (framed) {
      const start = new URL(frameSrc(preview.url), location.href);
      const scope = /^\/preview\/[\w-]+\//.exec(start.pathname)?.[0] ?? "/";
      const inside = /^[a-z]+:\/\//i.test(want) ? want : new URL(want.replace(/^\/+/, ""), new URL(scope, start)).href;
      const u = framePlace(preview.url, inside);
      if (u && frameRef.current) {
        frameRef.current.src = u;
        return;
      }
      if (/^https?:\/\//i.test(want)) window.open(want, "_blank");
      return;
    }
    const url = /^[a-z]+:\/\//i.test(want) ? want : /^(localhost|127\.|\[::1\])/.test(want) ? `http://${want}` : `https://${want}`;
    if (!/^https?:\/\//i.test(url)) return;
    try {
      void ref.current?.loadURL(url).catch(() => {});
    } catch {
      // not attached yet
    }
  };
  const current = () => {
    if (framed) return frameUrl || new URL(frameSrc(preview.url), location.href).href;
    try {
      return ref.current?.getURL() || preview.url;
    } catch {
      return preview.url;
    }
  };

  return (
    <aside className={`preview${full ? " full" : ""}`} hidden={hidden}>
      <div className="preview-head">
        <span className="artifact-icon sm">
          <I.artifact />
        </span>
        {shown ? (
          <Input
            className="preview-address"
            value={typed ?? shownAddress(framed ? frameUrl || new URL(frameSrc(preview.url), location.href).href : here || preview.url, preview.url)}
            title={title}
            aria-label={tr("Address")}
            placeholder={tr("Type an address")}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault(); // not also the app's ↵ (it would open the reply box)
                if (typed !== null) openAddress(typed);
                setTyped(null);
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setTyped(null);
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <span className="preview-title" title={preview.url}>
            {title}
          </span>
        )}
        {loading && <span className="art-loading td-shimmer" role="status" aria-label={tr("Loading")} />}
        <IconButton disabled={!nav.back} onClick={() => go("back")} tip={tr("Back · ⌘[ or ⌘←")} label={tr("Back")}>
          <I.back />
        </IconButton>
        <IconButton disabled={!nav.forward} onClick={() => go("forward")} tip={tr("Forward · ⌘] or ⌘→")} label={tr("Forward")}>
          <I.forward />
        </IconButton>
        <IconButton
          
          disabled={!nav.away}
          onClick={() => go("start")}
          tip={tr("Back to the page the agent opened · ⌘↑")} label={tr("Back to the page the agent opened")}
        >
          <I.home />
        </IconButton>
        {desktop && !framed && isArtifact(preview.url) && (
          <IconButton on={account} className={account ? "on" : undefined} onClick={() => setAccount((a) => !a)} label={tr("Change claude.ai account")}>
            <I.user />
          </IconButton>
        )}
        {shown && (
          <IconButton
            on={picking}
            className={picking ? "on" : undefined}
            disabled={!ready || (framed && !talks)}
            onClick={togglePick}
            tip={picking ? tr("Stop picking · esc") : tr("Pick an element for your reply · P")}
            label={picking ? tr("Stop picking") : tr("Pick an element for your reply")}
          >
            <I.pick />
          </IconButton>
        )}
        {dev && (
          <IconButton
            disabled={!!devBusy}
            onClick={() => void runDev("restart")}
            tip={tr("Restart server “{name}” · ⌥⇧R", { name: dev.name })}
            label={tr("Restart server")}
          >
            <I.server />
          </IconButton>
        )}
        <IconButton disabled={!ready} onClick={() => reload()} tip={tr("Reload")} label={tr("Reload")}>
          <I.reload />
        </IconButton>
        <IconButton
          
          onClick={() => window.open(current(), "_blank")}
          tip={tr("Open in your browser")} label={tr("Open in your browser")}
        >
          <I.external />
        </IconButton>
        <IconButton
          on={full}
          className={full ? "on" : undefined}
          onClick={() => setFull((f) => !f)}
          tip={full ? tr("Back next to the chat · ⇧V or Esc") : tr("Full screen · ⇧V")}
          label={full ? tr("Exit full screen") : tr("Full screen")}
        >
          {full ? <I.shrink /> : <I.expand />}
        </IconButton>
        {/* Beside the chat the panel's tab has the ×; full screen has no tab strip, so it keeps its own. */}
        {full && (
          <IconButton onClick={onClose} tip={tr("Close preview · V")} label={tr("Close preview")}>
            <I.close />
          </IconButton>
        )}
      </div>
      {picking && (
        <div className="preview-note pick-note">
          <span>
            {tn("{click}, then say what to change. {up} {down}: parent, child · {esc}: stop", {
              click: <b>{tr("Click an element or drag over an area")}</b>,
              up: <Kbd>↑</Kbd>,
              down: <Kbd>↓</Kbd>,
              esc: <Kbd>esc</Kbd>,
            })}
          </span>
          <Button size="sm" onClick={stopPick}>
            {tr("Done")}
          </Button>
        </div>
      )}
      {(signIn || account) && (
        <div className="preview-note">
          {signIn && !desktop && tr("Sign in to claude.ai once here. Taskdesk keeps this sign-in for all artifacts.")}
          {signIn && desktop && `${tr("This artifact needs a claude.ai sign-in.")} `}
          {account && !signIn && `${tr("Show the artifact with another claude.ai account.")} `}
          <ChromeSignIn
            onDone={(name) => {
              setDone(name);
              setAccount(false);
              setSignIn(false);
              reload();
            }}
          />
          {signIn && desktop && <span className="muted"> {tr("Or sign in on the page below.")}</span>}
        </div>
      )}
      {done && !signIn && !account && (
        <div className="preview-note ok" onAnimationEnd={() => setDone("")}>
          {tr("Signed in with Chrome profile “{name}”.", { name: done })}
        </div>
      )}
      {shown && dead && (() => {
        // The page did not load (or its configured dev server is stopped): an empty state in the pane's place.
        const why = failed ? previewFailure(preview.url, failed) : "stopped";
        const where = previewAddress(preview.url);
        return (
          <Empty
            page
            className="preview-dead"
            icon={<I.unplugged />}
            title={why === "stopped" ? tr("This page's server is not running") : why === "local" ? tr("This page on your computer does not answer") : tr("This page did not load")}
            actions={
              <>
                {dev && devErr && (
                  <div className="preview-dead-fail" role="alert">
                    <span>{devErr.error}</span>
                    {devErr.log && <pre>{devErr.log}</pre>}
                  </div>
                )}
                {dev ? (
                  <div className="preview-dead-row">
                    <Button variant="primary" size="sm" icon={<I.play />} busy={devBusy === "start"} disabled={devBusy === "restart"} onClick={() => void runDev("start")}>
                      {devBusy ? tr("Starting…") : tr("Start server")}
                    </Button>
                    {devErr ? (
                      <Button size="sm" icon={<I.sparkle />} onClick={() => window.dispatchEvent(new CustomEvent("taskdesk:draft", { detail: { taskId, text: devFixAsk({ name: dev.name, url: preview.url, ...devErr }) } }))}>
                        {tr("Ask the agent to fix it")}
                      </Button>
                    ) : (
                      <Button size="sm" icon={<I.sparkle />} onClick={() => window.dispatchEvent(new CustomEvent("taskdesk:send", { detail: { taskId, text: restartAsk({ url: preview.url, label: preview.label ?? "" }) } }))}>
                        {tr("Ask the agent to start it")}
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="preview-dead-row">
                    <Button variant="primary" size="sm" icon={<I.sparkle />} onClick={() => window.dispatchEvent(new CustomEvent("taskdesk:send", { detail: { taskId, text: restartAsk({ url: preview.url, label: preview.label ?? "" }) } }))}>
                      {tr("Ask the agent to start it")}
                    </Button>
                  </div>
                )}
                <Button variant="ghost" size="sm" onClick={onClose}>
                  {tr("Close preview")}
                </Button>
              </>
            }
          >
            {!dev && (
              <>
                {why === "stopped" && tr("Nothing answers at its address any more. The task that started it may have stopped it when it was done.")}
                {why === "local" && tr("Is its server still running?")}
              </>
            )}
            {where && (
              <span className="preview-dead-addr" title={preview.url}>
                <Dot tone="warn" size="sm" />
                {where}
              </span>
            )}
          </Empty>
        );
      })()}
      {!shown && (
        <div className="preview-note">
          {tr("This page can't be shown here.")}{" "}
          <Button variant="primary" size="sm" onClick={() => window.open(preview.url, "_blank")}>
            {tr("Open in your browser")}
          </Button>
        </div>
      )}
      {shown && framed && (
        <iframe
          ref={frameRef}
          key={`${preview.url}#${frameKey}`}
          src={frameSrc(preview.url)}
          className="preview-view preview-frame"
          title={title}
          allow="clipboard-write; fullscreen"
          onLoad={() => {
            // A page with the script says so right after this (its own load); anything else stays without picking.
            setTalks(false);
            setLoading(false);
            setReady(true);
            setFailed("");
          }}
        />
      )}
      {ask && <PickComment pick={ask.pick} view={(framed ? frameRef.current : ref.current) as HTMLElement | null} onDone={ask.done} />}
      {shown && !framed && createElement("webview", {
        ref,
        key: preview.url,
        src: preview.url,
        partition: "persist:claude",
        allowpopups: "true",
        className: dead ? "preview-view is-dead" : "preview-view",
      })}
    </aside>
  );
}

/** The comment field at a pick in the preview: a dashed frame on what was picked and a field below it (above when
 *  there is no room). ↵ adds the pick with the comment (empty is fine), esc or a click outside drops it. */
function PickComment({ pick, view, onDone }: { pick: Picked; view: HTMLElement | null; onDone: (note: string | null) => void }) {
  const tr = useT();
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  if (!view) return null;
  const v = view.getBoundingClientRect();
  const b = pick.area ?? pick.visible ?? pick.rect;
  const x = v.left + Math.max(0, b.x);
  const y = v.top + Math.max(0, b.y);
  const w = Math.min(b.width, v.width - Math.max(0, b.x));
  const h = Math.min(b.height, v.height - Math.max(0, b.y));
  const W = Math.min(320, v.width - 16);
  const left = Math.max(v.left + 8, Math.min(x, v.right - W - 8));
  const below = y + h + 8 + 56 < v.bottom;
  const top = below ? y + h + 8 : Math.max(v.top + 8, y - 8 - 56);
  const what = pick.area ? tr("this area") : `<${pick.tag}>`;
  const send = () => onDone(text.trim());
  return (
    <div className="pick-comment-layer" onMouseDown={(e) => e.target === e.currentTarget && onDone(null)}>
      <div className="pick-comment-frame" style={{ left: x, top: y, width: w, height: h }} />
      <div className="pick-comment" style={{ left, top, width: W }}>
        <span className="pick-comment-icon" aria-hidden="true">
          <I.pick />
        </span>
        <Textarea
          bare
          ref={input}
          rows={1}
          value={text}
          placeholder={tr("Comment on {what} (optional)", { what })}
          aria-label={tr("Comment for the agent")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onDone(null);
            }
          }}
        />
        <IconButton size="sm" className="pick-comment-send" onClick={send} tip={tr("Add to your reply · ↵")} label={tr("Add to your reply")}>
          <I.arrowUp />
        </IconButton>
      </div>
    </div>
  );
}
