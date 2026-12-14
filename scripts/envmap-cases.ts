// Writes web/envmap.cases.json from web/envmap.ts: the cases the web (envmap.test.ts), the iPhone (EnvMapTests) and
// Android (EnvMapTest) check Settings › Environments against. Run after a rule or a size changes:
//   node scripts/envmap-cases.ts
import fs from "node:fs";
import { envDevices, actionsFor, layoutMap, fitView, zoomAt, type EnvInput } from "../web/envmap.ts";

const ok = { ok: true };
const off = { ok: false, error: "Not reachable" };
const scenarios: { name: string; input: EnvInput; forget: string[] }[] = [
  {
    name: "server with every kind",
    forget: ["atlas", "home"],
    input: {
      hub: "server",
      hubName: "This server",
      client: { kind: "computer", name: "This browser" },
      places: [
        { id: "auto", name: "Auto", default: false, tasks: 0, status: ok },
        { id: "mac", name: "atlas", default: true, tasks: 3, status: ok },
        { id: "gpu", name: "gpu-box", ssh: "user@gpu.example.com", default: false, tasks: 0, status: ok },
      ],
      devices: [
        { id: "2", name: "alex-macbook", ip: "100.64.0.2", online: true, lastSeen: null, kind: "computer", self: true },
        { id: "3", name: "studio-mac", ip: "100.64.0.3", online: false, lastSeen: "2026-12-14T08:00:00.000Z", kind: "computer" },
        { id: "4", name: "Alex's iPhone", ip: "100.64.0.4", online: true, lastSeen: null, kind: "phone" },
        { id: "5", name: "Pixel 8", ip: "100.64.0.5", online: false, lastSeen: "2026-12-13T10:00:00.000Z", kind: "phone" },
      ],
      servers: [
        { id: "atlas", name: "atlas", host: "atlas.example.com", current: true },
        { id: "home", name: "home-server", host: "home.example.com", current: false },
      ],
    },
  },
  {
    name: "this computer runs agents",
    forget: [],
    input: {
      hub: "me",
      hubName: "This computer",
      client: { kind: "computer", name: "This computer" },
      places: [
        { id: "mac", name: "Alex's MacBook", default: false, tasks: 0, status: ok },
        { id: "gpu", name: "gpu-box", ssh: "gpu", default: true, tasks: 2, status: ok },
        { id: "old", name: "old-box", ssh: "user@old.example.com", default: false, tasks: 0, status: off },
      ],
      devices: [],
      servers: [],
    },
  },
  {
    name: "phone paired with a computer",
    forget: [],
    input: {
      hub: "computer",
      hubName: "This computer",
      client: { kind: "phone", name: "This phone" },
      places: [{ id: "mac", name: "studio-mac", default: true, tasks: 0, status: ok }],
      devices: [],
      servers: [],
    },
  },
  {
    name: "browser on a server with many computers",
    forget: ["atlas"],
    input: {
      hub: "server",
      hubName: "This server",
      client: { kind: "computer", name: "This browser" },
      places: [
        { id: "mac", name: "atlas", default: false, tasks: 0, status: ok },
        { id: "my-mac", name: "Alex's MacBook", mac: true, default: false, tasks: 1, status: ok },
        { id: "auto", name: "Auto", default: true, tasks: 0, status: ok },
      ],
      devices: [
        { id: "2", name: "alex-macbook", ip: "100.64.0.2", online: true, lastSeen: null, kind: "computer", place: "my-mac" },
        { id: "3", name: "studio-mac", ip: "100.64.0.3", online: true, lastSeen: null },
        { id: "6", name: "lab-pc", ip: "100.64.0.6", online: false, lastSeen: null, kind: "computer" },
        { id: "7", name: "render-box", ip: "100.64.0.7", online: true, lastSeen: null, kind: "computer" },
        { id: "8", name: "iphone", ip: "100.64.0.8", online: true, lastSeen: null, kind: "phone", self: false },
      ],
      servers: [{ id: "atlas", name: "atlas", host: "atlas", current: true }],
    },
  },
  { name: "nothing yet", forget: [], input: { hub: "server", hubName: "This server", client: { kind: "phone", name: "This phone" }, places: [], devices: [], servers: [] } },
];

const round = (o: unknown): unknown => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)));
const out = {
  note: "Shared by web/envmap.test.ts, the iPhone's EnvMapTests and the Android app's EnvMapTest (Settings › Environments: the devices, their actions, the map's layout, fit and zoom). Written by scripts/envmap-cases.ts from web/envmap.ts. The phones lay out the narrow form only; wide is web-only.",
  scenarios: scenarios.map((s) => {
    const devices = envDevices(s.input);
    const canForget = (id: string) => s.forget.includes(id);
    return {
      name: s.name,
      input: s.input,
      forget: s.forget,
      devices,
      actions: Object.fromEntries(devices.map((d) => [d.id, { admin: actionsFor(d, { admin: true, canForget }), member: actionsFor(d, { admin: false, canForget }) }])),
      narrow: round(layoutMap(devices, false)),
      wide: round(layoutMap(devices, true)),
    };
  }),
  fit: [
    { view: { w: 880, h: 0 }, world: { w: 880, h: 380 }, full: false },
    { view: { w: 1100, h: 0 }, world: { w: 880, h: 380 }, full: false },
    { view: { w: 388, h: 0 }, world: { w: 380, h: 600 }, full: false },
    { view: { w: 340, h: 0 }, world: { w: 380, h: 600 }, full: false },
    { view: { w: 1200, h: 700 }, world: { w: 880, h: 380 }, full: true },
    { view: { w: 390, h: 760 }, world: { w: 380, h: 600 }, full: true },
  ].map((f) => ({ ...f, want: round(fitView(f.view, f.world, f.full)) })),
  zoom: [
    { v: { s: 1, x: 0, y: 0 }, factor: 1.2, at: { x: 440, y: 190 } },
    { v: { s: 1, x: 10, y: 20 }, factor: 1 / 1.2, at: { x: 100, y: 100 } },
    { v: { s: 2.8, x: 0, y: 0 }, factor: 1.2, at: { x: 0, y: 0 } },
    { v: { s: 0.4, x: 5, y: 5 }, factor: 0.5, at: { x: 50, y: 50 } },
  ].map((z) => ({ ...z, want: round(zoomAt(z.v, z.factor, z.at)) })),
};
fs.writeFileSync(new URL("../web/envmap.cases.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
