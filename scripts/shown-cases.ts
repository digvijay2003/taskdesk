// Writes server/shown.cases.json: signed change texts with the lines they show, and vault slugs. The iPhone's tests
// (ios/DreamshiftTests/ShownTests.swift) draw the same lines and slugs in Swift; server/itemlogins.test.ts checks the
// file is current. Run: node scripts/shown-cases.ts server/shown.cases.json
import fs from 'node:fs';
import * as il from '../server/itemlogins.ts';
import { slugOf } from '../server/onepass.ts';
const vaults = { privat: { name: 'Privat', account: 'my.1password.eu' }, server: { name: 'Server', account: 'company.1password.eu' }, 'server-items': { name: 'Server Items', account: 'company.1password.eu' } };
const mk = (raw: unknown, before: il.Before | null) => {
  const change = il.changeJson(il.signedChangeOf(il.cleanChange(raw)));
  const text = il.changeText({ id: 'login_0123456789ab', rev: 1, person: 'p', task: 'Task', reason: 'Why', change, before, vaults, notAfter: 1 });
  return { text, lines: il.changeLinesOf(JSON.parse(text)) };
};
const changes = [
  mk({ op: 'create', vault: 'privat', fields: { title: 'Canva', url: 'https://canva.com', username: 'a@b.c', password: 'secret-1', otp: 'JBSWY3DPEHPK3PXPJBSWY3DP', notes: 'n' } }, null),
  mk({ op: 'create', vault: 'server', fields: { title: 'Neu', generate: true } }, null),
  mk({ op: 'edit', vault: 'privat', item: 'aaaaaaaaaatkkasse1', fields: { username: 'neu@example.com', title: 'TK', url: 'https://tk.de/x', password: 'secret-2' } }, { title: 'TK', url: 'tk.de', username: 'old@example.com' }),
  mk({ op: 'edit', vault: 'privat', item: 'aaaaaaaaaatkkasse1', fields: { username: '' } }, { title: 'TK' }),
  mk({ op: 'delete', vault: 'privat', item: 'aaaaaaaaaatkkasse1' }, { title: 'TK' }),
  mk({ op: 'delete', vault: 'privat', item: 'aaaaaaaaaatkkasse1', archive: false }, { title: 'TK' }),
  mk({ op: 'move', vault: 'server', item: 'aaaaaaaaaatkkasse1', to: 'server-items' }, { title: 'Canva' }),
];
const slugs = ['Privat (auf Anfrage)', 'Privat · geschützt', 'Server Prod (Freigabe)', 'Müller & Söhne', '  --Ärger--  ', '日本', 'A'.repeat(50)].map((name) => ({ name, slug: slugOf(name) }));
fs.writeFileSync(process.argv[2], JSON.stringify({ changes, slugs }, null, 1) + '\n');
