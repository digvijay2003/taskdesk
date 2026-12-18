// The Needs you sound on macOS (web/sound.ts asks before it plays, #1374). When the default output device is also an
// input (a VM's virtual audio device, some USB interfaces and headsets), any sound Dreamshift or a program it starts plays
// makes macOS ask for the microphone: Web Audio, an <audio> element and afplay alike (tested on a macOS 26 VM). So
// while microphone access is not granted, no sound plays on such a device. Other computers: always allowed.
const { execFile } = require('node:child_process');

/** True when the default output device in `system_profiler SPAudioDataType -json` also has input channels. */
function outputHasInput(json) {
  for (const group of json?.SPAudioDataType ?? []) {
    for (const dev of group?._items ?? []) {
      if (dev?.coreaudio_default_audio_output_device === 'spaudio_yes') return Number(dev.coreaudio_device_input) > 0;
    }
  }
  return false;
}

function readDevices() {
  return new Promise((resolve, reject) => {
    execFile('/usr/sbin/system_profiler', ['SPAudioDataType', '-json'], { timeout: 5000, maxBuffer: 4_000_000 }, (err, out) => {
      if (err) return reject(err);
      try {
        resolve(JSON.parse(out));
      } catch (e) {
        reject(e);
      }
    });
  });
}

// The device check takes about 0.3 s; a plugged-in headset changes it, so it is kept 30 s.
const KEEP_MS = 30_000;
let kept = null;

/** May a sound play now? `micStatus` is systemPreferences.getMediaAccessStatus('microphone'). A failed check allows it. */
async function allowed({ platform = process.platform, micStatus = () => 'granted', devices = readDevices, now = Date.now() } = {}) {
  if (platform !== 'darwin' || micStatus() === 'granted') return true;
  if (!kept || now - kept.at > KEEP_MS) kept = { at: now, duplex: await devices().then(outputHasInput, () => false) };
  return !kept.duplex;
}

module.exports = { allowed, outputHasInput, _reset: () => (kept = null) };
