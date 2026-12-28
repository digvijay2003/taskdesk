// Settings › Voice › Microphone: your microphones in your order; voice input uses the first one that
// is connected. Kept per device (this browser's local storage; the desktop app also keeps it for its dictation,
// electron/micpick.cjs `firstMic`, the same rule: both run web/mics.cases.json). Microphones are named by their label:
// device ids differ between the page and the desktop app's own recorder.
export const DEFAULT_MIC = "default";
const KEY = "micOrder";

export type Mic = { deviceId: string; label: string; kind: string };

/** The saved order: "default" (the system's) and microphone labels. */
export function loadOrder(storage: Pick<Storage, "getItem"> = localStorage): string[] {
  try {
    const v = JSON.parse(storage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function saveOrder(order: string[], storage: Pick<Storage, "setItem"> = localStorage) {
  storage.setItem(KEY, JSON.stringify(order));
}

/** The named inputs with usable device IDs, excluding system aliases. */
export function realInputs(devices: readonly Mic[]): Mic[] {
  return devices.filter((d) => d.kind === "audioinput" && d.label && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications");
}

/** The list to show: the saved order (the system default always in it), then microphones seen for the first time. */
export function mergeOrder(order: readonly string[], devices: readonly Mic[]): string[] {
  const out = order.includes(DEFAULT_MIC) ? [...order] : [DEFAULT_MIC, ...order];
  for (const d of realInputs(devices)) if (!out.includes(d.label)) out.push(d.label);
  return [...new Set(out)];
}

/** The first entry of `order` that is connected: its device id, or null for the system default. */
export function firstMic(order: readonly string[], devices: readonly Mic[]): { entry: string; deviceId: string | null } {
  const real = realInputs(devices);
  for (const entry of order) {
    if (entry === DEFAULT_MIC) return { entry, deviceId: null };
    const d = real.find((x) => x.label === entry);
    if (d) return { entry, deviceId: d.deviceId };
  }
  return { entry: DEFAULT_MIC, deviceId: null };
}

/** `order` with entry `i` moved by `by` (-1 up, 1 down). */
export function moveEntry(order: readonly string[], i: number, by: number): string[] {
  const j = i + by;
  if (j < 0 || j >= order.length) return [...order];
  const out = [...order];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** `order` with entry `from` dropped at the gap before entry `to` (to = order.length: the end). Drag and drop. */
export function dropEntry(order: readonly string[], from: number, to: number): string[] {
  if (from < 0 || from >= order.length || to < 0 || to > order.length) return [...order];
  const out = [...order];
  const [m] = out.splice(from, 1);
  out.splice(to > from ? to - 1 : to, 0, m);
  return out;
}
