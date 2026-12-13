// The phone app's download as a QR code (the TestFlight link), next to the codes the phone scans to join or pair
// (Settings › Places › Taskdesk network › Add a phone, and Settings › Phone app). Pointing the phone's camera at it
// opens TestFlight, so nobody has to copy a link from the computer to the phone.
import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { TESTFLIGHT_PUBLIC } from './phoneapp.ts';
import { useT } from './i18n.ts';
import { Skeleton } from './ui.tsx';

/** A QR code of `text` as an image address ('' until it is made). */
export function useQr(text: string | null | undefined): string {
  const [img, setImg] = useState('');
  useEffect(() => {
    if (!text) return setImg('');
    let live = true;
    QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 240 })
      .then((d) => live && setImg(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [text]);
  return img;
}

/** One QR code with its step above and what to do below. */
export function QrTile({ step, img, alt, children }: { step: string; img: string; alt: string; children?: ReactNode }) {
  return (
    <figure className="qr-tile">
      <figcaption className="qr-step">{step}</figcaption>
      <div className="pair-qr">{img ? <img src={img} width={180} height={180} alt={alt} /> : <Skeleton shape="block" className="pair-qr-skel" />}</div>
      {children && <div className="qr-note">{children}</div>}
    </figure>
  );
}

/** Step 1: get the app. The iPhone app from TestFlight by QR code; Android's Google Play test is by invitation for now. */
export function GetAppTile({ step }: { step?: string }) {
  const tr = useT();
  const img = useQr(TESTFLIGHT_PUBLIC);
  return (
    <QrTile step={step ?? tr('Get the phone app')} img={img} alt={tr('QR code: the Taskdesk phone app on TestFlight')}>
      <span>{tr('iPhone: point the Camera at it, it opens TestFlight.')}</span>
      <a href={TESTFLIGHT_PUBLIC} target="_blank" rel="noreferrer">
        {tr('Open the TestFlight link')}
      </a>
    </QrTile>
  );
}
