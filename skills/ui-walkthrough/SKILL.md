---
name: ui-walkthrough
description: Record a short guide video (MP4) of a UI change with captions, red highlight rings, a cursor and key hints, plus screenshots, so the person can review UI work fast. Use after every UI change you built or fixed (any repo), before you report it done or ask for approval; also when someone asks for a video, walkthrough, demo or screenshots of a UI.
---

# UI walkthrough video

The person reviews UI work from a video. After every UI change: record a walkthrough, watch it yourself (sample frames), then put the path in your final report. Screenshots only when a video is not possible (then say why).

## 1. Write a step file

JSON, anywhere outside the repo (for example `/tmp/<slug>-steps.json`):

```json
{
  "title": "Inbox: test calls read \"Test call from the app\"",
  "baseUrl": "http://localhost:5173",
  "viewport": { "width": 1440, "height": 900 },
  "setup": [
    { "goto": "/login" },
    { "fill": { "selector": "input[type=email]", "text": "mike@brightwater.example" } },
    { "fill": { "selector": "input[type=password]", "text": "${DEMO_PASSWORD}" } },
    { "click": "button[type=submit]", "waitForAfter": "text=Inbox" }
  ],
  "steps": [
    { "goto": "/inbox", "caption": "The inbox after a test call" },
    { "highlight": "text=Test call from the app", "label": "New label", "caption": "Test calls now read like this", "screenshot": "label" },
    { "click": "text=Test call from the app", "caption": "Open it" },
    { "highlight": ["[data-testid=summary]", "text=Transcript"], "caption": "Summary and transcript as before", "note": "Check: no caller number shown for test calls." },
    { "press": "e", "caption": "E marks it done" }
  ]
}
```

- `setup` runs first and is **not** recorded (sign-in). The session carries over into the recording.
- `steps` are recorded. Each step can combine: `goto` (path or URL), `waitFor`, `caption` (bottom bar, numbered), `highlight` (selector or list; red ring, rest dimmed; `label` = red tag), `note` (yellow reviewer box, top right), `click` (cursor glides there, click ripple), `hover`, `fill` `{selector, text}` (typed visibly), `press` (key shown big on screen), `scroll` (selector or pixels), `eval` (JS), `waitForAfter`, `wait` (ms to hold, default `pace` = 1800), `screenshot` (name; PNG saved next to the video), `keepHighlight` / `keepNote`.
- Selectors are Playwright selectors: `text=…`, `button:has-text('Save')`, `role=button[name="Save"]`, CSS.
- `${NAME}` in `fill.text` reads an environment variable. Never write a password in the step file.
- Other keys: `title`, `subtitle`, `pace`, `titleMs`, `endCard: false`, `colorScheme`, `outDir`, `storageState` (path to a saved Playwright session instead of `setup`).

Good walkthroughs: 4–10 steps, 20–60 s. One caption per step, plain words, says what the change is. Highlight exactly what changed. Use demo data only (Brightwater, test accounts), never real customer data.

## 2. Record

```bash
node ~/.claude/skills/ui-walkthrough/walkthrough.mjs /tmp/<slug>-steps.json
```

Output (JSON on stdout): `video`, `screenshots`, `outDir`, `failed`. Default folder: `~/ui-walkthroughs/<repo>/<date>-<time>-<title>/` with `walkthrough.mp4`, the PNGs and a copy of `steps.json`.
Exit code 2 = a step failed: the video stops there and `failed-step-N.png` shows the page. Fix the selector and run again.
Options: `--base-url URL` (same steps against another server), `--label TEXT` (badge bottom left, file name suffix), `--out DIR`, `--headed true` (watch it run).

### Before / after

Run the same step file against the old build and the new build, then stack them:

```bash
node walkthrough.mjs steps.json --base-url http://localhost:5174 --label Before --out ~/ui-walkthroughs/<repo>/<slug>
node walkthrough.mjs steps.json --base-url http://localhost:5173 --label After  --out ~/ui-walkthroughs/<repo>/<slug>
node walkthrough.mjs stack <dir>/walkthrough-before.mp4 <dir>/walkthrough-after.mp4 <dir>/before-after.mp4
```

Use it when the change alters something that existed (layout, copy, behaviour). For a new screen, the "after" video alone is enough.

## 3. Check it yourself

Do not hand over a video you did not look at. Sample frames and read them:

```bash
ffmpeg -loglevel error -i <video> -vf fps=1/3,scale=960:-1 /tmp/uiw-frames/f%02d.png
```

Check: captions match what is on screen, the ring is on the right element, nothing private is visible, no error toasts.

## 4. Hand it over

In Dreamshift: pass the video path in `media` of `report_done` / `ask_user` (absolute path under `~/ui-walkthroughs`); it plays inline in the chat card. Add one line on what it shows. Outside Dreamshift: the path as a `file://` link (Dreamshift also plays `file://` links to `.mp4`/`.png` inline). Also mention it in the PR description ("Walkthrough video: local, ask the author"); do not commit videos to the repo.

Cleanup: the tool closes its browser itself. Old folders in `~/ui-walkthroughs` can be deleted after the PR is merged.

Setup on a new machine: Dreamshift's `scripts/install.sh` links this skill to `~/.claude/skills/ui-walkthrough` and installs it (by hand: `npm install && npx playwright install chromium` in this folder; needs `ffmpeg`).
