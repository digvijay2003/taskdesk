// The undo step of every change the web makes through api.ts that has no step of its own at the place of the click
// (undo.ts). Most of these cannot be taken back safely (a key went to the server, a phone was paired, a message went
// to an agent): Z then says why. Some can, from the call's own arguments or answer (a setup item ticked, a place added).
// Calls that only read or open something (a terminal, a preview, a ticket) are not listed and record nothing.
// The places of a click that record a real inverse themselves (archive, rename, to-dos, …) call api without an
// entry here. Tested in undoapi.test.ts.
// The texts are thunks (`() => t("…")`): translated at the click in the person's language, never at import time.

import { recordCant, record, history, pendingWhile, undoable, undoNewChat, type NewChatCalls, type RemoveChat, type UndoArea, type UndoStep } from "./undo.ts";
import { t } from "./i18n.ts";
import type { AccountOrderBefore, plainApi, RemovedPlace } from "./api.ts";

type Fn = (...a: never[]) => Promise<unknown>;
/** What an inverse calls: api.ts without the undo wrapper. */
type Calls = Record<string, Fn> & Pick<typeof plainApi, "events" | "action">;
type Entry = {
  /** What was done, for the toast. */
  what: string | ((args: unknown[]) => string);
  /** Why it cannot be taken back (no inverse). */
  why?: string | ((args: unknown[]) => string);
  /** Calls with these arguments record nothing here (their place of the click records the step itself). */
  skip?: (args: unknown[]) => boolean;
  /** The inverse from the call's arguments and answer; null: this call cannot be taken back (then `why`). */
  inverse?: (api: Calls, args: unknown[], result: unknown) => (() => unknown) | null;
  /** The answer says nothing changed: the step goes again. Until the answer, the step waits (Z: "It has not finished
   *  yet"), so a Z never says something could not be undone that did not happen. */
  none?: (result: unknown) => boolean;
  /** What was done, once the answer says it (it replaces `what`). */
  done?: (args: unknown[], result: unknown) => string;
  /** The step's topic (UndoStep.topic). */
  topic?: (args: unknown[]) => string;
  /** The data the inverse changes, when a page holds its own copy (undo.ts UndoArea): it reloads after the undo. */
  area?: UndoArea;
};

const MESSAGE = () => t("The agent already has it.");
const SECURITY = () => t("Security settings change only by a new click, never by Undo.");
const SECRET = () => t("A key or sign-in went to the server; change it again where you set it.");

const setupBack: Record<string, string> = { done: "undone", undone: "done", skip: "unskip", decline: "unskip" };
/** Record creation at the click, where the app's optimistic removal is available. */
export function startChatWithUndo<T extends { id: string; reused?: true }>(
  what: string,
  start: () => Promise<T>,
  calls: NewChatCalls,
  removeChat: RemoveChat,
): Promise<T> {
  return undoable(what, start, ({ id, reused }) => {
    if (reused) throw new Error(t("It was already working; it stays."));
    return undoNewChat(id, calls, removeChat);
  });
}

export const UNDO_TABLE: Record<string, Entry> = {
  // Tasks and the agent. Archive, unarchive and reminders record at the click (App.tsx remember).
  action: {
    what: (a) => (a[1] === "stop" ? t("Stopped the agent") : a[1] === "unschedule" ? t("Ended the schedule") : t("Deleted a chat")),
    skip: (a) => !["stop", "unschedule", "delete"].includes(String(a[1])),
    why: (a) => (a[1] === "unschedule" ? t("Ask the chat's agent to schedule it again.") : t("The chat is gone.")),
    inverse: (api, a) => (a[1] === "stop" ? () => api.action(String(a[0]), "resume") : null),
  },
  setContext: {
    what: (a) => (a[1] === "full" ? t("Context window 1M") : t("Context window 400k")),
    inverse: (api, a) => () => api.setContext(...([a[0], a[1] === "full" ? "default" : "full"] as never[])),
  },
  setTraits: {
    what: () => t("Changed the model options"),
    inverse: (api, a) => () => api.setTraits(...([a[0], a[2] ?? {}, a[1]] as never[])),
  },
  // Every model change (the button under the reply box, ⌘K › Model, the limit banner's Continue on …): Z puts back the
  // model before and, when the pick changed them too, its options. Both ways go in one call, model first (api.ts).
  setModel: {
    what: () => t("Changed the model"),
    inverse: (api, a) => {
      const id = String(a[0]);
      const was = a[3] as { provider: string; model: string; traits?: Record<string, unknown> } | undefined;
      if (!was) return null;
      return () => api.setModel(...([id, was.provider, was.model, {}, was.traits] as never[]));
    },
  },
  setRouteMode: {
    what: () => t("Changed the Automatic mode"),
    inverse: (api, a) => (a[2] ? () => api.setRouteMode(...([a[0], a[2], a[1]] as never[])) : null),
  },
  setFavorites: {
    what: () => t("Changed the favorite models"),
    area: "favorites",
    inverse: (api, a) => (Array.isArray(a[1]) ? () => api.setFavorites(...([a[1], a[0]] as never[])) : null),
    why: () => t("Star the models again in the model picker."),
  },
  todo: {
    what: (a) => (a[2] ? t("Ticked a to-do") : t("Unticked a to-do")),
    inverse: (api, a) => () => api.todo(...([a[0], a[1], !a[2]] as never[])),
  },
  // I: each person's own pin (web/pins.ts); the list follows the service's answer.
  setPinned: {
    what: (a) => (a[1] ? t("Pinned a chat") : t("Unpinned a chat")),
    inverse: (api, a) => () => api.setPinned(...([a[0], !a[1]] as never[])),
  },
  clear: { what: () => t("Cleared the conversation"), why: () => t("The next message starts a new session; the chat itself stays.") },
  // Send now on a decision stack (Stack.tsx): the picks go to the agent at once.
  stackFlush: { what: () => t("Sent the picked decisions now"), why: MESSAGE },
  // Settings › Voice: the choices record at the click (VoiceSettings.tsx); a model's use too.
  speechModel: {
    area: "voice",
    what: (a) => (a[1] === "download" ? t("Downloaded a speech model") : a[1] === "delete" ? t("Deleted a speech model") : t("Stopped a model download")),
    skip: (a) => a[1] === "use",
    why: (a) => (a[1] === "download" ? t("Delete it in Settings › Voice.") : t("Download it again in Settings › Voice.")),
    inverse: (api, a) => (a[1] === "cancel" ? () => api.speechModel(...([a[0], "download"] as never[])) : null),
  },
  speechKey: { what: () => t("Saved a speech to text key"), why: SECRET },
  editCardTodo: { what: () => t("Changed a to-do of a card"), why: () => t("Change it again on the card.") },
  cancelQueued: { what: () => t("Took back a message"), why: () => t("Write it again.") },
  command: { what: () => t("Ran a command"), why: () => t("It already ran.") },
  replyVoice: { what: () => t("Sent a voice message"), why: MESSAGE },
  explain: { what: () => t("Asked the agent to explain an option"), why: MESSAGE },
  stackAsk: { what: () => t("Asked the agent about a card"), why: MESSAGE },
  next: { what: () => t("Picked a next step"), why: MESSAGE },
  nextMany: { what: () => t("Picked next steps"), why: MESSAGE },
  compact: { what: () => t("Compacted the chat"), why: () => t("The summary already replaced the conversation.") },
  rewind: { what: () => t("Rewound the chat"), why: () => t("The later messages and file changes are gone from the chat.") },
  startNow: { what: () => t("Started a waiting chat now"), why: () => t("Its turn already started; stop it with X.") },
  setPlace: { what: () => t("Moved a chat to another place"), why: () => t("It moved with a handover; move it back with ⇧P.") },
  brief: { what: () => t("Asked for a brief"), why: MESSAGE },
  replyBugCard: { what: () => t("Answered the bug report card"), why: () => t("The answer is already sent.") },
  bugSend: { what: () => t("Sent a bug report"), why: () => t("The report is already sent.") },
  bugGithub: { what: () => t("Took a bug report to GitHub"), why: () => t("A chat already started on it; stop it with X.") },
  // Bots and workflows
  handoverTask: { what: () => t("Changed the handover offer"), why: () => t("Take an offer back with Hand over to… (⇧L).") },
  takeBot: { what: () => t("Answered the Bot offer"), why: () => t("The answer is already sent.") },
  endBot: { what: () => t("Ended a Bot"), why: () => t("Make it a Bot again in Hire a Bot (⇧N).") },
  unscheduleJob: { what: () => t("Ended a schedule"), why: () => t("Ask the chat's agent to schedule it again.") },
  pauseJob: { what: () => t("Paused a schedule"), inverse: (api, a) => () => api.resumeJob(...([a[0], a[1]] as never[])) },
  resumeJob: { what: () => t("Resumed a schedule"), inverse: (api, a) => () => api.pauseJob(...([a[0], a[1]] as never[])) },
  runJob: { what: () => t("Ran a scheduled chat now"), why: () => t("The run already started.") },
  moveJob: { what: () => t("Moved a schedule"), why: () => t("Move it back in the panel.") },
  // Setup checklist: ticks and skips go back.
  setupItem: {
    what: (a) => ({ done: t("Ticked a setup item"), undone: t("Unticked a setup item"), skip: t("Put a setup item off"), decline: t("Said no to a setup item"), unskip: t("Brought a setup item back") })[String(a[1])] ?? t("Changed a setup item"),
    why: () => t("Change it again in the checklist."),
    inverse: (api, a) => {
      const back = setupBack[String(a[1])];
      return back ? () => api.setupItem(...([a[0], back] as never[])) : null;
    },
  },
  githubStarNow: { what: () => t("Starred Dreamshift on GitHub"), why: () => t("Unstar it on GitHub.") },
  githubStarDismiss: { what: () => t("Closed the GitHub star prompt"), why: () => t("It is not shown again.") },
  meshSwitchSeen: { what: () => t("Closed the Dreamshift network notice"), why: () => t("It is not shown again.") },
  sharedChatsSeen: { what: () => t("Closed the shared chats notice"), why: () => t("It is not shown again.") },
  // Places and providers
  addPlace: {
    what: () => t("Added a place"),
    area: "places",
    skip: (a) => Boolean((a[0] as { id?: string } | null)?.id), // With an id it updates a place; Environments.tsx records that step.
    inverse: (api, _a, p) => {
      const id = (p as { id?: string } | null)?.id;
      return id ? () => api.removePlace(...([id] as never[])) : null;
    },
  },
  // With the place it was (Environments.tsx, Places.tsx) Z adds it back, as the default again if it was.
  removePlace: {
    what: (a) => (a[1] ? t("Removed {name}", { name: (a[1] as RemovedPlace).place.name }) : t("Removed a place")),
    why: () => t("Add it again in Places (⇧P)."),
    area: "places",
    inverse: (api, a) => {
      const was = a[1] as RemovedPlace | undefined;
      if (!was) return null;
      return async () => {
        await api.addPlace(...([was.place] as never[]));
        if (was.default) await api.defaultPlace(...([a[0]] as never[]));
      };
    },
  },
  addProvider: {
    what: () => t("Added a provider"),
    area: "providers",
    inverse: (api, _a, p) => {
      const id = (p as { id?: string } | null)?.id;
      return id ? () => api.removeProvider(...([id] as never[])) : null;
    },
  },
  removeProvider: { what: () => t("Removed a provider"), why: () => t("Add it again in Models; its key is gone.") },
  updateProvider: { what: () => t("Changed a provider"), why: () => t("Change it again in Models.") },
  providerKey: { what: () => t("Saved a provider key"), why: SECRET },
  setProviderKey: { what: () => t("Saved a provider key"), why: SECRET },
  providerLogin: { what: () => t("Signed in to a provider"), why: SECRET },
  providerLoginCode: { what: () => t("Sent the sign-in code"), why: SECRET },
  codexLoginStart: { what: () => t("Signed in to a provider"), why: SECRET },
  codexLoginCallback: { what: () => t("Sent the sign-in code"), why: SECRET },
  codexLoginCancel: { what: () => t("Cancelled ChatGPT sign-in"), why: () => t("Change it again in Models.") },
  // Claude accounts
  loginAccount: { what: () => t("Signed in to Claude"), why: SECRET },
  addAccount: { what: () => t("Added a Claude account"), why: SECRET },
  addAccountCode: { what: () => t("Sent the sign-in code"), why: SECRET },
  claudeFromComputerStart: { what: () => t("Started a Claude key on your computer"), why: SECRET },
  claudeFromComputerCode: { what: () => t("Sent the sign-in code"), why: SECRET },
  claudeFromComputerCancel: { what: () => t("Cancelled the Claude key on your computer"), why: () => t("Start it again on the AI account screen.") },
  signInOnComputer: { what: () => t("Opened a sign-in page on your computer"), why: () => t("Close the page there; nothing was signed in yet.") },
  accountRemove: { what: () => t("Removed a Claude account"), why: () => t("Add it again with ⇧A.") },
  removeAccount: { what: () => t("Removed a Claude account"), why: () => t("Add it again with ⇧A.") },
  providerAccountOrder: {
    what: (a) => (a[2] ? t("Changed the order of the {name} accounts", { name: (a[2] as AccountOrderBefore).name }) : t("Changed the account order")),
    why: () => t("Change it again in Models."),
    area: "providers",
    inverse: (api, a) => (a[2] ? () => api.providerAccountOrder(...([a[0], (a[2] as AccountOrderBefore).order] as never[])) : null),
  },
  providerAccountSharing: { what: () => t("Changed who may use an account"), why: () => t("Change it again on the account.") },
  accountSharing: { what: () => t("Changed who may use an account"), why: () => t("Change it again on the account.") },
  usagePlan: { what: () => t("Set an account's plan"), why: () => t("Pick the plan again on the Usage page.") },
  // Shared sounds (Settings › Notifications › Sound when a chat needs you, sound.ts): everyone here hears them.
  addSound: { what: () => t("Added a sound"), why: () => t("Remove it in Settings › Notifications.") },
  removeSound: { what: () => t("Removed a sound for everyone"), why: () => t("Add the file again in Settings › Notifications.") },
  // Server
  setServerUpdate: { what: () => t("Changed server updates"), why: () => t("An update cannot be taken back; change the setting again.") },
  serverSecuritySettings: { what: () => t("Changed the server security settings"), why: SECURITY },
  // Team changes server access or issues a one-time credential.
  setPersonAdmin: { what: () => t("Changed a person's role"), why: SECURITY },
  removePerson: { what: () => t("Removed a person from the server"), why: SECURITY },
  newInvite: { what: () => t("Made an invite link"), why: SECURITY },
  // WhatsApp
  whatsappLink: { what: () => t("Linked WhatsApp"), why: () => t("Unlink it in Settings › Messenger apps › WhatsApp.") },
  whatsappUnlink: { what: () => t("Unlinked WhatsApp"), why: () => t("Link it again with a new QR code.") },
  whatsappAllow: { what: () => t("Changed who may write on WhatsApp"), why: () => t("Change the list again in Settings › Messenger apps › WhatsApp.") },
  whatsappInvite: { what: () => t("Made a WhatsApp invite"), why: () => t("The code is out; it runs out after 24 h.") },
  whatsappNewChat: { what: () => t("Started a new WhatsApp chat"), why: () => t("The old chat is in the chat log.") },
  // Passwords and website logins
  siteLoginsAddFree: { what: () => t("Added a password vault"), why: SECRET },
  siteLoginsAddFreeOther: { what: () => t("Added a password vault"), why: SECRET },
  siteLoginsRemove: { what: () => t("Removed a password vault"), why: SECRET },
  siteLoginsRemoveMac: { what: () => t("Removed a vault of your computer"), why: SECRET },
  computerSetUp: { what: () => t("Set up this computer for your vaults"), why: SECRET },
  computerShare: { what: () => t("Gave your phone the vaults of this computer"), why: SECRET },
  passwordVault: { what: () => t("Made a password vault"), why: SECRET },
  passwordLevel: { what: () => t("Changed a vault's level"), why: SECURITY },
  passwordDeleteVault: { what: () => t("Deleted a password vault"), why: SECRET },
  passwordItem: { what: () => t("Saved a password"), why: () => t("Its old values are in the item's history.") },
  passwordDeleteItem: {
    what: (a) => (a[2] === false ? t("Deleted a password for good") : t("Put a password in the archive")),
    why: () => t("It is deleted for good."),
    inverse: (api, a) => (a[2] === false ? null : () => api.passwordRestoreItem(...([a[0], a[1]] as never[]))),
    area: "passwords",
  },
  passwordRestoreItem: { what: () => t("Restored a password"), inverse: (api, a) => () => api.passwordDeleteItem(...([a[0], a[1], true] as never[])), area: "passwords" },
  passwordMove: { what: () => t("Moved a password"), why: () => t("Move it back in Passwords.") },
  passwordMoveMany: { what: () => t("Moved passwords"), why: () => t("Move them back in Passwords.") },
  passwordImport: { what: () => t("Imported passwords"), why: () => t("Delete them in Passwords.") },
  passwordCopy: { what: () => t("Copied a vault"), why: () => t("Delete the copy in Passwords.") },
  passwordStopSync: { what: () => t("Stopped a vault's sync"), why: () => t("Copy it in again to sync.") },
  // Settings › Passwords and keys › Keys (docs/secrets.md): a key went to the server; a level is a security setting.
  secretSet: { what: () => t("Saved a key"), why: SECRET },
  secretLevel: { what: () => t("Changed a key's level"), why: SECURITY },
  secretDelete: { what: () => t("Deleted a key"), why: () => t("It is in its vault's archive; store it again on Settings › Passwords and keys › Keys.") },
  secretTitle: { what: () => t("Renamed a key"), why: () => t("Rename it again on Settings › Passwords and keys › Keys.") },
  // Your computer and the phone
  macPairing: { what: () => t("Paired a computer"), why: SECURITY },
  macUnpair: { what: () => t("Unpaired a computer"), why: SECURITY },
  macPrimary: { what: () => t("Changed the default computer"), why: () => t("Pick it again in ⇧D.") },
  macAuto: { what: () => t("Changed “Run without asking”"), why: SECURITY },
  macAwake: {
    what: (a) => (a[0] ? t("Turned Keep awake on") : t("Turned Keep awake off")),
    inverse: (api, a) => () => api.macAwake(...([!a[0], a[1]] as never[])),
  },
  // `latest`: nothing to update, so no step.
  updateComputer: { what: () => t("Updated Dreamshift on a computer"), why: () => t("An update cannot be taken back."), none: (r) => (r as { state?: string } | undefined)?.state === "latest" },
  // Settings › Import from your computer: what came in is in its place already (passwords, keys, connectors, chats).
  importComputerRun: { what: () => t("Imported from your computer"), why: () => t("Remove what you do not want where it landed.") },
  macClosing: { what: () => t("Moved chats off your computer"), why: () => t("They go on on the server; move one back with ⇧P.") },
  macGuard: { what: () => t("Changed the Mac guard"), why: SECURITY },
  macGuardForget: { what: () => t("Forgot the phone"), why: SECURITY },
  macGuardWindow: { what: () => t("Changed how long an approval lasts"), why: SECURITY },
  cuaGrant: { what: () => t("Gave Cua Driver a permission"), why: SECURITY },
  meshJoin: { what: () => t("Made an invite link"), why: SECURITY },
  meshRemove: { what: () => t("Removed a device"), why: SECURITY },
  deleteMeshShare: { what: () => t("Stopped a shared link"), why: () => t("Its link is gone; share the port again for a new link.") },
  // Published pages: public at once, so no Undo (Unpublish is the way back; a page unpublished needs Publish again).
  publish: { what: () => t("Published a page"), why: () => t("It was public at once; Unpublish it in its full screen.") },
  unpublish: { what: () => t("Unpublished a page"), why: () => t("Its link is gone; Publish it again for a new link.") },
  // Connectors and keys
  saveConnectors: { what: () => t("Changed the connectors"), why: () => t("Change them again in ⇧M.") },
  kitAdd: { what: () => t("Added a connector"), why: () => t("Remove it in Connectors.") },
  kitRemove: { what: () => t("Removed a connector"), why: () => t("Add it again in Connectors.") },
  kitRename: {
    what: () => t("Renamed a connector"),
    area: "connectors",
    // Back to the old account name: the service is the new name minus its account, the old account what the old name had after it.
    inverse: (api, a, r) => {
      const to = (r as { name?: string } | undefined)?.name;
      const from = String(a[0] ?? "");
      const account = String(a[1] ?? "");
      if (!to) return null;
      const service = account && to.endsWith(`-${account}`) ? to.slice(0, -(account.length + 1)) : to;
      const back = from.startsWith(`${service}-`) ? from.slice(service.length + 1) : "";
      return () => api.kitRename(...([to, back] as never[]));
    },
  },
  kitLogin: { what: () => t("Signed in a connector"), why: SECRET },
  connectConnector: { what: () => t("Added a connector"), why: () => t("Remove it in Connectors.") },
  // The pasted address of a finished OAuth sign-in (Connectors.tsx): the connector's token is on the server.
  oauthCallback: { what: () => t("Signed in a connector"), why: SECRET },
  install: { what: () => t("Installed what Dreamshift needs"), why: () => t("Installed programs stay on this computer: agents need them.") },
  setKey: { what: () => t("Saved a key"), why: SECRET },
  deleteKey: { what: () => t("Deleted a key"), why: SECRET },
  replaceSecret: { what: () => t("Replaced a key"), why: SECRET },
  loginAgain: { what: () => t("Signed in again"), why: SECRET },
  loginDevice: { what: () => t("Signed in again"), why: SECRET },
  setConnectorLevel: { what: () => t("Changed a connector's level"), why: () => t("Set it again in Connectors.") },
  githubLogout: { what: () => t("Signed out of GitHub"), why: () => t("Sign in again in Settings › Connectors › GitHub.") },
  // The GitHub App of the sign-in: a change drops the old app's token, so going back needs a new sign-in too.
  setGithubApp: { what: () => t("Changed the GitHub App"), why: () => t("Set the other app again in Settings › Connectors › GitHub and sign in again.") },
  // Server browser
  setHomeIp: { what: () => t("Changed the residential IP settings"), why: () => t("Change it again in the browser's settings.") },
  setCardTick: { what: () => t("Changed a card's tickbox"), why: () => t("Click it again on the card.") },
  browserRoute: { what: () => t("Changed where a site goes out"), why: () => t("Change it again in the browser's settings.") },
  setSensitiveSites: { what: () => t("Changed the sensitive sites"), why: () => t("Change the list again.") },
  macBrowserSettings: { what: () => t("Changed the Dreamshift Chrome settings"), why: () => t("Change them again.") },
  macBrowserSend: { what: () => t("Sent a login to the server"), why: SECRET },
  macBrowserShare: { what: () => t("Changed sharing of your Chrome"), why: SECURITY },
  // The Inbox. Done, snooze, drafts, channels added, levels, styles, rules and drafts' settings record a real inverse at
  // the click (InboxPage.tsx).
  inboxSend: { what: () => t("Sent a message"), why: () => t("It went out already.") },
  inboxCompose: { what: () => t("Sent a new mail"), why: () => t("It went out already.") },
  inboxResearch: { what: () => t("Asked the agent for research and a draft"), why: MESSAGE },
  inboxStudyStyle: { what: () => t("Started a study of your writing style"), why: () => t("The agent already works on it.") },
  inboxRemoveSource: { what: () => t("Removed a channel"), why: () => t("Its conversations went with it; add the channel again to read them.") },
  inboxRemoveThread: { what: () => t("Removed a conversation"), why: () => t("It comes back with the channel's next sync.") },
  // Snippets: a new one goes again, an edit goes back to what it was, a deleted one comes back (same id).
  saveSnippet: {
    what: (a) => ((a[0] as { id?: string })?.id ? t("Changed the snippet {name}", { name: (a[0] as { name: string }).name }) : t("Made the snippet {name}", { name: (a[0] as { name: string }).name })),
    inverse: (api, _a, r) => {
      const res = r as { snippet: { id: string }; before: Record<string, unknown> | null } | undefined;
      if (!res?.snippet) return null;
      return res.before ? () => api.saveSnippet(...([res.before] as never[])) : () => api.deleteSnippet(...([res.snippet.id] as never[]));
    },
    area: "snippets",
  },
  deleteSnippet: {
    what: () => t("Deleted a snippet"),
    inverse: (api, _a, r) => {
      const s = (r as { snippet?: Record<string, unknown> } | undefined)?.snippet;
      return s ? () => api.saveSnippet(...([s] as never[])) : null;
    },
    area: "snippets",
  },
  // Chat
  react: { what: (a) => (a[3] ? t("Reacted to a message") : t("Took back a reaction")), inverse: (api, a) => () => api.react(...([a[0], a[1], a[2], !a[3]] as never[])) },
  sendNow: { what: () => t("Sent a waiting message now"), why: MESSAGE },
  slashOut: { what: () => t("Ran a slash command"), why: () => t("It already ran.") },
  // Messengers (Telegram, Slack, Discord, Email)
  channelSetup: { what: () => t("Set up a messenger"), why: SECRET },
  channelLink: { what: () => t("Made a link code"), why: () => t("The code is out; it runs out by itself.") },
  channelAllow: { what: () => t("Changed who may write"), why: () => t("Change the list again on the messenger's page.") },
  channelUnlink: { what: () => t("Unlinked a messenger"), why: () => t("Link it again with a new code.") },
  // Sign-ins, approvals and the browser connection
  authorizeOpenRouter: { what: () => t("Signed in to OpenRouter"), why: SECRET },
  addAccountCancel: { what: () => t("Cancelled adding an account"), why: () => t("Add it again with ⇧A.") },
  siteLoginsAskMac: { what: () => t("Asked your computer for an approval"), why: () => t("The request is out; deny it there.") },
  siteLoginsAskPhone: { what: () => t("Asked your phone for an approval"), why: () => t("The request is out; deny it there.") },
  siteLoginsDeny: { what: () => t("Denied a login request"), why: SECURITY },
  siteLoginsRetry: { what: () => t("Retried a failed approval"), why: SECURITY },
  approvalsEnd: { what: () => t("Ended an access"), why: () => t("An ended access never comes back by Undo: the agent asks again and you approve it anew.") },
  macForgetRefused: { what: () => t("Forgot a refused computer"), why: SECURITY },
  chromeBridgeInstall: { what: () => t("Installed the browser connection"), why: SECURITY },
  chromeBridgeReload: { what: () => t("Reloaded the browser connection"), why: () => t("It already reloaded.") },
  chromeBridgeCode: { what: () => t("Made a browser connection code"), why: SECURITY },
  chromeBridgeRotate: { what: () => t("Made a new browser connection key"), why: SECURITY },
  webPushSubscribe: { what: () => t("Turned on notifications in this browser"), why: () => t("Turn them off again in Settings › Notifications.") },
  webPushRemove: { what: () => t("Turned off notifications in this browser"), why: () => t("Turn them on again in Settings › Notifications.") },
  onboardingFinish: { what: () => t("Finished the welcome tour"), why: () => t("Open it again with ⌘K › Welcome tour.") },
  // Incoming webhooks (Settings › Webhooks): secret tokens and reply permissions stay explicit clicks.
  createWebhook: { what: () => t("Created a webhook"), why: SECURITY },
  updateWebhook: { what: () => t("Changed a webhook"), why: SECURITY },
  revokeWebhook: { what: () => t("Revoked a webhook"), why: SECURITY },
  // To-do labels (the To-dos page)
  importLinear: { what: () => t("Imported from Linear"), why: () => t("Delete the to-dos you do not want.") },
  importGithub: { what: () => t("Imported from GitHub"), why: () => t("Delete the to-dos you do not want.") },
  importCsv: { what: () => t("Imported a CSV file"), why: () => t("Delete the to-dos you do not want.") },
  // Settings › Memory: a forgotten note is in the trash, so forget and restore take each other back; a new note goes
  // again; an edit has no old text here.
  // Area "memory": the page reloads after their Z; topic `memory:forget:…`: its own "Forgot … Undo" runs that step (undoTopic).
  forgetMemoryNote: { what: () => t("Forgot a memory note"), area: "memory", topic: (a) => `memory:forget:${a[0]}`, inverse: (api, a) => () => api.restoreMemoryNote(...([a[0]] as never[])) },
  restoreMemoryNote: { what: () => t("Restored a memory note"), area: "memory", topic: (a) => `memory:restore:${a[0]}`, inverse: (api, a) => () => api.forgetMemoryNote(...([a[0]] as never[])) },
  saveMemoryNote: {
    // A note without a name may still go into one that is there (`created: false`): the answer says which.
    what: () => t("Saved a memory note"),
    done: (_a, r) => ((r as { created?: boolean } | undefined)?.created ? t("Added a memory note") : t("Changed a memory note")),
    area: "memory",
    topic: () => "memory:save",
    why: () => t("Edit it again in Settings › Memory."),
    inverse: (api, _a, r) => {
      const res = r as { name?: string; created?: boolean } | undefined;
      return res?.created && res.name ? () => api.forgetMemoryNote(...([res.name] as never[])) : null;
    },
  },
  importMemory: { what: () => t("Imported memory notes"), why: () => t("Forget the notes you do not want in Settings › Memory.") },
  // A project's text files (ProjectPage.tsx): the page shows the service's list of its last change.
  changeProjectFiles: {
    what: (a) => ((a[1] as { remove?: string })?.remove ? t("Removed a project file") : t("Added a project file")),
    why: (a) => ((a[1] as { remove?: string })?.remove ? t("Add the file again on the project's page.") : t("Remove it on the project's page.")),
  },
};

/** Change calls whose place of the click records the step itself (with a real inverse where there is one): the
 *  table must not record them a second time. */
export const AT_CLICK = [
  // A Codex or Antigravity account's usage cap (ModelsPage.tsx saveProviderCap): its undo puts the cap before back.
  "providerCap",
  // "Use for new chats" (ModelsPage.tsx, dialogs.tsx useForNew): its undo puts back the default, the order and the account.
  "useForNew",
  "use", "switchAccount", "defaultPlace", "openSideChat", "setSeen", "create", "todoTask", "reply", "setBugOffers", "setClipboard",
  "fixSystem", "setupAgent", "remind", "fork", "setBot", "archiveBot", "nameJob", "cronJob", "setWork", "rename", "saveSettings", "accountOrder", "providerEmail",
  "addTodo", "editTodo", "deleteTodo", "addTodoGroup", "editTodoGroup", "deleteTodoGroup",
  "addIssue", "editIssue", "deleteIssue", "restoreIssue", "addIssueGroup", "editIssueGroup", "deleteIssueGroup", "restoreIssueGroup", "setIssueLabel", "deleteIssueLabel",
  "speechPrefs", "speechMachine",
  "inboxSetRules", "inboxSetAuto", "inboxAddSource", "inboxEditSource", "inboxEditThread", "inboxGmail", "inboxSlackReact",
  // Send timing (SendTiming.tsx): the held send's Undo cancels it, a cancelled send later comes back, the undo window goes back.
  "inboxOutSend", "inboxOutCancel", "inboxOutRestore", "inboxFollowUpCancel", "inboxUndoWindow",
  // Decision stack (Stack.tsx): a pick records its undo (stackUndo), close records reopen (stackClose); stackUndo itself is the way back.
  "stackPick", "stackUndo", "stackClose",
  // Keybindings (Keybindings.tsx): a changed key and "Reset all" record their step, whose undo saves the keys as they were.
  "setKeybinding", "changeKeybindings", "resetKeybindings",
  // Settings › Environments (Environments.tsx): renaming a device records its undo step at the click.
  "meshRename", "macRename",
  // App.tsx: "Show working chats separately" records its switch back; restore is the Undo of archive and reminders itself.
  "setWorkingChip", "restore",
  // App.tsx: priority (⇧X) goes back to the priority before, with the time it had left.
  "setPriority",
  // Settings › Maintenance (App.tsx changeCare, pickLocal): a care switch and this computer's update channel go back.
  "setCare", "setUpdateChannel",
  // A Claude account's usage cap (ModelsPage.tsx saveCap), like providerCap: its undo puts the cap before back.
  "accountCap",
  // A vault's new name (PasswordVaults.tsx RenameVault): its undo gives it the old name again.
  "passwordRename",
  // Which notifications this browser gets (Settings.tsx): its undo puts the kinds before back.
  "webPushKinds",
];
/** Calls that change nothing a person would take back: they read, check, open or preview something, or keep an edit
 *  that has its own undo (the file editor's ⌘Z). */
export const NO_STEP = [
  "saveFile", "rewindPreview", "inboxSession", "inboxSync", "inboxSearch", "inboxOpen", "inboxContacts", "snippets", "inboxOutbox", "passwordPreview", "passwordGenerate", "passwordReveal", "terminal", "openTerminal",
  "openClaude", "browserTicket", "macBrowserOpen", "checkLogin", "accountCheck", "providerCheck", "addAccountStatus", "retryVoice", "cancelVoice",
  // The tour's answers: each step has its own Back in the tour.
  "onboardingStep",
  // Continue acknowledges the welcome screen without changing any setup settings.
  "onboardingWelcome",
  // The bug report preview (web/BugReport.tsx): it only builds the report to show; nothing is sent or saved.
  "bugPreview",
  // A CSV file's preview in Settings › To-dos › Import to-dos (web/TodoSettings.tsx): it only reads the file; nothing is added.
  "previewCsv",
  // A closed Add phone box drops its typed phone code (server/paircodes.ts): a code shown again is a new one.
  "meshJoinDrop",
  // A widget page's preview address: only adds the page to the task's page list in the local browser, like opening it.
  "widgetLocalBrowser",
  // A file path clicked in the chat (server/openpath.ts): only opens the file in the local browser and adds it to the
  // chat's page list, like opening a page.
  "openPath",
  // The profile picture (Settings › Updates and system): the row itself is the way back (Use initials, Upload…).
  "setProfilePicture",
  // A dev server (web/devservers.ts): starting it again is its own undo; nothing of the person's data changes.
  "devServerStart", "devServerRestart", "devServerStop",
  // The desktop app reports its own version (Settings › Maintenance › Versions); nothing the person changed.
  "deviceSeen",
  // clipboard_set (server/clipboard.ts): a window says it is in use, a device reports a copy; nothing to take back.
  "clipboardHere", "clipboardCopied",
  // The app reports the person's time zone on start (App.tsx): no click of the person's.
  "setTimeZone",
  // Learned dictionary words from edits to dictated text (web/dictlearn.ts): automatic background learning, removable in Settings › Voice › Dictionary.
  "speechLearn",
  // Bring in chats (web/ImportSessions.tsx): the new tasks are the result; archive one to take it back.
  "importSessions",
  // Add a person (Settings › Team): makes a Linux user on the server; a person is removed by an admin on the server, not by Undo.
  "addPerson",
  // Settings › Passwords and keys › Keys: showing a value and checking a key change nothing.
  "secretReveal", "secretCheck",
  // Bot goal tracking preview (web/BotGoal.tsx, web/BotDetails.tsx): only computes the first check time; nothing is saved.
  "previewGoalTracking",
  // One-time v0.6.0 Dreamshift rebrand reveal acknowledgement (web/BrandReveal.tsx): not undone by ⌘Z.
  "setBrandRevealed",
  // A vault login's current one-time code (PasswordVaults.tsx): only reads it.
  "passwordCode",
  // Settings › Notifications › Send a test: one test notification, nothing saved.
  "webPushTest",
  // Settings › Import from your computer: the scan only reads what the computer has (importComputerRun has the step).
  "importComputerScan",
  // The setup wizard tells the service which steps it shows (Onboarding.tsx, no click of the person's).
  "onboardingSteps",
  // The phone gets a notification whose tap opens linking (BindSwitch.tsx); nothing is saved.
  "passwordSwitchPhone",
  // Dictated text cleaned up for the reply box (voicetext.ts); the box's own edit history has it.
  "cleanupDictated",
  // A recording or a file for the reply box (voicetext.ts, Attach.tsx, Browser.tsx): the message that carries it has the step.
  "voice", "upload",
  // Settings › Voice › Test: transcribes a test recording; nothing is saved.
  "speechTest",
  // The outbox sends a kept request again (optimistic.ts): its step came with the first try.
  "resend",
  // Opens the GitHub sign-in terminal; the sign-in is the person's own step there (Sign out: Settings › Connectors › GitHub).
  "githubLogin",
];

/** Wraps every listed call of the api so that it records its step at the click (dropped again when the call fails). */
export function withUndo<T extends Record<string, unknown>>(raw: T, table: Record<string, Entry> = UNDO_TABLE): T {
  const out: Record<string, unknown> = { ...raw };
  for (const [name, e] of Object.entries(table)) {
    const fn = raw[name];
    if (typeof fn !== "function") continue;
    out[name] = (...args: unknown[]) => {
      if (e.skip?.(args)) return (fn as (...a: unknown[]) => Promise<unknown>)(...args);
      const what = typeof e.what === "function" ? e.what(args) : e.what;
      const why = (typeof e.why === "function" ? e.why(args) : e.why) || t("This cannot be taken back.");
      let inv: (() => unknown) | null = null;
      let done = false;
      const topic = e.topic?.(args);
      const step: UndoStep | null = e.inverse
        ? record(
            what,
            () => {
              if (!done) throw new Error(t("It has not finished yet."));
              if (!inv) throw new Error(why);
              return inv();
            },
            { topic, area: e.area },
          )
        : recordCant(what, why, topic);
      const run = (fn as (...a: unknown[]) => Promise<unknown>)(...args).then(
        (r) => {
          done = true;
          if (step && e.none?.(r)) history.drop(step);
          if (step && e.done) step.what = e.done(args, r);
          if (e.inverse) inv = e.inverse(raw as unknown as Calls, args, r);
          return r;
        },
        (err) => {
          if (step) history.drop(step);
          throw err;
        },
      );
      // A Z before the answer must not take the step off for good (#2366): it stays for the Z after it. So does a step
      // the answer may still take away (`none`): until then Z says "It has not finished yet".
      return e.inverse || e.none ? pendingWhile(step, run) : run;
    };
  }
  return out as T;
}
