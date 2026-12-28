// Codex browser sign-in (`codex app-server` `account/login/start { type: "chatgpt" }`, server/codexlogin.ts).
// Same computer (`localLoopback: true`): browser redirects straight to Codex's local loopback listener.
// Desktop app on a remote server (direct HTTPS or mesh proxy): Electron binds Codex's loopback port locally, catches
// the redirect, and forwards the callback URL to the server (no paste, no ChatGPT device-code setting needed).
// Phone / remote browser: copy the redirected localhost URL from the browser address bar and paste it here, or fall
// back to device code (`codex login --device-auth`).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type CodexLoginFlow, type ProviderStatus } from './api.ts';
import { Button, Dialog, Notice, Shimmer } from './ui.tsx';
import { Input } from './components/ui/input.tsx';
import { Button as UiButton } from './components/ui/button.tsx';
import { buttonClass } from './ui/classes.ts';
import { Embedded } from './surface.tsx';
import { CopySignInLink } from './CopySignInLink.tsx';
import { I } from './icons.tsx';
import { useT } from './i18n.ts';

type LoopbackOAuthApi = {
  loopbackOAuthStart?: (provider: string, port?: number) => Promise<{ redirect: string } | null>;
  loopbackOAuthExpect?: (authorizeUrl: string) => Promise<boolean>;
  loopbackOAuthReply?: (reqId: string, result: { ok: boolean; error?: string }) => Promise<boolean>;
  loopbackOAuthCancel?: () => Promise<void>;
  onLoopbackOAuthCallback?: (cb: (ev: { reqId: string; provider: string; url: string }) => void) => () => void;
};
const desktopLoopback = (): LoopbackOAuthApi | undefined => (window as unknown as { dreamshiftApp?: LoopbackOAuthApi }).dreamshiftApp;

export function useCodexSignIn(onConnected: (provider: ProviderStatus) => void, onDeviceCode?: (provider: ProviderStatus) => void) {
  const tr = useT();
  const [provider, setProvider] = useState<ProviderStatus | null>(null);
  const [flow, setFlow] = useState<CodexLoginFlow | null>(null);
  const [oneClick, setOneClick] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pollTick, setPollTick] = useState(0);

  const flowRef = useRef<CodexLoginFlow | null>(null);
  flowRef.current = flow;
  const providerRef = useRef<ProviderStatus | null>(null);
  providerRef.current = provider;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const seqRef = useRef(0);
  const closedRef = useRef(false);
  const electronLoopbackRef = useRef(false);
  const pasteRef = useRef<HTMLInputElement>(null);

  const cancelLoopback = useCallback(() => {
    if (!electronLoopbackRef.current) return;
    electronLoopbackRef.current = false;
    void desktopLoopback()?.loopbackOAuthCancel?.().catch(() => {});
  }, []);

  const stop = useCallback((cancelRemote = true) => {
    seqRef.current++;
    closedRef.current = true;
    cancelLoopback();
    const cur = flowRef.current;
    const p = providerRef.current;
    if (cancelRemote && cur && p && (cur.state === 'starting' || cur.state === 'url')) {
      void api.codexLoginCancel(p.id, cur.id).catch(() => {});
    }
  }, [cancelLoopback]);

  useEffect(() => () => stop(true), [stop]);

  const close = useCallback(() => {
    stop(true);
    setProvider(null);
    setFlow(null);
    setError('');
    setPasted('');
    setOneClick(false);
    setShowPaste(false);
    setBusy(false);
  }, [stop]);

  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!provider) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [provider]);

  const verify = useCallback(
    async (p: ProviderStatus, seq: number) => {
      try {
        const status = await api.providerStatus(p.id, true);
        if (closedRef.current || seqRef.current !== seq) return;
        if (!status.ready || status.sharedFrom) {
          setError(status.sharedFrom ? tr('The sign-in did not finish.') : status.status);
          return;
        }
        cancelLoopback();
        setProvider(null);
        setFlow(null);
        onConnectedRef.current(status);
      } catch (e) {
        if (!closedRef.current && seqRef.current === seq) setError((e as Error).message);
      }
    },
    [cancelLoopback, tr],
  );

  const start = useCallback(
    async (p: ProviderStatus) => {
      // Cancel any local listener; the server's `startCodexLogin` cancels & awaits the previous app-server exit itself,
      // avoiding a race on port 1455 if we start for the same provider.
      const prev = flowRef.current;
      const prevP = providerRef.current;
      stop(false);
      const seq = seqRef.current;
      closedRef.current = false;
      setProvider(p);
      setFlow(null);
      setError('');
      setPasted('');
      setOneClick(false);
      setShowPaste(false);
      setBusy(true);
      if (prev && prevP && prevP.id !== p.id && (prev.state === 'starting' || prev.state === 'url')) {
        void api.codexLoginCancel(prevP.id, prev.id).catch(() => {});
      }
      try {
        const started = await api.codexLoginStart(p.id);
        if (closedRef.current || seqRef.current !== seq) {
          if (started.state === 'starting' || started.state === 'url') void api.codexLoginCancel(p.id, started.id).catch(() => {});
          return;
        }
        if (started.state === 'failed' || started.state === 'cancelled') {
          setFlow(started);
          setError(started.message || tr('The sign-in did not finish.'));
          return;
        }
        let isOneClick = false;
        if (started.state === 'url' && started.url && started.loopbackPort) {
          if (started.localLoopback) {
            // Same computer as the local service: Codex's own loopback listener catches the redirect directly.
            isOneClick = true;
          } else {
            const app = desktopLoopback();
            if (app?.loopbackOAuthStart) {
              const local = await app.loopbackOAuthStart('codex', started.loopbackPort).catch(() => null);
              if (closedRef.current || seqRef.current !== seq) {
                // Only cancel Electron's global listener when closing/unmounting (a newer start() sets closedRef=false).
                if (local && closedRef.current) void app.loopbackOAuthCancel?.().catch(() => {});
                void api.codexLoginCancel(p.id, started.id).catch(() => {});
                return;
              }
              if (local) {
                const expected = await app.loopbackOAuthExpect?.(started.url).catch(() => false);
                if (closedRef.current || seqRef.current !== seq) {
                  if (closedRef.current) void app.loopbackOAuthCancel?.().catch(() => {});
                  void api.codexLoginCancel(p.id, started.id).catch(() => {});
                  return;
                }
                if (expected === true) {
                  electronLoopbackRef.current = true;
                  isOneClick = true;
                } else {
                  void app.loopbackOAuthCancel?.().catch(() => {});
                }
              }
            }
          }
        }
        setOneClick(isOneClick);
        setFlow(started);
      } catch (e) {
        if (!closedRef.current && seqRef.current === seq) setError((e as Error).message);
      } finally {
        if (!closedRef.current && seqRef.current === seq) setBusy(false);
      }
    },
    [stop, tr],
  );

  // Desktop app one-click callback: forward the caught URL to the server and reply to the browser tab first.
  useEffect(() => {
    const app = desktopLoopback();
    if (!app?.onLoopbackOAuthCallback) return;
    return app.onLoopbackOAuthCallback((ev) => {
      if (ev.provider !== 'codex') return;
      const cur = flowRef.current;
      const p = providerRef.current;
      if (!cur || !p || cur.state !== 'url') {
        void app.loopbackOAuthReply?.(ev.reqId, { ok: false, error: 'This sign-in has ended.' }).catch(() => {});
        return;
      }
      const seq = seqRef.current;
      setBusy(true);
      void (async () => {
        try {
          const next = await api.codexLoginCallback(p.id, cur.id, ev.url);
          const ok = next.state === 'done';
          const errMsg = ok ? '' : next.message || tr('The sign-in did not finish.');
          await app.loopbackOAuthReply?.(ev.reqId, { ok, error: errMsg }).catch(() => {});
          if (closedRef.current || seqRef.current !== seq) return;
          electronLoopbackRef.current = false;
          setFlow(next);
          if (ok) await verify(p, seq);
          else {
            setError(errMsg);
            setShowPaste(true);
          }
        } catch (e) {
          const msg = (e as Error).message;
          await app.loopbackOAuthReply?.(ev.reqId, { ok: false, error: msg }).catch(() => {});
          if (closedRef.current || seqRef.current !== seq) return;
          electronLoopbackRef.current = false;
          setError(msg);
          setShowPaste(true);
        } finally {
          if (!closedRef.current && seqRef.current === seq) setBusy(false);
        }
      })();
    });
  }, [tr, verify]);

  // Same-machine browser sign-in: poll Codex's server-side flow until `account/login/completed` fires.
  const state = flow?.state;
  const flowId = flow?.id;
  const isLocalLoopback = !!flow?.localLoopback;
  useEffect(() => {
    if (!provider || !flowId || state !== 'url' || electronLoopbackRef.current || !isLocalLoopback) return;
    const seq = seqRef.current;
    const t = setTimeout(() => {
      api
        .codexLoginStatus(provider.id, flowId)
        .then((next) => {
          if (closedRef.current || seqRef.current !== seq) return;
          setFlow(next);
          if (next.state === 'done') void verify(provider, seq);
          else if (next.state === 'failed' || next.state === 'cancelled') setError(next.message || tr('The sign-in did not finish.'));
          else setPollTick((n) => n + 1);
        })
        .catch(() => {
          if (!closedRef.current && seqRef.current === seq) setPollTick((n) => n + 1);
        });
    }, 1000);
    return () => clearTimeout(t);
  }, [provider, flowId, state, isLocalLoopback, pollTick, tr, verify]);

  const sendPasted = async () => {
    if (busy || !provider || !flow) return;
    const val = (pasteRef.current?.value ?? pasted).trim();
    if (!val) return setError(tr('Paste the callback link from your browser address bar first.'));
    const seq = seqRef.current;
    setBusy(true);
    setError('');
    try {
      const next = await api.codexLoginCallback(provider.id, flow.id, val);
      if (closedRef.current || seqRef.current !== seq) return;
      setFlow(next);
      setPasted('');
      if (next.state === 'done') await verify(provider, seq);
      else setError(next.message || tr('The sign-in did not finish.'));
    } catch (e) {
      if (!closedRef.current && seqRef.current === seq) setError((e as Error).message);
    } finally {
      if (!closedRef.current && seqRef.current === seq) setBusy(false);
    }
  };

  const fallbackDeviceCode = () => {
    const p = provider;
    close();
    if (p) onDeviceCode?.(p);
  };

  const dialog = provider && (
    <Embedded.Provider value={false}>
      <Dialog className="acct-dialog add-claude" onClose={close}>
        <h2>{tr('{name}: sign in with {with}', { name: provider.name, with: 'ChatGPT' })}</h2>
        {!flow && busy && (
          <div className="muted small">
            <Shimmer>{tr('Starting ChatGPT sign-in…')}</Shimmer>
          </div>
        )}
        {flow && flow.state === 'url' && flow.url && (
          <>
            <div className="team-add-step">
              <span className="team-step-text">
                {oneClick
                  ? tr('Open ChatGPT’s sign-in page and continue. Dreamshift finishes by itself when you are done.')
                  : tr('Open ChatGPT’s sign-in page and sign in. When the browser shows a page that cannot load, copy the link from its address bar and paste it below.')}
              </span>
              <UiButton asChild variant="default" size="sm" className={buttonClass('primary', 'sm')}>
                <a href={flow.url} target="_blank" rel="noreferrer" data-here="">
                  {tr('Open sign-in page')} <I.external />
                </a>
              </UiButton>
              <CopySignInLink key={flow.url} url={flow.url} />
            </div>
            {oneClick && !showPaste ? (
              <div className="team-add-step">
                <span className="muted small">
                  <Shimmer>{tr('Waiting for ChatGPT sign-in…')}</Shimmer>
                </span>
                <Button variant="ghost" size="sm" onClick={() => setShowPaste(true)}>
                  {tr('Paste callback link instead')}
                </Button>
              </div>
            ) : (
              <div className="team-keyform">
                <Input
                  ref={pasteRef}
                  autoFocus
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void sendPasted())}
                  placeholder={tr('Callback link')}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label={tr('Callback link')}
                />
                <Button busy={busy} variant="primary" size="sm" disabled={busy} onClick={() => void sendPasted()} kbd="↵">
                  {busy ? tr('Checking…') : tr('Finish')}
                </Button>
              </div>
            )}
          </>
        )}
        {error && (
          <Notice tone="danger" inline>
            {error}
          </Notice>
        )}
        <div className="dialog-bar">
          {error && (
            <Button size="sm" onClick={() => void start(provider)}>
              {tr('Try again')}
            </Button>
          )}
          {onDeviceCode && (
            <Button variant="ghost" size="sm" onClick={fallbackDeviceCode}>
              {tr('Use a device code instead')}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={close}>
            {tr('Cancel')}
          </Button>
        </div>
      </Dialog>
    </Embedded.Provider>
  );

  return { start, dialog };
}
