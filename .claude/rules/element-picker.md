---
paths:
  - "web/picker.ts"
  - "web/picker.test.ts"
  - "web/picker.cases.json"
  - "web/phone-pick.js"
  - "scripts/phone-pick.mjs"
  - "ios/Dreamshift/BrowserTools.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/BrowserTools.kt"
---

Element picker (like Claude desktop's): the local browser's pick button (P, ⌘K "Pick an element in the local browser"; desktop app) runs `pickInPage` of `web/picker.ts` in the page through the webview's `executeJavaScript` (one self-contained function, its overlay in a closed shadow root, so strict CSP and Trusted Types pages work; open shadow roots and same-site frames too). Click picks, ⇧-click picks more, ↑/↓ parent/child, Enter picks, Esc stops. Each pick: tag, text, selector, box, styles, HTML and the component with its source line (React fibers through the module's source map, Vue, Svelte, Angular; content in a Vue slot names the component that fills the slot, except fully static content before Vue 3.5). Never what a person typed: a field's text is empty, and an input's value attribute and a textarea's text stay out of the HTML (a framework may mirror them there); no component props. `ArtifactPane` crops its screenshot with `capturePage` and sends it to the chat (`PICKED_EVENT`), where it becomes an image tile with `[image #n]`; `pickBlock` writes the "Elements picked in the local browser" block between the text and the file list, `splitPicks` reads it back (along with the older "Elements picked in the preview" wording) for the chat. Tests `web/picker.test.ts`.

The phone apps pick with the same function, never with detection of their own: their preview's pick (a native layer takes the tap) runs `web/phone-pick.js`, which is `pickInPage` in point mode (`at`: the element at the tap, as fractions of the visual viewport, no overlay; `crop`: its box the same way, for the snapshot), written by `node scripts/phone-pick.mjs --write` (`web/picker.test.ts` fails when it is stale; iOS bundles it from `ios/project.yml`, Android copies it into its assets in `build.gradle.kts`). It runs in the page's own world and hands the page no bridge: iOS awaits it with `callAsyncJavaScript`, Android starts it with `evaluateJavascript` and reads its answer from a random, non-enumerable key of the page's window. A server browser pick (`info` of `PICK_JS` in `server/browser.ts`) becomes the same shape through `pagePick`. Web, iPhone and Android write the block with `pickLines` (ports `PickedBlock.lines`, `Picks.lines`), every line one line; the `lines` cases of `web/picker.cases.json` (styles as [name, value] pairs, as the phones get them) run on all three: change them together.
