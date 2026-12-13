import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { WHO } from "./issues.ts";
import { PRIORITY_CHOICES } from "./priority.ts";
import { SIDE_ROWS } from "./sidehide.ts";

// ⌘K keys its rows by command id and runs the first command with an id, so two commands with one id show twice
// (React reuses the row) and one of them never runs (#1098: "Sidebar: hide To-dos" was `side-todos` too).
const src = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const start = src.indexOf("const commands = useMemo(() => {");
const end = src.indexOf("return c.filter((x) => x.when !== false)", start);
const block = src.slice(start, end);

const literal = [...block.matchAll(/\bid: "([^"]+)"/g)].map((m) => m[1]);
const prefixes = [...new Set([...block.matchAll(/\bid: `([^`$]*)\$\{/g)].map((m) => m[1]))];

test("palette: the commands block is found", () => {
  assert.ok(start > 0 && end > start, "commands block in App.tsx");
  assert.ok(literal.length > 50, "literal ids");
  assert.ok(prefixes.length > 5, "templated ids");
});

test("palette: every fixed command id once", () => {
  const seen = new Set<string>();
  const twice = literal.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  assert.deepEqual(twice, []);
});

test("palette: a fixed id never shares the prefix of a generated one", () => {
  // Checked by hand against the values the generated ids take; anything new here needs the same check.
  const known: Record<string, string[]> = {
    "work-add": ["doing", "backlog", "jobs", "done"].map((t) => `work-${t}`),
    "todos-display": WHO.map((w) => `todos-${w.id}`),
    "priority-off": PRIORITY_CHOICES.map((c) => `priority-${c.minutes}`),
  };
  for (const id of literal) {
    const clash = prefixes.find((p) => id.startsWith(p));
    if (!clash) continue;
    assert.ok(known[id], `"${id}" starts like the generated \`${clash}…\` ids: give one of them its own prefix`);
    assert.ok(!known[id].includes(id), id);
  }
});

test("palette: the sidebar row commands do not reuse a side pane id", () => {
  for (const row of SIDE_ROWS) assert.ok(!literal.includes(`sidebar-${row}`), row);
  assert.ok(prefixes.includes("sidebar-"));
  assert.ok(literal.includes("side-todos"));
});

// Server messages and the docs send people to "⌘K → <command>". The palette finds a command only when every typed word is in
// its label, group or hint (`score` in dialogs.tsx), so a renamed command leaves those texts pointing at nothing: the errors
// said "⌘K → Change the model of this task" long after that command became "Model…".
const root = new URL("../", import.meta.url);
const words = (s: string) => s.toLowerCase().normalize("NFKD").split(/\s+/).filter(Boolean);
const named = block
  .split(/\bid: /)
  .slice(1)
  .map((cmd) => words([...cmd.matchAll(/\b(?:label|group|hint): ([^\n]*)/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((s) => s[1])).join(" ")));
const found = (phrase: string) => named.some((cmd) => words(phrase).every((w) => cmd.some((c) => c.includes(w))));

function references(): { where: string; phrase: string }[] {
  const files = [
    ...readdirSync(new URL("server/", root), { recursive: true }).map((f) => `server/${f}`).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")),
    ...readdirSync(new URL("docs/", root), { recursive: true }).map((f) => `docs/${f}`).filter((f) => f.endsWith(".md")),
    "README.md",
    "SETUP.md",
    "CLAUDE.md",
  ];
  const out: { where: string; phrase: string }[] = [];
  for (const file of files) {
    let text: string;
    try { text = readFileSync(new URL(file, root), "utf8"); } catch { continue; }
    text.split("\n").forEach((line, i) => {
      if (file.endsWith(".ts") && /^\s*(\/\/|\/\*|\*)/.test(line)) return; // comments may wrap mid-name
      for (const m of line.matchAll(/⌘K`? → (?:["“]([^"”]+)["”]|([^.),;'"`\n]+))/g)) {
        const phrase = (m[1] ?? m[2]).trim().replace(/ first$/, "");
        if (phrase) out.push({ where: `${file}:${i + 1}`, phrase });
      }
    });
  }
  return out;
}

test("palette: every '⌘K → …' in server messages and docs names a command the palette finds", () => {
  const refs = references();
  assert.ok(named.length > 50, "commands with a label");
  assert.ok(refs.some((r) => r.where.startsWith("server/")) && refs.some((r) => r.where.includes(".md:")), "references found");
  assert.ok(found("Model…") && found("Run this task on…") && !found("Change the model of this task"), "the matching rule");
  assert.deepEqual(refs.filter((r) => !found(r.phrase)).map((r) => `${r.where}: ⌘K → ${r.phrase}`), []);
});
