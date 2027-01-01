// What this Dreamshift has set up (server/caps.ts, from /api/setup) plus what only the client knows (the Mac app,
// its updater). One rule for the `?` help, the ⌘K palette, the keys and the Settings list: a feature shows only
// when its prerequisite is here. Until /api/setup answers, and against an older server without `caps`, everything
// shows as before. App sets it once; components read it while they render (like mode.ts).

/** The server's part (server/caps.ts UiCaps). */
export type ServerCaps = {
  multiplayer: boolean;
  admin: boolean;
  serverLinked: boolean;
  mobile: boolean;
  push: boolean;
  dictation: boolean;
  /** The person's voice input switch (Settings › Tasks and replies). An older server has none: on. */
  voice: boolean;
  logins: boolean;
  vault: boolean;
  awakeReady: boolean;
  /** Whether keep awake also holds with the lid closed (macOS/Linux: true; Windows: false). Older servers omit it (true). */
  awakeLid?: boolean;
  incognito: boolean;
  /** Bots for this person (feature flag, server/bots.ts botsOn). An older server has none. */
  bots: boolean;
  /** The Dreamshift network is set up on the server (Settings › Environments › Add). An older server: none. */
  mesh?: boolean;
  /** Settings › Team: a server's admins, and on a server for one person that person (who sees there how it becomes a
   *  team server). An older server: none (then only an admin of a shared server, as before). */
  team?: boolean;
};

export type Caps = ServerCaps & {
  /** Server mode (TASKDESK_MODE=server). */
  server: boolean;
  /** The Mac app (Electron). */
  electron: boolean;
  /** The Mac app's Update Now, or a new version is waiting. */
  updater: boolean;
};

const BOTS_CAP_KEY = 'td-caps-bots';
function cachedBotsCap(): boolean {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(BOTS_CAP_KEY) : null;
    if (v === '0') return false;
    if (v === '1') return true;
  } catch {}
  return true;
}

const ALL: ServerCaps = {
  multiplayer: false,
  admin: true,
  serverLinked: true,
  mobile: true,
  push: true,
  dictation: true,
  voice: true,
  logins: true,
  vault: true,
  awakeReady: true,
  awakeLid: true,
  incognito: false,
  bots: true,
};

// COMPAT-UNTIL 2027-07-12: older servers without caps or some of its fields
/** The server's caps merged over "everything as before" (a field an older server leaves out stays on). */
export function serverCaps(c: Partial<ServerCaps> | null | undefined): ServerCaps {
  return { ...ALL, ...(c ?? {}) };
}

let current: ServerCaps = { ...ALL, bots: cachedBotsCap() };
export function setCaps(c: Partial<ServerCaps> | null | undefined) {
  current = serverCaps(c);
  try {
    if (typeof localStorage !== 'undefined' && typeof c?.bots === 'boolean') {
      localStorage.setItem(BOTS_CAP_KEY, c.bots ? '1' : '0');
    }
  } catch {}
}
export const getCaps = () => current;

/** Things the UI offers only with their prerequisite. */
export type Feature =
  | 'awake' // ⇧W keep awake: the computer
  | 'mac' // ⇧D your computer: a server
  | 'iphone' // ⇧I Connect phone: the phone listener, the linked server, or the Dreamshift network
  | 'browser' // ⇧B server browser, or the Dreamshift Chrome of a Mac linked to a server
  | 'voice' // voice input and transcription are set up
  | 'update' // ⇧U update now
  | 'incognito' // ⇧⌘U incognito tasks
  | 'logins' // connector logins (⇧M): multiplayer
  | 'passwords' // Settings › Passwords and keys (N, I): a server
  | 'memory' // Memory (Settings › Memory)
  | 'mesh'; // Settings › Environments › Add (C, P): the server runs it

export function has(f: Feature, c: Caps): boolean {
  switch (f) {
    case 'awake':
      return !c.server;
    case 'mac':
      return c.server;
    case 'iphone':
      return c.mobile || c.mesh === true;
    case 'browser':
      return c.server || c.serverLinked;
    case 'voice':
      return c.dictation && c.voice !== false;
    case 'update':
      return c.updater;
    case 'incognito':
      return c.incognito;
    case 'logins':
      return c.multiplayer;
    case 'passwords':
      return c.server;
    case 'memory':
      return c.mobile || c.mesh === true;
    case 'mesh':
      return c.mesh === true;
  }
}

