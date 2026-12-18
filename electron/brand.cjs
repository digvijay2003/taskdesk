// Desktop app v0.6.0 brand state (Mac, Windows, Linux).
// Existing users keep the Taskdesk Dock/window icon and app name until the in-app reveal completes, then switch to
// Dreamshift (persisted in prefs.json as brandRevealed: true). Fresh installs start directly as Dreamshift.
const path = require('node:path');

const BRANDS = new Set(['taskdesk', 'dreamshift']);

function brandOf(v) {
  return BRANDS.has(v) ? v : 'dreamshift';
}

function brandTitle(brand) {
  return brand === 'taskdesk' ? 'Taskdesk' : 'Dreamshift';
}

/**
 * Initial desktop brand at startup before the renderer loads:
 * - `prefs.brandRevealed === true`: already revealed -> dreamshift
 * - `!hasExistingState`: fresh install (no prior prefs/servers/settings) -> dreamshift
 * - existing install without brandRevealed -> taskdesk (switches after the in-app reveal completes)
 */
function initialDesktopBrand({ prefs, hasExistingState }) {
  if (prefs && prefs.brandRevealed === true) return 'dreamshift';
  if (!hasExistingState) return 'dreamshift';
  return 'taskdesk';
}

/** Icon file for the Dock (macOS), window/taskbar (Windows, Linux), and About panel. */
function brandIconPath(root, brand, platform = process.platform) {
  const base = brand === 'taskdesk' ? 'Taskdesk' : 'Dreamshift';
  const ext = platform === 'win32' ? 'ico' : 'png';
  return path.join(root, 'assets', `${base}.${ext}`);
}

module.exports = { brandOf, brandTitle, initialDesktopBrand, brandIconPath };
