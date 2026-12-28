// Health of this Mac: CPU, memory and free disk space. A full disk breaks the agents (Claude Code cannot save
// its transcript) and Dreamshift's own saving; a full memory or a CPU that is busy for minutes makes every agent
// slow. The app shows a small line with all three and warns when one is near its limit.
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { broadcast, writeProblem } from './store.ts';

const run = promisify(execFile);

export type SystemStatus = {
  /** Disk: free and total bytes of the home volume; low = below 5% or 20 GB; saveError = Dreamshift cannot save. */
  free: number;
  total: number;
  low: boolean;
  saveError: string | null;
  /** CPU: busy percent of all cores now and on average over the last minute; high = 90% or more for a minute. */
  cpu: number;
  cpuAvg: number;
  cpuHigh: boolean;
  /** Memory: used and total bytes; memLow = 80% or more is used (TASKDESK_MEM_WARN overrides). */
  memUsed: number;
  memTotal: number;
  memLow: boolean;
};

const GB = 1024 ** 3;
// TASKDESK_DISK_WARN_GB, TASKDESK_CPU_WARN, TASKDESK_MEM_WARN (percent used): other thresholds, for a test instance.
const warnAt = (total: number) => (process.env.TASKDESK_DISK_WARN_GB ? Number(process.env.TASKDESK_DISK_WARN_GB) * GB : Math.min(20 * GB, total * 0.05));
const CPU_WARN = Number(process.env.TASKDESK_CPU_WARN || 90);
const MEM_WARN = process.env.TASKDESK_MEM_WARN ? Number(process.env.TASKDESK_MEM_WARN) : null;
const SAMPLE_MS = 5_000;
const WINDOW = 12; // samples: one minute

function disk() {
  try {
    const s = fs.statfsSync(os.homedir());
    const free = s.bavail * s.bsize;
    const total = s.blocks * s.bsize;
    return { free, total, low: free < warnAt(total) };
  } catch {
    return { free: 0, total: 0, low: false };
  }
}

// CPU: the busy share of all cores between two samples.
let prev = cpuTimes();
const samples: number[] = [];
function cpuTimes() {
  let idle = 0;
  let all = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    all += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, all };
}
function sampleCpu() {
  const now = cpuTimes();
  const all = now.all - prev.all;
  const busy = all > 0 ? Math.round(100 * (1 - (now.idle - prev.idle) / all)) : 0;
  prev = now;
  samples.push(Math.max(0, Math.min(100, busy)));
  if (samples.length > WINDOW) samples.shift();
}

// Memory. On macOS free RAM is always near zero (the file cache fills it), so "used" comes from the kernel's
// free level (what Activity Monitor's memory pressure shows). The warning starts at 80% used (TASKDESK_MEM_WARN).
async function memory(): Promise<{ memUsed: number; memTotal: number; memLow: boolean }> {
  const memTotal = os.totalmem();
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await run('sysctl', ['-n', 'kern.memorystatus_level', 'kern.memorystatus_vm_pressure_level'], { timeout: 3_000 });
      const [level] = stdout.trim().split(/\s+/).map(Number);
      const usedPct = 100 - level;
      return { memUsed: Math.round((memTotal * usedPct) / 100), memTotal, memLow: usedPct >= (MEM_WARN ?? 80) };
    }
    if (process.platform === 'linux') {
      const avail = Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))?.[1]) * 1024;
      if (avail) return { memUsed: memTotal - avail, memTotal, memLow: (MEM_WARN ?? 80) <= (100 * (memTotal - avail)) / memTotal };
    }
  } catch {
    /* falls back below */
  }
  const used = memTotal - os.freemem();
  return { memUsed: used, memTotal, memLow: MEM_WARN != null && (100 * used) / memTotal >= MEM_WARN };
}

let current: SystemStatus | null = null;

async function measure(): Promise<SystemStatus> {
  sampleCpu();
  const cpu = samples[samples.length - 1] ?? 0;
  const cpuAvg = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
  return { ...disk(), saveError: writeProblem(), cpu, cpuAvg, cpuHigh: samples.length >= WINDOW && cpuAvg >= CPU_WARN, ...(await memory()) };
}

/** The last sample (every 5 s while startSystem runs), without waiting; null before the first one. */
export const lastSystem = (): SystemStatus | null => current;

export async function systemStatus(): Promise<SystemStatus> {
  return current ?? (current = await measure());
}



let last = '';
/** Samples every 5 s and tells the app when a shown value changes (CPU in 5% steps, memory and disk in tenths of GB). */
export function startSystem() {
  const tick = async () => {
    const s = await measure().catch(() => null);
    if (!s) return;
    current = s;
    const key = [Math.round(s.cpu / 5), s.cpuHigh, Math.round(s.memUsed / GB * 10), s.memLow, Math.round(s.free / GB * 10), s.low, s.saveError].join('|');
    if (key === last) return;
    last = key;
    broadcast({ type: 'system', system: s });
  };
  void tick();
  setInterval(tick, SAMPLE_MS).unref();
}
