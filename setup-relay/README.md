# Dreamshift setup relay

A Cloudflare Worker run by the Dreamshift team at `https://setup-relay.taskdesk.dev/api/taskdesk-setup/v1` (a Workers custom
domain; the old address `https://linedesk.ai/api/taskdesk-setup/v1` reaches the same Worker and its data until
2026-12-10, for servers and apps from before the move). A new Dreamshift server
set up without SSH (docs/deploy.md, "Without SSH") reports its install's progress here and, at the end, an invite link
for its first person. The person's desktop app or the website's `/setup/` page reads it and shows it. The relay cannot
read any of it.

The website's privacy policy says what it keeps (`privacy.html#setup-relay` in the repository dreamshiftdev/website,
https://dreamshift.dev/privacy.html#setup-relay). Change both together.

## End to end encrypted

1. The person's device makes a claim token `tdc1_<id>_<key>` (`electron/setupclaim.cjs` `makeToken`, used by the
   desktop app and the website): key = 32 random bytes, id = the first 16 bytes of SHA-256 of the write secret (below),
   both base64url (43 and 22 characters). It goes into the server's user data as `TASKDESK_CLAIM`; the server keeps it
   root-only in `/etc/taskdesk/claim`.
2. From the key both sides derive, with HKDF-SHA256 (salt `taskdesk-setup/v1`):
   - info `seal`: the AES-256-GCM key;
   - info `write`: 32 bytes, base64url, the bearer secret for PUT and DELETE. Since the id is derived from it, the
     relay checks every PUT and DELETE, the first one too (`idOf`): nobody can take an id before its server reports.
     It also keeps the secret's SHA-256 per id.
3. The server (`scripts/server/setup-report.mjs`) seals its state: base64url of nonce (12) + ciphertext + tag (16),
   AAD `taskdesk-setup/v1`. The JSON names the id again and carries a growing `seq`; the reader checks both.
4. The reader GETs the blob and opens it. Vectors: `electron/setupclaim.cases.json` (sealed by the reporter, opened by
   `setupclaim.cjs` in `electron/setupclaim.test.cjs`).

The relay sees the id, the sealed blob and the request's network address (hashed, for the limits). Without the key
nobody, the relay included, can read the steps or the invite link, or put their own report in its place.

A second use with the same API: **a computer joining from the phone** (docs/mesh.md, "A computer from the phone").
The desktop app makes a token and an X25519 key pair and shows the token and the public key as a QR code; the
person's existing server (asked by their phone app) puts one report `{v: 1, kind: "pair", id, seq, join: {code,
until}, server: {control}}` under the token's id, sealed to that public key rather than with the token's key
(`server/phonejoin.ts` `sealTo`: an ephemeral X25519 key ‖ nonce ‖ AES-256-GCM, base64url), since the token is visible
in the QR code; the desktop reads it with its private key and DELETEs it. Same limits, same 48 hours.

## API (base `/api/taskdesk-setup/v1`)

| Method and path | Body / header | Answer |
| --- | --- | --- |
| `PUT /s/<id>` | `{seq, sealed}`, `Authorization: Bearer <write>`, JSON, at most 16 KB | `{ok}`; 409 `{seq}` when `seq` does not grow, 403 a write secret that does not belong to the id, 410 the setup ended (deleted or 48 hours over), 413 too large |
| `GET /s/<id>` | | `{sealed, at}`; 404 nothing (yet, or any more) |
| `DELETE /s/<id>` | `Authorization: Bearer <write>` | `{ok}` |
| `GET` (the base) | | `{service, paused}` |

Only the newest report of an id is kept. CORS: `GET` only, for the pages in `ORIGINS` (the website,
`https://dreamshift.dev` and its old address `https://taskdesk.dev`, each with `www.`); no page ever writes or deletes.
The desktop app reads without CORS.

## Limits and what it keeps

- Per id: the hash of the write secret, the newest sealed report, its `seq`, when it was made and last written.
  Deleted 48 hours after the first report (hourly cron, and on read), or at once by DELETE (the server deletes it once
  the first device joined). Then only the id stays, as ended, for 30 days (table `gone`, migration 0002): a later PUT
  under it gets 410, so a page that saw the end never sees a new report under that token.
- Limits: 20 new setups per network address and hour, 300 writes per address and hour, 120 writes per setup and hour
  (D1 counters keyed by an HMAC of the address with the Worker secret `IP_SALT`, deleted within two hours); 120 reads
  per address and minute (Cloudflare's rate limiting binding `READ_LIMIT`, no database write per read; the pages poll
  every 3 s; without the binding the same limit through D1 counters).
- No request logs, observability off, the code logs no payloads. `PAUSED = "1"` in `wrangler.toml` stops it (503).

## Deploy

Live since 2026-12-08. The database exists and has both migrations. How it was made, for a new account:

```bash
cd setup-relay
npx wrangler d1 create taskdesk-setup-relay        # its id goes into wrangler.toml
npx wrangler d1 migrations apply taskdesk-setup-relay --remote   # 0001, and 0002 (the tombstones)
openssl rand -base64 32 | npx wrangler secret put IP_SALT          # the HMAC key of the limits' address keys
npx wrangler deploy
```

An update of the code: `npx wrangler deploy` in `setup-relay/`.

A server uses another relay with `TASKDESK_SETUP_RELAY=https://…` (or `off`); the desktop app reads the same variable
(https only; plain http only on 127.0.0.1 or localhost). The website's page takes `?relay=` only for a relay on the
person's own computer (tests).

Tests: `node --test setup-relay/relay.test.mjs` (the Worker against an in-memory D1, with the server's reporter writing
and the desktop app's module reading), `scripts/setup-report.test.mjs`, `electron/setupclaim.test.cjs`,
`electron/setupwatch.test.cjs`.
