// The macOS permissions Taskdesk.app itself uses, for the first-start screen "Allow Dreamshift on this Mac".
//   Accessibility     paste dictated text into other apps
//   Input Monitoring  see the fn key (dictation)
//   Microphone        dictation
// (Notifications are the page's own: Notification.permission. Cua Driver's two permissions belong to CuaDriver.app;
// the server reports them: server/macperms.ts.) Pure parts here, so a test can run them without Electron.
const PANES = {
  accessibility: 'Privacy_Accessibility',
  inputMonitoring: 'Privacy_ListenEvent',
  microphone: 'Privacy_Microphone',
  screenRecording: 'Privacy_ScreenCapture',
};
const KINDS = Object.keys(PANES);

/** The System Settings address of a permission's pane, or null for an unknown kind. */
const paneUrl = (kind) => (PANES[kind] ? `x-apple.systempreferences:com.apple.preference.security?${PANES[kind]}` : null);

/**
 * The state of each permission as the page shows it.
 * @param {{ accessibility: boolean, microphone: string, helper: string }} raw
 *   microphone: Electron's media access status; helper: the fn helper's state (starting | ready | noperm | missing).
 */
function describe(raw) {
  return {
    accessibility: !!raw.accessibility,
    microphone: raw.microphone === 'granted',
    // The fn helper checks Input Monitoring itself and says so; before it answers (or without Xcode tools) it is unknown.
    inputMonitoring: raw.helper === 'ready' ? true : raw.helper === 'noperm' ? false : null,
  };
}

/**
 * Whether the Mac's fn helper (native/fnkey.swift) runs: only on a Mac while the person's voice input is on (Settings ›
 * Behavior). It never asks macOS for a permission by itself, and its start checks only Input Monitoring, never
 * Accessibility: AXIsProcessTrusted() alone puts Dreamshift into the Accessibility list (#1426).
 */
const wantsFnHelper = ({ platform, voiceOff = false, quitting = false }) => platform === 'darwin' && !voiceOff && !quitting;

module.exports = { PANES, KINDS, paneUrl, describe, wantsFnHelper };
