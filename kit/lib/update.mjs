// The kit is part of Dreamshift: it updates with Dreamshift (Mac: scripts/update-mac.sh, every 5 minutes; server: every
// deploy copies it to /opt/taskdesk/kit). It never pulls or updates itself. `dreamshift update` and the version
// lines of doctor and status only say so.
import { KIT } from './util.mjs'

export const DREAMSHIFT_UPDATE = 'The kit is part of Dreamshift now: it updates with Dreamshift (Mac: by itself within minutes, now with scripts/update-mac.sh; server: by itself every 5 minutes, or Update now in the app (⇧U); by hand sudo /opt/taskdesk-deploy/scripts/update-server.sh).'

/** `dreamshift update` (and the sync job, quietly): nothing to do here, Dreamshift brings the kit. */
export function update({ background = false } = {}) {
  if (!background) console.log(DREAMSHIFT_UPDATE)
  return { status: 'dreamshift' }
}

/** The version and update lines of doctor and status. */
export function versionLines() {
  return [`part of Dreamshift (${KIT})`, DREAMSHIFT_UPDATE]
}
