import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { removeServer, serverKey, serverLabels, upsertServer } from "./servers.ts";

const cases = JSON.parse(fs.readFileSync(new URL("./servers.cases.json", import.meta.url), "utf8"));

for (const c of cases.key) test(`serverKey: ${c.name}`, () => assert.equal(serverKey(c.in), c.out));
for (const c of cases.upsert) test(`upsertServer: ${c.name}`, () => assert.deepEqual(upsertServer(c.list, c.add), c.out));
for (const c of cases.remove) test(`removeServer: ${c.name}`, () => assert.deepEqual(removeServer(c.list, c.current, c.remove), c.out));
for (const c of cases.labels) test(`serverLabels: ${c.name}`, () => assert.deepEqual(serverLabels(c.list), c.out));
