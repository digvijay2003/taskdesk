---
paths:
  - "web/connectorCatalog.ts"
  - "web/ConnectorCatalog.tsx"
  - "kit/lib/catalog.mjs"
  - "web/public/connectors/**"
  - "web/public/channels/SOURCES.md"
  - "web/public/connectors/SOURCES.md"
---

Connector catalog: `web/connectorCatalog.ts` (the common services, each with how it signs in: browser login, API key or Google/Microsoft account, and the `taskdesk add` id or the vendor's MCP address) and `web/ConnectorCatalog.tsx` (one Connect button each on the Connectors page and on Connectors per folder); `kit/lib/catalog.mjs` is where the kit finds connectors (our tested recipes, Anthropic's connector directory, the official MCP Registry). `taskdesk search` lists a directory or registry entry whose name is taken by a recipe under its registry name; `addConnector` (`kit/lib/connectors.mjs`) then gives it the next free name (`slack-2`) instead of saving it over a connector of another service (same recipe, registry name or address = the same service, replaced as before; `--name` and `--account` as given; `kit/test/connector-catalog-names.test.mjs`). Icons in `web/public/connectors/` (sources in `SOURCES.md`).

A `how: "login"` entry needs a working Connect path for the kit (localhost), desktop (127.0.0.1) and a server with a public name (HTTPS). Vercel, Intercom and Square refuse the public callback. Their agent task offers the kit's localhost sign-in in the server browser.

Run `node --test kit/test/catalog-login.test.mjs` for the offline check. Its fixture in `kit/test/fixtures/catalog-login.json` records the catalog inputs and registration results from [#1321](https://github.com/taskdeskdev/taskdesk/pull/1321) and the [desktop re-test](https://github.com/taskdeskdev/taskdesk/issues/1320#issuecomment-7607359151). The discovery fields are projections of public metadata. An explicit `null` uses a test issuer where a complete pair was unavailable. The kit and desktop registrations succeeded for every entry. The `public` field records success or the provider's refusal reason.

To check a new or changed entry against its provider, set `TASKDESK_TEST_LIVE_CONNECTOR_HOST` to a public Dreamshift hostname you control and run `node --test --test-name-pattern="sign-in: vercel$" kit/test/catalog-login.test.mjs` with the connector's ID. Omitting the name filter checks the whole catalog. This resolves registry names live and can create three real OAuth clients per provider. It stops at the authorization URL, before browser sign-in. Update the fixture with the verified add target, public discovery fields and callback results. Keep issued client IDs and secrets out of fixtures.
