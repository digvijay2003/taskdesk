import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { actionsFor, envDevices, fitView, layoutMap, removeTarget, zoomAt, type EnvDevice, type EnvInput } from "./envmap.ts";

// The rules the phone apps share: web/envmap.cases.json (iOS EnvMapTests, Android EnvMapTest run the same cases;
// scripts/envmap-cases.ts writes it from envmap.ts).
const C = JSON.parse(fs.readFileSync(new URL("./envmap.cases.json", import.meta.url), "utf8"));
type Scenario = { name: string; input: EnvInput; forget: string[]; devices: EnvDevice[]; actions: Record<string, { admin: string[]; member: string[] }>; narrow: unknown; wide: unknown };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);
const round = (o: unknown): unknown => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)));

for (const s of C.scenarios as Scenario[]) {
  test(`devices, actions and the map: ${s.name}`, () => {
    const got = envDevices(s.input);
    assert.deepEqual(got, s.devices);
    const canForget = (id: string) => s.forget.includes(id);
    for (const d of got) {
      assert.deepEqual(actionsFor(d, { admin: true, canForget }), s.actions[d.id].admin, `${d.id} admin`);
      assert.deepEqual(actionsFor(d, { admin: false, canForget }), s.actions[d.id].member, `${d.id} member`);
    }
    assert.deepEqual(round(layoutMap(got, false)), s.narrow);
    assert.deepEqual(round(layoutMap(got, true)), s.wide);
  });
}

const full = () => envDevices((C.scenarios as Scenario[])[0].input);

test("one device is this device; this device is never removed; Auto is no machine", () => {
  for (const s of C.scenarios as Scenario[]) {
    const got = envDevices(s.input);
    assert.equal(got.filter((d) => d.me).length, 1, s.name);
    assert.ok(!got.some((d) => d.place === "auto"), s.name);
    for (const d of got.filter((x) => x.me)) assert.ok(!actionsFor(d, { admin: true, canForget: () => true }).includes("remove"));
  }
});

test("groups in order: servers, computers, phones, SSH; this device first in its group", () => {
  const kinds = full().map((d) => d.kind);
  assert.deepEqual(kinds, ["server", "server", "computer", "computer", "phone", "phone", "ssh"]);
  assert.equal(full().find((d) => d.kind === "computer")?.me, true);
});

test("phones get only Remove; an SSH machine with running tasks cannot go; a member picks no default", () => {
  for (const d of full().filter((x) => x.kind === "phone")) assert.deepEqual(actionsFor(d, { admin: true, canForget: () => true }), ["remove"]);
  const busy = { ...full().find((d) => d.kind === "ssh")!, tasks: 2 };
  assert.equal(removeTarget(busy, { admin: true, canForget: () => true }), null);
  assert.ok(!full().some((d) => actionsFor(d, { admin: false, canForget: () => false }).includes("use")));
});

test("map: the network's devices inside the area, SSH outside with a pill, no card overlaps another", () => {
  for (const wide of [false, true]) {
    for (const s of C.scenarios as Scenario[]) {
      const devs = envDevices(s.input);
      const l = layoutMap(devs, wide);
      const pts = Object.entries(l.nodes);
      for (const [id, p] of pts) {
        const d = devs.find((x) => x.id === id)!;
        const inside = p.x - l.cardW / 2 >= l.area.x && p.x + l.cardW / 2 <= l.area.x + l.area.w && p.y - l.cardH / 2 >= l.area.y && p.y + l.cardH / 2 <= l.area.y + l.area.h;
        assert.equal(inside, d.where === "net", `${s.name} ${wide} ${id}`);
      }
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length; j++) {
          const [a, b] = [pts[i][1], pts[j][1]];
          assert.ok(Math.abs(a.x - b.x) >= l.cardW + 8 || Math.abs(a.y - b.y) >= l.cardH + 8, `${s.name} ${wide}: ${pts[i][0]} and ${pts[j][0]} overlap`);
        }
      const sshCount = devs.filter((d) => d.where === "ssh").length;
      assert.equal(l.pills.length, wide ? sshCount : Math.min(1, sshCount), s.name);
      assert.ok(!devs.some((d) => d.where === "list" && l.nodes[d.id]));
    }
  }
});

test("wide map: a shorter column stays centered on either side", () => {
  const devices = full().filter((d) => d.where === "net");
  const me = devices.find((d) => d.me)!;
  const [server, computer, phone, ...rest] = devices.filter((d) => !d.me);

  for (const peers of [[server, computer, phone], [server, computer, phone, ...rest, { ...phone, id: "another-phone" }]]) {
    const { nodes } = layoutMap([me, ...peers], true);
    const center = nodes[me.id];
    const otherCards = peers.map((d) => nodes[d.id]);
    for (const column of [otherCards.filter((p) => p.x < center.x), otherCards.filter((p) => p.x > center.x)]) {
      assert.equal((column[0].y + column.at(-1)!.y) / 2, center.y);
    }
  }
});

test("fit: never above 1:1 in the page, the whole map full size, centred", () => {
  for (const f of C.fit) {
    const got = fitView(f.view, f.world, f.full);
    for (const k of ["s", "x", "y", "h"] as const) near(got[k], f.want[k]);
  }
});

test("zoom keeps the point under the pointer in place, between 0.35 and 3", () => {
  for (const z of C.zoom) {
    const got = zoomAt(z.v, z.factor, z.at);
    for (const k of ["s", "x", "y"] as const) near(got[k], z.want[k]);
  }
});
