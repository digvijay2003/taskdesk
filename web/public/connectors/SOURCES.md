# Connector logos

Brand logos of our setups (`kit/connectors/*.json` `icons`, served from here: `BUILTIN_ICONS` in `kit/lib/manifest.mjs`).
Each logo is the trademark of its owner and is shown only to name that service.

- svgl (MIT, github.com/pheralb/svgl): google, ms365 (Microsoft), slack, notion, atlassian, todoist, canva,
  github, linear, gitlab, sentry, vercel, cloudflare, supabase, posthog, attio, brave, clickup, datadog,
  firecrawl, framer, neon, paypal, postman, prisma, railway, upstash, webflow, zoom.
- Simple Icons 16.39.0 (CC0, simpleicons.org), filled with the brand colour: airtable, hubspot, intercom, asana,
  box, circleci, elevenlabs, mailchimp, make, miro, mixpanel, mongodb, netlify, pagerduty, resend, square, wix;
  calcom (its "Cal" on the black app tile) and stripe (its S on the purple tile).
- context7.png, exa.svg, apify.svg, tavily.svg: the service's own site icon.
- monday.svg, zapier.svg: drawn after the monday.com and Zapier marks.

A new setup's icon: add `<id>.svg` here and point its `icons` at it; `kit/test/manifests.test.mjs` checks that every
setup's icon has its file.
