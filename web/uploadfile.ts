// Sends one dropped, pasted or picked file to the service (POST /api/upload) for the reply box (Attach.tsx).
// A drop sometimes turned its tile red with no word why: the reasons, and what this does about each:
// - The dropped file is gone or cannot be read by the time the upload reads it (a screenshot dragged from the
//   floating thumbnail, an image dragged out of another app, a folder): the bytes are read at once, while the drop
//   is fresh, and a read that fails says what to do.
// - The connection drops for a moment (the phone app or the desktop app on another network, a server restart):
//   the upload tries again twice before it gives up; after that the reason line has a Try again button that
//   sends the bytes already read, without removing and adding the file.
// - The file is too large: said at once, without sending 50 MB first.
import { ApiError, type Upload } from './api.ts';

/** The upload route's limit (server/routes/media.ts). */
export const UPLOAD_LIMIT = 50 * 1024 * 1024;
/** Waits before the 2nd and 3rd try. */
export const RETRY_WAITS = [800, 2500];

/** An error that another try cannot fix (too large, not allowed, unreadable). */
export class FinalUploadError extends Error {
  /** `final`: another try cannot help at all (too large), so no Try again button. */
  readonly final: boolean;
  constructor(message: string, final = false) {
    super(message);
    this.final = final;
  }
}

type Tr = (key: string, vars?: Record<string, string | number>) => string;

/** Whether a failed upload is worth another try: the network failed (fetch throws a TypeError) or the service
 *  answered with a passing error (5xx, 408, 429). A 4xx such as 413 (too large) or 403 stays failed. */
export function retryable(e: unknown): boolean {
  if (e instanceof FinalUploadError) return false;
  if (e instanceof TypeError) return true;
  const s = httpStatus(e);
  return s >= 500 || s === 408 || s === 429;
}

/** Also accepts the plain HTTP errors returned by upload callbacks. */
function httpStatus(e: unknown): number {
  return e instanceof ApiError ? e.status : Number(/^HTTP (\d{3})$/.exec((e as Error)?.message ?? '')?.[1]);
}

/** The text a person reads for a failed upload. */
export function uploadErrorText(e: unknown, tr: Tr): string {
  if (e instanceof FinalUploadError) return e.message;
  if (e instanceof TypeError) return tr('No connection to the server.');
  const msg = (e as Error)?.message ?? '';
  if (/^HTTP \d{3}$/.test(msg)) return tr('The server did not take it ({status}).', { status: msg.slice(5) });
  return msg || tr('Upload failed');
}

/** Reads the file's bytes now. A drop's file can vanish or turn unreadable soon after the drop; a folder never reads. */
export async function readNow(file: File, tr: Tr): Promise<File> {
  if (file.size > UPLOAD_LIMIT) throw new FinalUploadError(tr('The file is larger than 50 MB.'), true);
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new FinalUploadError(tr('Could not read this file. Save it to a folder first, then add it from there.'));
  }
  return new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
}

/** Whether the Try again button can help: not for a file too large or refused for good (403, 413, …). */
export function canRetry(e: unknown): boolean {
  if (e instanceof FinalUploadError) return !e.final;
  const status = httpStatus(e);
  return retryable(e) || !(status >= 400 && status < 500);
}

type SendOpts = { wait?: (ms: number) => Promise<unknown>; onHeld?: (held: File) => void };

/** Reads the file at once, then uploads it, with two more tries after a passing failure. `onHeld` gets the bytes
 *  read, so a later Try again sends them even when the dropped file is gone by then. */
export async function sendFile(file: File, upload: (f: File) => Promise<Upload>, tr: Tr, opts: SendOpts = {}): Promise<Upload> {
  const wait = opts.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const held = await readNow(file, tr);
  opts.onHeld?.(held);
  for (let i = 0; ; i++) {
    try {
      return await upload(held);
    } catch (e) {
      if (i >= RETRY_WAITS.length || !retryable(e)) throw e;
      await wait(RETRY_WAITS[i]);
    }
  }
}
