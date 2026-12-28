// The desktop app's calls the setup wizard uses (electron/preload.cjs; electron/main.cjs answers them): joining a
// server with an invite link, watching a server's setup (setup:*, electron/setupwatch.cjs) and renting one with the
// person's API key (create:*, electron/createflow.cjs). Every call is optional: a browser has none, an older desktop
// app some. The API key goes to the app once (createServerToken) and is never kept in the page's state or logged.

type Step = { id: string; label: string; status: 'pending' | 'running' | 'done' | 'failed'; text: string };
/** The setup watcher's view (electron/setupclaim.cjs viewOf). */
export type SetupView = {
  phase: string;
  title: string;
  body: string;
  steps: Step[];
  server: { ip: string; meshHost: string; provider: string; providerName: string };
  log: string[];
  join: { code: string; until: number; host: string } | null;
  checks: { tcp?: string; udp?: string; due: boolean };
  fix: { name: string; text: string; ports: string } | null;
  at: number;
  error: string;
};
/** A hosting company with setup steps (electron/setupclaim.cjs CREATE): what to paste (`userData`: the setup text) and
 *  the facts the wizard's steps are made of. */
export type SetupProvider = { id: string; name: string; where: string; url: string; kind: 'cloud' | 'bash' | 'line'; more?: boolean; field?: string; plan?: string; prefilled?: boolean; fw?: string; steps: string[]; userData: string; prompt: string };
/** The setup the desktop app watches (main.cjs tourSetupModel). `line`: the one install command (S8). */
export type SetupModel = {
  active: boolean;
  saved: boolean;
  cloud?: string;
  bash?: string;
  line?: string;
  view?: SetupView;
  joining?: boolean;
  /** false: a setup from a taskdesk://setup link; the app never joins it by itself, Connect waits for a click. */
  trusted?: boolean;
  /** The server Dreamshift rented for it. */
  made?: { provider: string; providerName: string; name: string; ip: string; price: string } | null;
  providers?: SetupProvider[];
  prompt?: string;
  create?: CreateView | null;
};
/** Renting a server (electron/createflow.cjs view()): token = S3, plan = S4, creating/done = S5. */
/** `instead`: the size this one stands in for in the chosen location (not offered there; this one costs more), with
 *  `place` the location's name and `sizeLabel` this size's own name (electron/cloudcreate.cjs tiersIn). Older desktop
 *  apps send none of the three. */
export type CreateTier = { id: string; label: string; note: string; available: boolean; price: string; size: string; sizeLabel?: string; instead?: string; place?: string };
export type CreateView = {
  step: 'provider' | 'token' | 'plan' | 'creating' | 'done' | 'failed';
  providers?: { id: string; name: string; note: string; kind: string }[];
  provider: string;
  providerName: string;
  /** 'setup': Hostinger sets up a VPS bought there (no renting). */
  kind: 'cloud' | 'setup' | 'create';
  tokenUrl?: string;
  tokenHelp?: string;
  tokenMasked?: string;
  regions?: { id: string; label: string }[];
  tiers?: CreateTier[];
  region?: string;
  tier?: string;
  vps?: { id: string; hostname: string; plan: string; spec: string; ip: string }[];
  vpsId?: string;
  sshKey?: { file: string; md5: string } | null;
  useKey?: boolean;
  price?: string;
  size?: string;
  busy?: string;
  error?: string;
  progress?: string[];
  pending?: { provider: string; providerName: string; at: number; sent: boolean; server: { id: string; name: string } | null; same: boolean; blocked: string; consoleUrl: string } | null;
  confirmForget?: boolean;
  creating?: boolean;
};
/** The QR code's state: waiting for the phone, the join dialog open, joining, or the code ran out. */
export type PhoneJoin = { link: string; until: number; state: 'waiting' | 'asking' | 'joining' | 'expired'; error: string };
export type CreateAction = 'provider' | 'next' | 'region' | 'tier' | 'vps' | 'key' | 'reload' | 'create' | 'forget' | 'unforget' | 'back' | 'cancel';
export type SetupApp = {
  joinServer?: (code: string) => Promise<{ ok: boolean; error?: string }>;
  serverSetupStart?: () => Promise<SetupModel>;
  serverSetupState?: () => Promise<SetupModel | null>;
  onServerSetup?: (cb: (m: SetupModel) => void) => () => void;
  serverSetupJoin?: () => Promise<boolean>;
  serverSetupForget?: () => Promise<boolean>;
  /** "Connect from my phone" (electron/phonejoin.cjs): a QR code the phone app scans; it sends this computer an invite. */
  phoneJoinStart?: () => Promise<PhoneJoin | null>;
  phoneJoinStop?: () => Promise<unknown>;
  onPhoneJoin?: (cb: (v: PhoneJoin | null) => void) => () => void;
  /** Back to the server the app was on (a wizard opened with cancel=1, File › Set Up a New Server…). */
  leaveSetup?: () => Promise<unknown>;
  createServerStart?: (preset: { provider?: string; size?: string }) => Promise<CreateView>;
  createServerState?: () => Promise<CreateView | null>;
  onCreateServer?: (cb: (v: CreateView) => void) => () => void;
  /** 'create' returns at once with `creating`; its progress comes through onCreateServer. 'leave': the flow reset. */
  createServerAct?: (action: CreateAction, params?: Record<string, string>) => Promise<CreateView | 'leave'>;
  createServerToken?: (token: string) => Promise<CreateView>;
  createServerOpenUrl?: (which: 'token' | 'buy' | 'console') => Promise<unknown>;
  /** Dreamshift Cloud, the hosted version: offered only on the edge channel (electron/cloudsignin.cjs `available`). */
  cloudAvailable?: () => Promise<boolean>;
  /** The desktop app's "Sign in to Dreamshift" page for Dreamshift Cloud (leaves this page). */
  openCloud?: () => Promise<boolean>;
};

const inElectron = typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron');
/** The desktop app's calls, or undefined in a browser. Feature-detect each one. */
export const setupApp = (): SetupApp | undefined => (inElectron ? (window as Window & { dreamshiftApp?: SetupApp }).dreamshiftApp : undefined);
