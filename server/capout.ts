// The output of a child process kept up to a cap. Commands that run as a person (`bash -l` through the run-as
// wrapper) print what that person's login profile and programs print; without a cap one endless print fills the
// service's memory for everyone. Past the cap the child is ended with SIGKILL and nothing more is kept.

import { StringDecoder } from 'node:string_decoder';

export type CappedOutput = {
  /** What came in, at most `cap` bytes (as text). */
  readonly text: string;
  /** True once the child printed more than the cap (it was then killed). */
  readonly over: boolean;
};

type Killable = { kill(signal?: NodeJS.Signals | number): boolean };
type Source = { on(event: 'data', listener: (d: Buffer | string) => void): unknown } | null | undefined;

/** Collects the given streams of `child` into one text of at most `cap` bytes; SIGKILLs the child past it. */
export function capOutput(child: Killable, streams: Source[], cap: number): CappedOutput {
  let text = '';
  let bytes = 0;
  let over = false;
  // One decoder per stream: a pipe can split a letter (an umlaut, a dash, an emoji) between two chunks, and a chunk
  // decoded on its own turns each half into "�". A letter cut off at the cap is left out.
  const take = (decoder: StringDecoder) => (d: Buffer | string) => {
    if (over) return;
    const b = typeof d === 'string' ? Buffer.from(d) : d;
    if (bytes + b.length > cap) {
      text += decoder.write(b.subarray(0, cap - bytes));
      bytes = cap;
      over = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
      return;
    }
    bytes += b.length;
    text += decoder.write(b);
  };
  for (const s of streams) s?.on('data', take(new StringDecoder('utf8')));
  return {
    get text() {
      return text;
    },
    get over() {
      return over;
    },
  };
}

/** The caps in use: `gh` answers (a login, a PR state), a session file read, an engine's status check. */
export const GH_OUT_CAP = 64 * 1024;
export const SESSION_FILE_CAP = 8 * 1024 * 1024;
export const STATUS_OUT_CAP = 1024 * 1024;
