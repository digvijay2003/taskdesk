import { CopySignInLink } from './CopySignInLink.tsx';
import { useEffect, useRef, useState } from 'react';
import { api, wsUrl, type SignInComputer } from './api.ts';
import { remoteButton, remoteLine, type RemoteState } from './signinoncomputer.ts';
import { TerminalPane } from './TerminalLazy.tsx';
import type { TermSpec } from './Terminal.tsx';
import { pasteCodeDelayMs, tourSignIn, type BrowserProvider } from './tourSignIn.ts';
import { useT, serverText } from './i18n.ts';
import { Button, Shimmer } from './ui.tsx';
import { buttonClass } from './ui/classes.ts';
import { Button as UiButton } from './components/ui/button.tsx';
import { Input } from './components/ui/input.tsx';
import { TourMore } from './TourChoice.tsx';

type LoopbackOAuthApi = {
  loopbackOAuthStart?: (provider: string, port?: number, cbPath?: string) => Promise<{ redirect: string } | null>;
  loopbackOAuthExpect?: (authorizeUrl: string) => Promise<boolean>;
  loopbackOAuthReply?: (reqId: string, result: { ok: boolean; error?: string }) => Promise<boolean>;
  loopbackOAuthCancel?: () => Promise<void>;
  onLoopbackOAuthCallback?: (cb: (ev: { reqId: string; provider: string; url: string }) => void) => () => void;
};
const desktopLoopback = (): LoopbackOAuthApi | undefined => (window as unknown as { dreamshiftApp?: LoopbackOAuthApi }).dreamshiftApp;

/** `computer`: the person's paired computer while it is online (a server only, server/signinoncomputer.ts): Codex and
 *  Antigravity can open their page there; `onComputer`: open it there by itself once the link is known (the click that
 *  started the sign-in), instead of in this browser. */
export function TourSignIn({ provider, providerId, spec, tab, terminal, openAutomatically = true, computer = null, onComputer = false, cancel, onConnected, onRetry, onHideTerminal }: {
  provider: BrowserProvider;
  providerId?: string;
  computer?: SignInComputer | null;
  onComputer?: boolean;
  spec: TermSpec;
  tab: Window | null;
  terminal: boolean;
  openAutomatically?: boolean;
  cancel: React.RefObject<(() => void) | null>;
  onConnected: () => void;
  onRetry: () => void;
  onHideTerminal?: () => void;
}) {
  const tr = useT();
  const [link, setLink] = useState<ReturnType<typeof tourSignIn>>(null);
  const [exit, setExit] = useState<number | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [code, setCode] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [showPasteCode, setShowPasteCode] = useState(false);
  const [electronLoopback, setElectronLoopback] = useState(false);
  const electronLoopbackRef = useRef(false);
  const specIdRef = useRef(spec.id);
  specIdRef.current = spec.id;
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  // The printed link is Claude's manual sign-in (its page ends with a code to paste): once Dreamshift or the person
  // opened it, the code field is needed right away. Only the CLI's own browser tab finishes by itself.
  const [manual, setManual] = useState(false);
  const preferTerminal = useRef(terminal);
  preferTerminal.current = terminal;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const socket = useRef<WebSocket | null>(null);
  const codeSent = useRef(false);
  const confirming = provider === 'antigravity' && submitted;
  // The page on the computer (Codex, Antigravity): opening, open (with Codex's code) or why not.
  const [remote, setRemote] = useState<RemoteState | null>(null);
  const remoteAsked = useRef(false);
  const canRemote = !!computer && (provider === 'codex' || provider === 'antigravity');
  const openThere = async () => {
    if (!computer || !spec.id || (provider !== 'codex' && provider !== 'antigravity')) return;
    setRemote({ state: 'opening' });
    try {
      const r = await api.signInOnComputer({ provider, terminalId: spec.id, mac: computer.id });
      setRemote({ state: 'open', code: r.code });
    } catch (e) {
      setRemote({ state: 'failed', message: serverText((e as Error).message) });
    }
  };
  const openThereRef = useRef(openThere);
  openThereRef.current = openThere;
  // Read in the socket's handler: a computer that shows up later must not restart the sign-in.
  const autoRemote = useRef(false);
  autoRemote.current = onComputer && canRemote;

  useEffect(() => {
    setLink(null);
    setExit(null);
    setDisconnected(false);
    setCode('');
    setSubmitted(false);
    setCodeError('');
    codeSent.current = false;
    setShowPasteCode(false);
    setElectronLoopback(false);
    if (electronLoopbackRef.current) {
      electronLoopbackRef.current = false;
      void desktopLoopback()?.loopbackOAuthCancel?.().catch(() => {});
    }
    setManual(false);
    setRemote(null);
    remoteAsked.current = false;
    if (!spec.id) return;
    let output = '';
    let lastUrl = '';
    let opened = false;
    let finished = false;
    let deviceStarted = false;
    const ws = new WebSocket(wsUrl(`/pty/${spec.id}`));
    socket.current = ws;
    cancel.current = () => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (typeof msg.data === 'string') {
        output = (output + msg.data).slice(-20_000);
        const signin = tourSignIn(output, provider);
        if (signin) {
          if (lastUrl && signin.url !== lastUrl) {
            setRemote(null);
            remoteAsked.current = false;
          }
          lastUrl = signin.url;
          setLink(signin);
          if (signin.startDevicePrompt && !deviceStarted && !preferTerminal.current) {
            deviceStarted = true;
            ws.send(JSON.stringify({ type: 'input', data: '\r' }));
          }
          // Codex prints its one-time code right after the link: wait for it, so the code shows with the page.
          if (autoRemote.current && !remoteAsked.current && !preferTerminal.current && (provider !== 'codex' || signin.code)) {
            remoteAsked.current = true;
            void openThereRef.current();
          }
          if (openAutomatically && !autoRemote.current && !opened && !preferTerminal.current && (tab || navigator.userAgent.includes('Electron'))) {
            opened = true;
            setManual(true);
            if (tab && !tab.closed) tab.location.href = signin.url;
            else if (!tab) window.open(signin.url, '_blank', 'noopener');
          }
        }
      }
      if (msg.type === 'exit') {
        finished = true;
        setExit(msg.code);
        if (msg.code === 0) onConnectedRef.current();
        if (!opened) tab?.close();
      }
    };
    ws.onclose = () => {
      if (!finished) setDisconnected(true);
      if (!opened) tab?.close();
    };
    return () => {
      // No stop here: after a detected sign-in the login command may still be saving the account (kit `account add`).
      // A cancel goes through `cancel` (reset); a login nobody watches ends after the terminal's idle time.
      ws.onclose = null;
      ws.close();
      socket.current = null;
      cancel.current = null;
      if (!opened) tab?.close();
    };
  }, [provider, spec.id, tab, openAutomatically, cancel]);

  useEffect(() => {
    const delay = pasteCodeDelayMs(provider, !!link?.pasteCode, manual);
    if (delay === null) {
      setShowPasteCode(false);
      return;
    }
    if (delay === 0) {
      setShowPasteCode(true);
      return;
    }
    setShowPasteCode(false);
    const t = setTimeout(() => setShowPasteCode(true), delay);
    return () => clearTimeout(t);
  }, [provider, spec.id, link?.pasteCode, manual]);

  // Antigravity loopback sign-in on a remote desktop app: bind `agy`'s exact loopback port locally in Electron,
  // catch Google's redirect, and forward it to the server's `POST /api/providers/:id/login/:termId/code`.
  const lbPort = provider === 'antigravity' ? link?.loopbackPort : undefined;
  const lbPath = provider === 'antigravity' ? link?.loopbackPath : undefined;
  const lbUrl = provider === 'antigravity' ? link?.url : undefined;
  useEffect(() => {
    if (provider !== 'antigravity' || !providerId || !spec.id || !lbPort || !lbUrl) return;
    const app = desktopLoopback();
    if (!app?.loopbackOAuthStart || !app.onLoopbackOAuthCallback) return;
    let cancelled = false;
    let ownsListener = false;
    const releaseListener = () => {
      if (!ownsListener && !electronLoopbackRef.current) return;
      ownsListener = false;
      electronLoopbackRef.current = false;
      void app.loopbackOAuthCancel?.().catch(() => {});
    };
    const unsub = app.onLoopbackOAuthCallback((ev) => {
      if (ev.provider !== 'antigravity' || cancelled) return;
      void (async () => {
        try {
          await api.providerLoginCode(providerId, spec.id, ev.url);
          await app.loopbackOAuthReply?.(ev.reqId, { ok: true }).catch(() => {});
          if (cancelled) return;
          ownsListener = false;
          electronLoopbackRef.current = false;
          setElectronLoopback(false);
          setCodeError('');
          setSubmitted(true);
        } catch (e) {
          const msg = (e as Error).message;
          await app.loopbackOAuthReply?.(ev.reqId, { ok: false, error: msg }).catch(() => {});
          if (cancelled) return;
          ownsListener = false;
          electronLoopbackRef.current = false;
          setElectronLoopback(false);
          setCodeError(msg);
        }
      })();
    });
    void (async () => {
      try {
        const st = await api.providerLoginStatus(providerId, spec.id);
        if (cancelled || st.localLoopback || st.done) return;
        const local = await app.loopbackOAuthStart!('antigravity', lbPort, lbPath).catch(() => null);
        if (!local) return;
        ownsListener = true;
        if (cancelled) {
          releaseListener();
          return;
        }
        const expected = await app.loopbackOAuthExpect?.(lbUrl).catch(() => false);
        if (cancelled) {
          releaseListener();
          return;
        }
        if (expected === true) {
          electronLoopbackRef.current = true;
          setElectronLoopback(true);
        } else {
          releaseListener();
        }
      } catch {
        // paste fallback stays visible
      }
    })();
    return () => {
      cancelled = true;
      unsub();
      releaseListener();
      setElectronLoopback(false);
    };
  }, [provider, providerId, spec.id, lbPort, lbPath, lbUrl]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (provider === 'antigravity' && codeSent.current) return;
    const value = code.trim();
    if (!value || /[\u0000-\u0020\u007f]/.test(value)) return;
    if (provider === 'antigravity' && providerId && spec.id && (/^https?:\/\//i.test(value) || link?.loopbackPort)) {
      const termId = spec.id;
      codeSent.current = true;
      setCodeError('');
      setSubmitted(true);
      void api
        .providerLoginCode(providerId, termId, value)
        .then(() => {
          if (!mountedRef.current || specIdRef.current !== termId) return;
          setCode('');
        })
        .catch((e) => {
          if (!mountedRef.current || specIdRef.current !== termId) return;
          codeSent.current = false;
          setSubmitted(false);
          setCodeError((e as Error).message);
        });
      return;
    }
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify({ type: 'input', data: value + '\r' }));
    codeSent.current = true;
    setCode('');
    setCodeError('');
    setSubmitted(true);
  };

  // Codex's one-time code: the server's (read with the page), else the one this screen read.
  const remoteCode = remote?.state === 'open' ? (remote.code ?? link?.code ?? null) : null;

  const codeForm = (
    <form className="tm-row" onSubmit={submit}>
      <Input
        aria-label={link?.loopbackPort ? tr('Callback link') : tr('Authorization code')}
        placeholder={link?.loopbackPort ? tr('Callback link') : tr('Code from the sign-in page')}
        autoComplete="off"
        spellCheck={false}
        type={link?.loopbackPort ? 'text' : 'password'}
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <Button type="submit" disabled={!code.trim()}>{submitted ? tr('Send again') : tr('Confirm code')}</Button>
    </form>
  );

  return (
    <>
      {exit === 0 ? (
        <Shimmer className="tm-note">{tr('Sign-in complete. Checking your connection…')}</Shimmer>
      ) : (exit !== null || disconnected) && !link?.verify ? (
        <div className="tm-actions">
          <p className="tm-note" role="alert">{tr('Sign-in didn’t finish. You can try again.')}</p>
          <Button size="sm" onClick={onRetry}>{tr('Try again')}</Button>
        </div>
      ) : confirming && !link?.verify ? (
        <div className="tm-actions">
          <Shimmer className="tm-note">{tr('Checking authorization code…')}</Shimmer>
        </div>
      ) : link ? (
        <>
          {remote && computer && (
            <div className="tm-remote">
              <p className={`tm-note${remote.state === 'failed' ? ' err' : ''}`} role="status">{remoteLine(provider as 'codex' | 'antigravity', remote.state === 'open' ? { state: 'open', code: remoteCode } : remote, computer.name)}</p>
              {remote.state === 'open' && remoteCode && (
                <div className="tm-actions">
                  <code className="tm-device-code" aria-label={tr('Sign-in code')}>{remoteCode}</code>
                  <CopySignInLink key={remoteCode} code={remoteCode} />
                </div>
              )}
            </div>
          )}
          <div className="tm-actions">
            {remote ? (
              <UiButton asChild variant="outline" size="sm" className={buttonClass("outline", "sm")}>
                <a href={link.url} target="_blank" rel="noreferrer" data-here="" onClick={() => setManual(true)}>{tr('Open here instead')}</a>
              </UiButton>
            ) : (
              <UiButton asChild variant="default" className={buttonClass("primary")}>
                <a href={link.url} target="_blank" rel="noreferrer" data-here="" onClick={() => setManual(true)}>{tr('Open sign-in page')}</a>
              </UiButton>
            )}
            {canRemote && computer && remote?.state !== 'opening' && (
              <Button size="sm" onClick={() => void openThere()}>{remoteButton(computer.name, !!remote)}</Button>
            )}
            <CopySignInLink key={link.url} url={link.url} />
            {link.code && !(remote?.state === 'open' && remoteCode) && <CopySignInLink key={link.code} code={link.code} />}
            {link.verify && exit !== null && (
              <Button size="sm" onClick={onRetry}>{tr('Check again')}</Button>
            )}
          </div>
          {(link.verify || !(remote?.state === 'open')) && (
            <p className="tm-note">
              {link.verify
                ? tr('Verify your Google account in your browser (Google may ask you to scan a QR code with your phone), then check again.')
                : provider === 'antigravity' && showPasteCode && !electronLoopback
                  ? tr('Sign in with Google, then paste the code here.')
                  : provider === 'github' && link.code
                    ? tr('Finish signing in on GitHub. Dreamshift continues automatically.')
                    : link.code
                      ? tr('Enter this one-time code on the sign-in page.')
                      : tr('Finish signing in in your browser. Dreamshift checks the connection automatically.')}
            </p>
          )}
          {codeError && <p className="tm-note err" role="alert">{codeError}</p>}
          {showPasteCode && !electronLoopback && (provider === 'antigravity' ? codeForm : (
            <TourMore summary={tr('Use a sign-in code instead')}>
              {codeForm}
            </TourMore>
          ))}
        </>
      ) : (
        <Shimmer className="tm-note">{tr('Getting your sign-in link…')}</Shimmer>
      )}
      {terminal && spec.id && (
        <div className="tm-term"><TerminalPane key={spec.id} spec={spec} onClose={onHideTerminal ?? (() => {})} /></div>
      )}
    </>
  );
}
