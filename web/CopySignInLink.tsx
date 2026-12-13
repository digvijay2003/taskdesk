import { useState } from 'react';
import { useT } from './i18n.ts';
import { Button } from './ui.tsx';
import { Input } from './components/ui/input.tsx';

/** Browser sign-in links and device codes can also be selected when clipboard access is blocked. */
export function CopySignInLink(props: { url: string } | { code: string }) {
  const isCode = 'code' in props;
  const value = 'code' in props ? props.code : props.url;
  const tr = useT();
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setManual(false);
    } catch {
      setCopied(false);
      setManual(true);
    }
  };

  return (
    <>
      <Button size="sm" aria-label={isCode ? tr('Copy sign-in code') : undefined} onClick={() => void copy()}>
        {isCode ? `${value} · ${tr('Copy')}` : tr('Copy link')}
      </Button>
      {copied && <span className="tm-note" role="status">{isCode ? tr('Code copied') : tr('Link copied')}</span>}
      {manual && (
        <Input
          className="sign-in-link-field"
          aria-label={isCode ? tr('Sign-in code to copy') : tr('Sign-in link to copy')}
          value={value}
          readOnly
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </>
  );
}
