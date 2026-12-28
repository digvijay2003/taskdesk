---
paths:
  - "shared/i18n/**"
  - "web/i18n.ts"
  - "web/i18n/server.ts"
  - "web/i18n-phone.test.ts"
  - "electron/i18n.cjs"
  - "ios/Dreamshift/I18n.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/I18n.kt"
  - "server/settings.ts"
---

# UI languages: one list, every app reads it

The app's languages are `shared/i18n/languages.json`, in the order the language pickers show them: per language its
`code` (BCP 47, a region only where the language needs one, `zh-CN`), `name` in English (search, and what agents are
told to write in, `languageName`), `native` and `switchTo` in the language itself (the pickers, ⌘K), `locale` for
dates and numbers, `script` (the font family it needs: `latin`, later `cjk` or `arabic`) and `fallback` (the language
a missing text is taken from before English; `null` only for English). No other file lists the languages:

- Web and server: `shared/i18n/languages.ts` reads it (`LANGUAGES`, `languageOf`, `withFallbacks`);
  `web/i18n/server.ts` registers each language's dictionaries (`OWN`: `web/i18n/<lang>.ts` and
  `web/i18n/<lang>/server.ts`), which gives the type `Lang`, `langOf` and `UI_LANGUAGES`; `web/i18n.ts`, the settings
  (`server/settings.ts` `languageOf`/`isLanguage`, the routes' check), Telegram's and Discord's command menus and the
  computer's language for the Touch ID sheet (`server/macprompt.ts`) all take it from there.
- Desktop app: `electron/i18n.cjs` reads the file (the builds copy it next to it: `copyApp` in
  `scripts/build-desktop.mjs`, `APP_FILES` in `scripts/install.sh`; part of the app's fingerprint) and keeps its own
  words per language in `OWN`.
- iPhone: bundled into the app and each extension that compiles `I18n.swift` (`ios/project.yml`); `Lang` is a code
  of the list (`Lang.allCases`, `Lang(rawValue:)` refuses any other), its dictionaries `i18n-<lang>-*.json`.
- Android: copied into the assets (`demoAssets` in `android/app/build.gradle.kts`), a test resource for the unit tests;
  `I18n.languages`, its dictionaries `assets/i18n/<lang>-*.json`.

A dictionary is laid over its fallback's when it loads (every app), so a regional variant only needs what differs.

**Adding a language** is one entry in the list plus its dictionaries: `web/i18n/<lang>.ts` with its areas and
`web/i18n/<lang>/server.ts` (registered in `OWN` of `web/i18n/server.ts`; typecheck then names the per-language
tables that need a row, like `DEVICE_WORDS` and the server's name), the desktop app's words in `electron/i18n.cjs`
(`OWN`), `ios/Dreamshift/i18n/i18n-<lang>-*.json` and a `<lang>.lproj/InfoPlist.strings` for each iOS target with
permission prompts, and `android/app/src/main/assets/i18n/<lang>-*.json`. `web/i18n-phone.test.ts` ("every language
of shared/i18n/languages.json is in every app") fails until every app has every text German has; German is the
reference the others follow.

See also: `phone-plurals`, `search`.
