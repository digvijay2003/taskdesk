/** Shared polling helper for tests (#1411): waits for `ok()` to become truthy instead of sleeping a fixed time. */
export interface UntilOptions {
  /** Poll interval in milliseconds (default 25). */
  poll?: number;
  /** Optional diagnostic string computed only when the wait times out. */
  detail?: () => string | Promise<string>;
}

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${+(ms / 1000).toFixed(1)} s`;
  return `${ms} ms`;
}

/**
 * Poll `ok()` until it returns a truthy value, or throw an Error naming what was waited for:
 * `timed out after 10 s waiting for: <what>`.
 */
export async function until<T>(
  what: string,
  ok: () => T | Promise<T>,
  ms = 10_000,
  opts?: UntilOptions,
): Promise<Exclude<T, false | null | undefined | 0 | ''>> {
  const poll = opts?.poll ?? 25;
  // Not Date.now(): the system clock can be set forward meanwhile (WSL does it by seconds), which would end the wait early.
  const end = performance.now() + ms;
  for (;;) {
    const val = await ok();
    if (val) return val as Exclude<T, false | null | undefined | 0 | ''>;
    if (performance.now() >= end) {
      const extra = opts?.detail ? `\n${await opts.detail()}` : '';
      throw new Error(`timed out after ${formatDuration(ms)} waiting for: ${what}${extra}`);
    }
    await new Promise((r) => setTimeout(r, Math.min(poll, Math.max(1, end - performance.now()))));
  }
}
