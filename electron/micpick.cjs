// Which microphone dictation records from. Pure; the overlay page loads it as a plain script and
// electron/micpick.test.cjs runs the same file.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.micpick = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /** The next real audio input that was not tried yet; the system aliases 'default' and 'communications' repeat another one. */
  function nextDevice(devices, tried) {
    const seen = new Set(tried);
    return (
      devices.find((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && !seen.has(d.deviceId)) || null
    );
  }

  // Bluetooth headsets record in their low-quality call mode (and play worse while they record): AirPods, earbuds,
  // Windows' "Hands-Free" inputs. A wired or USB headset is not in it: its microphone is fine.
  const WIRELESS = /airpods|bluetooth|hands-?free|buds\b|beats|\bbt\b/i;
  const BUILT_IN = /built-?in|internal|macbook|microphone array|(^|\W)mic(rophone)? array/i;

  /** The input to record from instead of the system's default, or null for the default. Like Wispr Flow: when the
   *  default input is a Bluetooth headset, the computer's own microphone (else any wired one) hears better. Labels
   *  are empty before the microphone permission: then the default. */
  function preferredDevice(devices) {
    const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications');
    const real = inputs.filter((d) => d.deviceId !== 'default');
    const def = inputs.find((d) => d.deviceId === 'default') || real[0];
    if (!def || !WIRELESS.test(def.label || '')) return null;
    const wired = real.filter((d) => d.label && !WIRELESS.test(d.label));
    return wired.find((d) => BUILT_IN.test(d.label)) || wired[0] || null;
  }

  /** Whether an input is a Bluetooth headset (its label). */
  const wireless = (d) => !!d && WIRELESS.test(d.label || '');

  /** The real inputs' names for View › Dictation › Microphone (no system aliases, no empty labels, no repeats). */
  function inputLabels(devices) {
    const out = [];
    for (const d of devices)
      if (d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label && !out.includes(d.label)) out.push(d.label);
    return out;
  }

  /** The input the person picked by name (device ids change between runs and computers, names do not); null when it
   *  is not connected now, then the automatic choice. */
  function chosenDevice(devices, label) {
    if (!label) return null;
    return devices.find((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label === label) || null;
  }


  /** Settings › Voice › Microphone: the device id of the first entry of `order` (microphone labels, "default" for the
   *  system's) that is connected, or null for the system default. The same rule as firstMic in web/mics.ts; both run
   *  web/mics.cases.json. */
  function firstMic(order, devices) {
    const real = devices.filter((d) => d.kind === 'audioinput' && d.label && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    for (const entry of order || []) {
      if (entry === 'default') return null;
      const d = real.find((x) => x.label === entry);
      if (d) return d.deviceId;
    }
    return null;
  }
  /** What went wrong when the microphone did not start, from the browser's error name: 'none' (no microphone),
   *  'blocked' (not allowed), 'busy' (in use or broken) or 'other'. The same sorting as micProblem in web/voice.ts. */
  function micProblem(name) {
    const n = String(name || '');
    if (['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'].includes(n)) return 'none';
    if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(n)) return 'blocked';
    if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(n)) return 'busy';
    return 'other';
  }
  return { nextDevice, preferredDevice, wireless, inputLabels, chosenDevice, firstMic, micProblem };
});
