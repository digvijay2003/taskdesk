// The one-time switch of a computer to the bound key (docs/logins.md "Bound to the signed helper"): a Mac whose
// Dreamshift can bind (its hello says `logins-bind`) but still keeps its logins key in a file (v 1) gets a prompt on
// that computer, and "Switch now" walks through the whole move in one go: the vaults only that computer holds go to
// the phone first, then the new bound key (Touch ID), then the phone pairs again. Pure, tested in bindswitch.test.ts;
// the server uses `needsSwitch` for the phones' notice (`switchKey` in GET /api/passwords).

/** What the rules read of a computer (GET /api/passwords `computers`, GET /api/passwords/switch). */
export type SwitchComputer = {
  host: string;
  /** The name shown (`computerLabel` in device.ts). */
  label?: string;
  /** Its computer channel id (stays the same across the new key). */
  mac: string | null;
  online: boolean;
  linked: boolean;
  toShare: number;
  bound?: boolean;
  switchKey?: boolean;
  onlyHere?: number;
  platform?: "mac" | "windows" | "linux";
  canBind?: boolean;
  /** The request came from this computer (the desktop app or a browser on it). */
  here?: boolean;
};

/** A Mac whose helper can bind that needs a new key or still awaits the phone after the switch. Windows and Linux keys are never bound (no keychain
 *  group there). Known only while it is online: its caps come with its hello. */
export const needsSwitch = (c: SwitchComputer): boolean => (c.platform ?? "mac") === "mac" && !!c.canBind && (!c.bound || (!!c.switchKey && !c.linked));

/** The key a computer is remembered by within one start of the app (Later). */
export const switchKeyOf = (c: SwitchComputer): string => c.mac ?? c.host;

export type PromptInput = {
  computers: SwitchComputer[];
  /** The server could tell which device the request came from (else `here` is never set). */
  viewerKnown: boolean;
  /** The desktop app on a Mac: where the prompt shows when the server cannot tell the device. */
  desktopMac: boolean;
  /** Computers the person put off with Later in this start of the app. */
  later: string[];
};

/** The computer the start prompt (a dialog) is for, or null: only on that computer itself, once per start. When the
 *  server cannot tell the device, the desktop app on a Mac shows it if exactly one computer needs it. */
export function promptFor(i: PromptInput): SwitchComputer | null {
  const list = i.computers.filter(needsSwitch).filter((c) => !i.later.includes(switchKeyOf(c)));
  const here = list.find((c) => c.here);
  if (here) return here;
  if (!i.viewerKnown && i.desktopMac && list.length === 1 && i.computers.filter(needsSwitch).length === 1) return list[0];
  return null;
}

export type SwitchNotice = {
  computer: SwitchComputer;
  /** "Switch now" works from here: this computer, or a device the server cannot tell (the flow itself runs over the
   *  computer channel; Touch ID is on the computer). Elsewhere the notice only says where to open Dreamshift. */
  act: boolean;
};

/** The sidebar's notice until every computer is switched (no dismiss: it goes when the switch is done). */
export function switchNotice(computers: SwitchComputer[], viewerKnown: boolean): SwitchNotice | null {
  const list = computers.filter(needsSwitch);
  const c = list.find((x) => x.here) ?? list[0];
  if (!c) return null;
  return { computer: c, act: !!c.here || !viewerKnown };
}

export type StepId = "give" | "bind" | "pair";
/** done; now: its turn (the flow runs it); next: waits for an earlier step; blocked: needs something first (`why`);
 *  skip: not needed (no phone to pair). */
export type StepState = "done" | "now" | "next" | "blocked" | "skip";
export type Why = "no-phone" | "not-linked" | "offline";
export type Step = { id: StepId; state: StepState; why?: Why; n?: number };

/** The three steps for one computer as it is now. `phone`: the person's phone app holds a key of the vaults. */
export function switchSteps(c: SwitchComputer, phone: boolean): Step[] {
  const bound = !!c.bound;
  const only = c.onlyHere ?? 0;
  const give: Step = bound || only === 0 ? { id: "give", state: "done", n: only } : !phone ? { id: "give", state: "blocked", why: "no-phone", n: only } : !c.linked ? { id: "give", state: "blocked", why: "not-linked", n: only } : !c.online ? { id: "give", state: "blocked", why: "offline", n: only } : { id: "give", state: "now", n: only };
  const bind: Step = bound ? { id: "bind", state: "done" } : give.state !== "done" ? { id: "bind", state: "next" } : !c.online ? { id: "bind", state: "blocked", why: "offline" } : { id: "bind", state: "now" };
  // Without a phone there is nothing to pair, unless vaults only here wait for one (the phone app comes first then).
  const pair: Step = !phone && give.state === "done" ? { id: "pair", state: "skip" } : !phone || !bound ? { id: "pair", state: "next" } : c.linked ? { id: "pair", state: "done" } : { id: "pair", state: "now" };
  return [give, bind, pair];
}

/** The step the flow runs by itself now (give, bind), or null (waiting for the person or done). */
export function nextRun(steps: Step[]): "give" | "bind" | null {
  const s = steps.find((x) => x.state === "now");
  return s && (s.id === "give" || s.id === "bind") ? s.id : null;
}

/** Every step is done (or not needed). */
export const switchDone = (steps: Step[]): boolean => steps.every((s) => s.state === "done" || s.state === "skip");

/** The steps the dialog shows: the vault step only when vaults must move (else it is noise). */
export const shownSteps = (steps: Step[]): Step[] => steps.filter((s) => s.id !== "give" || (s.n ?? 0) > 0);

/** Whether the dialog tells the phone now: once the pairing is the step that waits (the push opens it on the phone). */
export const phoneTurn = (steps: Step[]): boolean => steps.some((s) => s.id === "pair" && s.state === "now");
