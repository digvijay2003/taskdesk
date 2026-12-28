import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ProviderStatus } from './api.ts';
import { TourSignIn } from './TourSignIn.tsx';
import { Button, Dialog, Notice } from './ui.tsx';
import { Embedded } from './surface.tsx';
import { useT } from './i18n.ts';

export function useAntigravitySignIn(onConnected: (provider: ProviderStatus) => void) {
  const tr = useT();
  const [flow, setFlow] = useState<{ provider: ProviderStatus; id: string; error?: string } | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const request = useRef(0);
  const stop = useCallback(() => {
    request.current++;
    cancel.current?.();
  }, []);
  useEffect(() => stop, [stop]);
  const close = useCallback(() => {
    stop();
    setFlow(null);
  }, [stop]);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!flow) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [flow]);

  const start = async (provider: ProviderStatus) => {
    stop();
    const current = request.current;
    setFlow({ provider, id: '' });
    try {
      const { terminalId } = await api.providerLogin(provider.id, 'google');
      if (current === request.current) setFlow({ provider, id: terminalId });
    } catch (e) {
      if (current === request.current) setFlow({ provider, id: '', error: (e as Error).message });
    }
  };

  const verify = async (provider: ProviderStatus) => {
    const current = request.current;
    try {
      const status = await api.providerStatus(provider.id, true);
      if (current !== request.current) return;
      if (!status.ready || status.sharedFrom) {
        setFlow({ provider, id: '', error: status.sharedFrom ? tr("The sign-in did not finish.") : status.status });
        return;
      }
      setFlow(null);
      onConnected(status);
    } catch (e) {
      if (current === request.current) setFlow({ provider, id: '', error: (e as Error).message });
    }
  };

  const dialog = flow && (
    <Embedded.Provider value={false}>
      <Dialog className="acct-dialog" onClose={close}>
        <h2>{tr('{name}: sign in with {with}', { name: flow.provider.name, with: 'Google' })}</h2>
        {flow.error ? <>
          <Notice tone="danger" inline>{flow.error}</Notice>
          <Button onClick={() => void start(flow.provider)}>{tr('Try again')}</Button>
        </> : <TourSignIn provider="antigravity" providerId={flow.provider.id} spec={{ id: flow.id, label: flow.provider.name }} tab={null}
          terminal={false} openAutomatically={false} cancel={cancel} onRetry={() => void start(flow.provider)}
          onConnected={() => void verify(flow.provider)} />}
        <div className="dialog-bar"><Button autoFocus variant="ghost" onClick={close}>{tr('Cancel')}</Button></div>
      </Dialog>
    </Embedded.Provider>
  );
  return { start, dialog };
}
