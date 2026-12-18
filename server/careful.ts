// Careful mode for the server browser: sites with hard bot checks (Cloudflare and the like) go through a residential
// IP (the "careful" exit, browsernet.ts), and an agent's actions on them are paced like a person's: a short pause
// before a click, typing that takes a moment, and no page loads in quick succession on one site. One good IP keeps
// its reputation only when what comes from it looks human. Not slow: about half a second to a second per action.
// Only agents are paced; the live view (the person) and Dreamshift itself are not.

/** CDP methods an agent's pacing applies to. */
export function pacedMethod(method: string): boolean {
  return method === 'Input.dispatchMouseEvent' || method === 'Input.dispatchKeyEvent' || method === 'Input.insertText' || method === 'Page.navigate' || method === 'Page.reload';
}

/** Least time between two page loads on one careful site (ms). */
export const NAV_GAP_MS = 3_000;

export class Pacer {
  private readonly lastNav = new Map<string, number>();
  private readonly rand: () => number;
  private readonly now: () => number;

  constructor(rand: () => number = Math.random, now: () => number = Date.now) {
    this.rand = rand;
    this.now = now;
  }

  private between(lo: number, hi: number) {
    return Math.round(lo + (hi - lo) * this.rand());
  }

  /** How long to wait before an agent's call on a careful site (ms; 0: at once). */
  delay(site: string, method: string, params: Record<string, unknown> = {}): number {
    switch (method) {
      case 'Input.dispatchMouseEvent':
        // A click: a person looks, then clicks. Moves, wheel and the release go at once.
        return params.type === 'mousePressed' ? this.between(350, 900) : 0;
      case 'Input.dispatchKeyEvent':
        return params.type === 'keyDown' || params.type === 'rawKeyDown' ? this.between(40, 140) : 0;
      case 'Input.insertText': {
        // Typing takes a moment: about 40 ms a character, at most 2.5 s.
        const n = typeof params.text === 'string' ? params.text.length : 0;
        return Math.min(2_500, this.between(200, 400) + n * 40);
      }
      case 'Page.navigate':
      case 'Page.reload': {
        const now = this.now();
        const last = this.lastNav.get(site) ?? 0;
        const wait = Math.max(0, last + NAV_GAP_MS - now) + this.between(200, 600);
        this.lastNav.set(site, now + wait);
        return wait;
      }
      default:
        return 0;
    }
  }
}
