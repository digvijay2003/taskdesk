# Chrome Web Store material

- `description.md`: listing text (name, short and long description, category, links, screenshot list).
- `privacy-practices.md`: single purpose, permission justifications and data-usage answers for the dashboard's Privacy practices tab.
- `screenshots/`: 1280x800 store screenshots with demo data (`td.example.com`).
- The icon (128x128) is `../extension/icons/icon128.png`.

Build the upload: `pnpm chrome-extension:build` writes `dist/chrome-extension-<taskdesk version>.zip` (`--channel beta`:
the Dreamshift Beta item's package, `chrome-extension-beta-<version>.zip`). The release train uploads and submits it
(`.github/workflows/chrome-store.yml`, docs/RELEASING.md "The Chrome extension"); the listing text, screenshots and
privacy answers are still edited in the developer dashboard.

The items: `CHROME_STORE_ID` ("Dreamshift", public) and `CHROME_BETA_ID` ("Dreamshift Beta", unlisted; its listing is the
same text with "Beta" in the name) in `server/chromestore.ts`.
