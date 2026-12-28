# Chrome Web Store material

- `description.md`: listing text (name, short and long description, category, links, screenshot list).
- `privacy-practices.md`: single purpose, permission justifications and data-usage answers for the dashboard's Privacy practices tab.
- `screenshots/`: 1280x800 store screenshots with demo data (`td.example.com`).
- `promo/`: the small promo tile (440x280) and the marquee tile (1400x560), Dreamshift brand (Obsidian Corona icon,
  Source Serif 4 wordmark).
- The icon (128x128, 112x112 artwork with 8 px clear margin) is `../extension/icons/icon128.png`; all four sizes come
  from `web/public/brand/dreamshift-icon.svg` (`rsvg-convert`).

Build the upload: `pnpm chrome-extension:build` writes `dist/chrome-extension-<taskdesk version>.zip` (`--channel beta`:
the Dreamshift Beta item's package, `chrome-extension-beta-<version>.zip`). The release train uploads and submits it
(`.github/workflows/chrome-store.yml`, docs/RELEASING.md "The Chrome extension"); the listing text, screenshots and
privacy answers are still edited in the developer dashboard.

The items: `CHROME_STORE_ID` ("Dreamshift", public) and `CHROME_BETA_ID` ("Dreamshift Beta", unlisted; its listing is the
same text with "Beta" in the name) in `server/chromestore.ts`.
