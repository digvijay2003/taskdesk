# Dreamshift setups

The catalog's main list is GitHub's MCP Registry, with the official MCP Registry behind it
([docs/connectors-catalog.md](../../docs/connectors-catalog.md)). A file here is a **setup of our own**: a plain MCP
`server.json` (named `dev.dreamshift/<id>`, file `<id>.json`) for a service where the registries fall short. It is never
ranked up for being ours: it takes the popularity of its server and service like every other entry.

What the standard cannot say goes under `_meta["dev.dreamshift/connector"]`: `category`, `auth` (`oauth-app` with step
`help` and `url`, or `account` with its `provider`), `keys` (label, key page `url`, `shared`), `accounts`,
`thisMachine`, `platforms` (the computers a `thisMachine` setup runs on: `darwin`, `linux`, `win32`), `requires`, `note`,
`serviceDomain`, and why the setup exists.

## Checklist for adding or keeping a setup

1. **Why it exists**: `_meta.why` is one of these, with a one-line `_meta.reason`:
   - `account`: a sign-in Dreamshift does itself (Google, Microsoft, the GitHub App), several accounts.
   - `key-guide`: a key the person makes by hand, with the steps and the key page (Slack's app manifest, HubSpot's scopes).
   - `oauth-app`: the service does not let apps register themselves; the setup shows the steps for an OAuth app.
   - `this-computer`: drives this computer itself (its Chrome, its apps) and never moves to a gateway.
   - `more-power`: clearly more than the registry entry for the same service (all write tools, several accounts, the
     vendor's own server where the registry only has a relay). Name the entry it beats in `_meta.beats` (its registry
     name), or `null` when the registries have none. Say in `reason` what it adds.
2. **Exact versions**: every package runs a pinned version (`kit/test/pinned.test.mjs`), out for at least 3 days.
3. **Key names stay**: an `{UPPER_SNAKE}` variable is the key's name in the vault as it is. Never rename one people
   already stored.
4. **Valid**: `node --test kit/test/manifests.test.mjs` checks the file against the official schema
   (`kit/test/fixtures/server.schema.json`) and the rules above.
5. **Tried by hand**: `taskdesk add <id>`, then one real tool call in a session (`claude mcp list`, then ask for
   something the server does).

## When to delete one

- A registry gets an equal entry: the same remote address or the vendor's own package, signing in the same way.
- Its upstream package has had no release for 6 months.
- The reason it was kept is gone (the service now registers apps itself, the relay was replaced by the vendor).

Deleting is safe for people who connected it: their connector keeps its `recipe` and goes on working
(`kit/test/dropped-setups.test.mjs`).

`node kit/scripts/setups-drift.mjs` (needs the network) checks both registries for each setup and prints
`keep`, `review` or `drop candidate`.
