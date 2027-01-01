// What counts as a mail address (kit/lib/mailaddr.mjs): the same cases the iPhone's MailAddressTests and Android's
// MailAddressTest run.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isEmail } from "../kit/lib/mailaddr.mjs";

const cases = JSON.parse(fs.readFileSync(new URL("./mailaddr.cases.json", import.meta.url), "utf8")) as { email: { name: string; text: string; ok: boolean }[] };

test("isEmail: every case of mailaddr.cases.json", () => {
  for (const c of cases.email) assert.equal(isEmail(c.text), c.ok, c.name);
});
