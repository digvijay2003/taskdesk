import assert from "node:assert/strict";
import { test } from "node:test";
import { history, onUndone, undoLast, undoTopic } from "./undo.ts";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AT_CLICK, NO_STEP, UNDO_TABLE, startChatWithUndo, withUndo } from "./undoapi.ts";

const calls: string[] = [];
const raw = {
  action: async (id: string, a: string) => void calls.push(`${a} ${id}`),
  setupItem: async (id: string, a: string) => void calls.push(`setup ${id} ${a}`),
  addPlace: async (_b: { name: string }) => ({ id: "p1" }),
  removePlace: async (id: string) => void calls.push(`remove ${id}`),
  macAwake: async (on: boolean, mac?: string) => void calls.push(`awake ${on} ${mac ?? ""}`),
  setKey: async () => ({}),
  compact: async () => Promise.reject(new Error("busy")),
  issues: async () => [],
  setModel: async (id: string, provider: string, model: string, _was?: object, traits?: object) => void calls.push(`model ${id} ${provider}/${model}${traits ? ` ${JSON.stringify(traits)}` : ""}`),
  setTraits: async (id: string, traits: object) => void calls.push(`traits ${id} ${JSON.stringify(traits)}`),
};
const api = withUndo(raw);

test("withUndo: a listed change records its step; a read records nothing", async () => {
  history.clear();
  await api.issues();
  assert.equal(history.size(), 0);
  await api.setKey();
  assert.equal(history.size(), 1);
  const r = await undoLast();
  assert.equal(r.ok, false);
  assert.match(r.text, /^Can't undo: Saved a key\./);
});

test("withUndo: inverses from the arguments and the answer", async () => {
  history.clear();
  calls.length = 0;
  await api.action("t1", "stop");
  await api.setupItem("gh", "done");
  await api.addPlace({ name: "box" });
  await api.macAwake(false, "m1");
  assert.equal(history.size(), 4);
  for (let i = 0; i < 4; i++) assert.equal((await undoLast()).ok, true);
  assert.deepEqual(calls, ["stop t1", "setup gh done", "awake false m1", "awake true m1", "remove p1", "setup gh undone", "resume t1"]);
});

test("withUndo: a model change is one step: Z puts back the model and the options it changed (#7738)", async () => {
  history.clear();
  calls.length = 0;
  await api.setModel("t1", "claude", "sonnet", { provider: "codex", model: "gpt-5.5", traits: { reasoningEffort: "high" } });
  assert.equal(history.size(), 1);
  assert.equal((await undoLast()).ok, true);
  assert.deepEqual(calls, ["model t1 claude/sonnet", 'model t1 codex/gpt-5.5 {"reasoningEffort":"high"}']);
});

test("withUndo: a pick with options is one step until both are sent; Z sends model, then options, in order", async () => {
  history.clear();
  calls.length = 0;
  let model!: () => void;
  const order: string[] = [];
  const picks = withUndo({
    ...raw,
    // As api.ts: the model first, the options only once it is set; the call answers after both.
    setModel: async (id: string, provider: string, m: string, _was?: object, traits?: object) => {
      await new Promise<void>((r) => (model = r));
      order.push(`model ${id} ${provider}/${m}`);
      if (traits) order.push(`traits ${id} ${JSON.stringify(traits)}`);
    },
  });
  const pick = picks.setModel("t1", "claude", "opus", { provider: "codex", model: "gpt-5.5", traits: { reasoningEffort: "high" } }, { thinking: "max" });
  assert.match((await undoLast()).text, /It has not finished yet/);
  model();
  await pick;
  const back = undoLast();
  model();
  assert.equal((await back).ok, true);
  assert.deepEqual(order, ['model t1 claude/opus', 'traits t1 {"thinking":"max"}', "model t1 codex/gpt-5.5", 'traits t1 {"reasoningEffort":"high"}']);
  assert.deepEqual(calls, [], "the options go back with the model's call, not by a call of their own beside it");
});

test("withUndo: Z unpins a chat and brings a forgotten memory note back; a new note goes again", async () => {
  history.clear();
  calls.length = 0;
  const notes = withUndo({
    ...raw,
    setPinned: async (id: string, on: boolean) => void calls.push(`pin ${id} ${on}`),
    forgetMemoryNote: async (name: string) => (calls.push(`forget ${name}`), { name }),
    restoreMemoryNote: async (name: string) => (calls.push(`restore ${name}`), { name }),
    saveMemoryNote: async (_n: { type: string; description: string; body: string }) => ({ name: "new_note", created: true }),
  });
  await notes.setPinned("t1", true);
  await notes.forgetMemoryNote("role");
  await notes.saveMemoryNote({ type: "user", description: "d", body: "b" });
  for (let i = 0; i < 3; i++) assert.equal((await undoLast()).ok, true);
  assert.deepEqual(calls, ["pin t1 true", "forget role", "forget new_note", "restore role", "pin t1 false"]);
  // A note saved into one that was there is a change, not a new note; an update with nothing new records nothing.
  const merged = withUndo({ ...raw, saveMemoryNote: async (_n: object) => ({ name: "role", created: false }), updateComputer: async (_m: string) => ({ state: "latest" }) });
  await merged.saveMemoryNote({});
  await merged.updateComputer("m1");
  assert.equal(history.size(), 1);
  assert.match((await undoLast()).text, /^Can't undo: Changed a memory note\./);
  // An update's step is there at the click and waits for the answer: a Z before it says so and takes nothing else
  // back; the answer `latest` takes the step away, `started` keeps it.
  let pinned = 0;
  const update = (state: string) => {
    let answer: () => void = () => {};
    const u = withUndo({ ...raw, setPinned: async (_id: string, _on: boolean) => void pinned++, updateComputer: (_m: string) => new Promise<{ state: string }>((r) => (answer = () => r({ state }))) });
    return { u, answer: () => answer() };
  };
  for (const state of ["latest", "started"]) {
    const { u, answer } = update(state);
    await u.setPinned("t1", true);
    const call = u.updateComputer("m1");
    assert.match((await undoLast()).text, /It has not finished yet/);
    assert.equal(history.size(), 2);
    answer();
    await call;
    assert.equal(history.size(), state === "latest" ? 1 : 2);
    if (state === "started") assert.match((await undoLast()).text, /^Can't undo: Updated Dreamshift on a computer\./);
    assert.equal((await undoLast()).ok, true);
    assert.equal(pinned, 2);
    pinned = 0;
  }
});

test("undoTopic: a page's own Undo runs that step, not the newest, and leaves no step for it", async () => {
  history.clear();
  calls.length = 0;
  const notes = withUndo({ ...raw, forgetMemoryNote: async (name: string) => ({ name }), restoreMemoryNote: async (name: string) => (calls.push(`restore ${name}`), { name }) });
  await notes.forgetMemoryNote("role");
  await api.setKey();
  const r = await undoTopic("memory:forget:role");
  assert.equal(r.ok, true);
  assert.deepEqual(calls, ["restore role"]);
  assert.equal(history.size(), 1);
});

test("withUndo: a place updated by id (a rename) records no step here; the click records its own", async () => {
  history.clear();
  const renamed = withUndo({ ...raw, addPlace: async (b: { id?: string; name: string }) => ({ id: b.id ?? "p1", name: b.name }) });
  await renamed.addPlace({ id: "p1", name: "renamed" });
  assert.equal(history.size(), 0);
});

test("withUndo: a removed SSH environment is one step: Z adds it back, as the default again if it was", async () => {
  history.clear();
  calls.length = 0;
  const places = withUndo({
    ...raw,
    addPlace: async (b: { id?: string; name: string; ssh?: string }) => (calls.push(`add ${b.id} ${b.name} ${b.ssh}`), { id: b.id }),
    defaultPlace: async (id: string) => void calls.push(`default ${id}`),
    removePlace: async (id: string, _was?: object) => void calls.push(`remove ${id}`),
  });
  const place = { id: "lab", name: "Lab", ssh: "me@lab" };
  await places.removePlace("lab", { place, default: false });
  assert.equal(history.size(), 1);
  assert.deepEqual(await undoLast(), { ok: true, text: "Undone: Removed Lab" });
  await places.removePlace("lab", { place, default: true });
  assert.equal((await undoLast()).ok, true);
  assert.equal(history.size(), 0);
  assert.deepEqual(calls, ["remove lab", "add lab Lab me@lab", "remove lab", "add lab Lab me@lab", "default lab"]);
});

test("withUndo: a new order of an agent's accounts is one step: Z puts the order before back", async () => {
  history.clear();
  calls.length = 0;
  const providers = withUndo({ ...raw, providerAccountOrder: async (id: string, order: string[], _was?: object) => void calls.push(`order ${id} ${order.join()}`) });
  await providers.providerAccountOrder("codex", ["b", "a"], { name: "Codex", order: ["a", "b"] });
  assert.equal(history.size(), 1);
  assert.deepEqual(await undoLast(), { ok: true, text: "Undone: Changed the order of the Codex accounts" });
  assert.deepEqual(calls, ["order codex b,a", "order codex a,b"]);
  // Without the order before (Models › Use first) Z says why.
  await providers.providerAccountOrder("codex", ["b", "a"]);
  assert.match((await undoLast()).text, /^Can't undo: Changed the account order\. Change it again in Models\./);
});

test("withUndo: Z before the answer keeps the step for the next Z", async () => {
  history.clear();
  calls.length = 0;
  let answer!: (p: { id: string }) => void;
  const slow = withUndo({ ...raw, addPlace: (_b: { name: string }) => new Promise<{ id: string }>((r) => (answer = r)) });
  const added = slow.addPlace({ name: "box" });
  assert.match((await undoLast()).text, /It has not finished yet/);
  answer({ id: "p2" });
  await added;
  assert.equal((await undoLast()).ok, true);
  assert.deepEqual(calls, ["remove p2"]);
});

test("withUndo: archive goes through without a step here (App.tsx records it); a failed call leaves none", async () => {
  history.clear();
  await api.action("t1", "archive");
  await assert.rejects(api.compact());
  assert.equal(history.size(), 0);
});

test("Z keeps the chat of the computer's fix once it has an answer", async () => {
  history.clear();
  calls.length = 0;
  let evs: { kind: string }[] = [{ kind: "user" }, { kind: "assistant" }];
  const fixApi = {
    ...raw,
    fixSystem: async () => ({ id: "f1" }),
    events: async () => evs,
  };
  const run = () => startChatWithUndo("Started an agent to free up this computer", fixApi.fixSystem, fixApi, async (id, call) => {
    calls.push(`remove ${id}`);
    await call();
  });
  await run();
  const kept = await undoLast();
  assert.equal(kept.ok, false);
  assert.match(kept.text, /The chat has work in it now/);
  assert.deepEqual(calls, []);

  evs = [{ kind: "user" }];
  await run();
  assert.equal((await undoLast()).ok, true);
  assert.deepEqual(calls, ["remove f1", "undo-create f1"]);
});

test("Z on the setup chat just started deletes it", async () => {
  history.clear();
  calls.length = 0;
  const setupCalls = { ...raw, events: async () => [{ kind: "user" }] };
  const removeChat = async (id: string, call: () => Promise<void>) => {
    calls.push(`remove ${id}`);
    await call();
  };
  await startChatWithUndo("Opened the setup chat", async () => ({ id: "s1" }), setupCalls, removeChat);
  assert.equal((await undoLast()).ok, true);
  assert.deepEqual(calls, ["remove s1", "undo-create s1"]);
  // The setup chat that was already working (no new one) is never deleted.
  calls.length = 0;
  await startChatWithUndo("Opened the setup chat", async () => ({ id: "s0", reused: true }), setupCalls, removeChat);
  const kept = await undoLast();
  assert.equal(kept.ok, false);
  assert.match(kept.text, /It was already working/);
  assert.deepEqual(calls, []);
});

test("withUndo: every entry names a call that exists", async () => {
  const { api: real } = await import("./api.ts").catch(() => ({ api: null }));
  if (!real) return; // api.ts needs a browser-ish global in some runs
  for (const name of Object.keys(UNDO_TABLE)) assert.equal(typeof (real as Record<string, unknown>)[name], "function", name);
});

// Every action adds an undo step (Tim, 09.12.2026): each change call the web makes is in the table, records its step at
// the click (AT_CLICK) or changes nothing to take back (NO_STEP). A new call fails here until it is in one of them.
/** The methods of every `call(` in a piece of api.ts: its first argument, past a type argument (`call<{ a: T<U> }>(`). */
function callMethods(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\bcall\b/g)) {
    let i = m.index + m[0].length;
    if (src[i] === "<") {
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === "<") depth++;
        else if (src[i] === ">" && src[i - 1] !== "=" && --depth === 0) break;
      }
      i++;
    }
    if (src[i] !== "(") continue;
    out.push(/^\(\s*([^,)]*)/.exec(src.slice(i))![1].trim());
  }
  return out;
}

test("every change call the web makes has an undo step", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const apiSrc = readFileSync(`${dir}api.ts`, "utf8");
  // The api object (`const rawApi = { … }`): each entry up to the next one, also when its call() is on the next line. A
  // shorthand entry (`upload,`) is the function of that name in api.ts. A change: a call() with any method but a literal
  // GET (a variable method like `resend`'s counts), or a fetch with a changing method.
  const body = /^const rawApi = \{\n([\s\S]*?)^\};/m.exec(apiSrc)![1];
  const entries = new Map<string, string>();
  for (const m of body.matchAll(/^ {2}(\w+)(:|,)([\s\S]*?)(?=^ {2}\w+[:,]|(?![\s\S]))/gm)) {
    const fn = m[2] === "," ? new RegExp(`^(?:async )?function ${m[1]}\\b[\\s\\S]*?^\\}`, "m").exec(apiSrc)?.[0] : m[3];
    entries.set(m[1], fn ?? "");
  }
  const changes = new Set(
    [...entries].filter(([, src]) => callMethods(src).some((x) => !/^["']GET["']$/.test(x)) || /method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/.test(src)).map(([n]) => n),
  );
  // Every use of the api in the web's code: a call (also a chain over lines, `api\n  .foo(`), or the call passed on by
  // reference (`sendFile(file, api.upload)`). plainApi skips the table, so a change through it records nothing there.
  const used = new Set<string>();
  const plain = new Set<string>();
  for (const f of readdirSync(dir, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(f) || f.includes(".test.") || f === "api.ts" || f.startsWith("i18n") || f.includes("node_modules")) continue;
    const src = readFileSync(`${dir}${f}`, "utf8");
    for (const m of src.matchAll(/\b(api|plainApi)\s*\.\s*(\w+)\b/g)) (m[1] === "api" ? used : plain).add(m[2]);
  }
  // A broken pattern never passes quietly: calls of each kind are found.
  for (const n of ["setPinned", "changeProjectFiles", "inboxOutSend", "upload", "resend"]) assert.ok(changes.has(n), `${n} is a change call`);
  for (const n of ["tasks", "memory", "sounds"]) assert.ok(entries.has(n) && !changes.has(n), `${n} only reads`);
  for (const n of ["setCare", "upload"]) assert.ok(used.has(n), `${n} is used`);
  const known = new Set([...Object.keys(UNDO_TABLE), ...AT_CLICK, ...NO_STEP]);
  const missing = [...used].filter((n) => changes.has(n) && !known.has(n));
  assert.deepEqual(missing, [], `no undo step for: ${missing.join(", ")} (add it to UNDO_TABLE, AT_CLICK or NO_STEP in undoapi.ts)`);
  const plainChanges = [...plain].filter((n) => changes.has(n));
  assert.deepEqual(plainChanges, [], `changes through plainApi record no step: ${plainChanges.join(", ")} (use api)`);
  for (const n of AT_CLICK) assert.ok(!(n in UNDO_TABLE), `${n} is in AT_CLICK and in UNDO_TABLE: it would record twice`);
  for (const n of known) assert.ok(entries.has(n), `${n} is listed in undoapi.ts but is no call of the api`);
});

test("withUndo: an undo step of data a page holds tells that page once it ran (snippets, passwords, places, connectors, providers, favorites, voice, memory)", async () => {
  history.clear();
  const seen: string[] = [];
  const offs = (["snippets", "passwords", "places", "connectors", "providers", "favorites", "voice", "memory"] as const).map((a) => onUndone(a, () => seen.push(a)));
  try {
    const pages = withUndo({
      ...raw,
      deleteSnippet: async (id: string) => ({ snippet: { id, name: "Thanks", body: "Thank you!" } }),
      saveSnippet: async (b: { id?: string }) => ({ snippet: b, before: null }),
      passwordDeleteItem: async (_v: string, _i: string, _archive?: boolean) => ({}),
      passwordRestoreItem: async (_v: string, _i: string) => ({}),
      kitRename: async (_n: string, a: string) => ({ name: `linear-${a}` }),
      addProvider: async (_b: object) => ({ id: "openai" }),
      removeProvider: async (_id: string) => ({}),
      setFavorites: async (favorites: object[], _was?: object[]) => ({ favorites }),
      speechModel: async (_id: string, _a: string) => ({}),
      forgetMemoryNote: async (name: string) => ({ name }),
      restoreMemoryNote: async (name: string) => ({ name }),
    });
    await pages.deleteSnippet("s1");
    await pages.passwordDeleteItem("v1", "i1", true);
    await pages.addPlace({ name: "box" });
    await pages.kitRename("linear", "work");
    await pages.addProvider({ kind: "openai" });
    await pages.setFavorites([{ provider: "openai", model: "gpt" }], []);
    await pages.speechModel("base", "cancel");
    await pages.forgetMemoryNote("role");
    for (let i = 0; i < 8; i++) assert.equal((await undoLast()).ok, true);
    assert.deepEqual(seen, ["memory", "voice", "favorites", "providers", "connectors", "places", "passwords", "snippets"]);
    // A step without an area (the agent stopped) and a step that could not be undone tell nobody.
    await pages.action("t1", "stop");
    await pages.setKey();
    await undoLast();
    await undoLast();
    assert.equal(seen.length, 8);
  } finally {
    for (const off of offs) off();
  }
});

// Every step Z can really take back changes data some page shows. Either the page hears it from the service's own
// live events (the chat list and its tasks, a chat's events, the setup list, the computer's state), or the entry names
// its area and that page reloads (useAfterUndo). A new inverse must pick one of the two.
const LIVE: Record<string, string> = {
  action: "tasks",
  setContext: "tasks",
  setTraits: "tasks",
  setModel: "tasks",
  setRouteMode: "tasks",
  setPinned: "tasks (updateTask sends the pins)",
  todo: "a chat's events (the done card)",
  pauseJob: "tasks (workflow)",
  resumeJob: "tasks (workflow)",
  setupItem: "setup-items",
  macAwake: "the computer's state",
  react: "a chat's events",
};
test("every undo-table step with an inverse names its area or is fed by live events", () => {
  const missing = Object.entries(UNDO_TABLE)
    .filter(([name, e]) => e.inverse && !e.area && !LIVE[name])
    .map(([name]) => name);
  assert.deepEqual(missing, []);
  for (const name of Object.keys(LIVE)) assert.ok(UNDO_TABLE[name]?.inverse && !UNDO_TABLE[name].area, `${name}: no inverse or has an area, drop it from LIVE`);
});
