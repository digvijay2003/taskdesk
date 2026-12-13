import { useState } from 'react';
import { api, type ProviderStatus } from './api.ts';
import { useT } from './i18n.ts';
import { record } from './undo.ts';
import { Button } from './ui.tsx';

export function ProviderEmailForm({ provider, onSaved, onClose }: { provider: ProviderStatus; onSaved: () => void; onClose: () => void }) {
  const tr = useT();
  const [email, setEmail] = useState(provider.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="mrow-form" onSubmit={async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api.providerEmail(provider.id, email.trim());
      record(tr('Account email'), async () => {
        await api.providerEmail(provider.id, provider.email ?? '');
        onSaved();
      });
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }}>
    <label>{tr('Account email')} <input autoFocus type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    <Button type="submit" disabled={busy}>{tr('Save')}</Button>
    <Button type="button" variant="ghost" onClick={onClose}>{tr('Cancel')}</Button>
    {error && <span role="alert">{error}</span>}
  </form>;
}
