import type { OS } from '../p2p/types';
import { downloadBlobAnchor } from './util';

export const isTauri: boolean =
  typeof window !== 'undefined' && !!(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

export function detectOS(): OS {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macos';
  if (/Linux|X11|CrOS/i.test(ua)) return 'linux';
  return 'web';
}

export const isMobileOS = (os: OS) => os === 'android' || os === 'ios';

export const OS_LABEL: Record<OS, string> = {
  windows: 'ویندوز',
  macos: 'مک',
  linux: 'لینوکس',
  android: 'اندروید',
  ios: 'آی‌او‌اس',
  web: 'مرورگر',
};

export interface Hardware {
  cpu: number;
  cores: number;
  memFreeMb: number;
  memTotalMb: number;
  onAc: boolean | null;
  battery: number | null;
  source: 'tauri' | 'web';
}

// ---- event-loop lag sampler: crude CPU load estimate for plain browsers ----
let lagLoad = 10;
let lagStarted = false;
function startLagSampler() {
  if (lagStarted) return;
  lagStarted = true;
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const lag = Math.max(0, now - last - 500);
    last = now;
    lagLoad = lagLoad * 0.7 + Math.min(100, lag / 3) * 0.3;
  }, 500);
}

interface BatteryManagerLike {
  charging: boolean;
  level: number;
}
async function webBattery(): Promise<{ onAc: boolean | null; battery: number | null }> {
  try {
    const nav = navigator as unknown as { getBattery?: () => Promise<BatteryManagerLike> };
    if (nav.getBattery) {
      const b = await nav.getBattery();
      return { onAc: b.charging, battery: Math.round(b.level * 100) };
    }
  } catch {
    /* ignore */
  }
  return { onAc: null, battery: null };
}

interface NativeStats {
  cpuUsage: number;
  cpuCores: number;
  memTotalMb: number;
  memFreeMb: number;
  onAc: boolean | null;
  batteryPercent: number | null;
  os: string;
}

export async function readHardware(): Promise<Hardware> {
  startLagSampler();
  if (isTauri) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const s = await invoke<NativeStats>('get_system_stats');
      let onAc = s.onAc;
      let battery = s.batteryPercent;
      if (onAc === null && battery === null) {
        const wb = await webBattery();
        onAc = wb.onAc;
        battery = wb.battery;
      }
      return {
        cpu: s.cpuUsage,
        cores: s.cpuCores,
        memFreeMb: s.memFreeMb,
        memTotalMb: s.memTotalMb,
        onAc,
        battery,
        source: 'tauri',
      };
    } catch {
      /* fall through to web */
    }
  }
  const nav = navigator as unknown as { deviceMemory?: number; hardwareConcurrency?: number };
  const totalGb = nav.deviceMemory ?? 4;
  const perf = performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } };
  const heapRatio = perf.memory ? perf.memory.usedJSHeapSize / perf.memory.jsHeapSizeLimit : 0.4;
  const wb = await webBattery();
  return {
    cpu: lagLoad,
    cores: nav.hardwareConcurrency ?? 4,
    memTotalMb: totalGb * 1024,
    memFreeMb: Math.round(totalGb * 1024 * (1 - Math.min(0.9, heapRatio + 0.3))),
    onAc: wb.onAc,
    battery: wb.battery,
    source: 'web',
  };
}

export function connectionDownlinkMbps(): number {
  const c = (navigator as unknown as { connection?: { downlink?: number } }).connection;
  return c?.downlink ?? 10;
}

/** Saves a blob. In Tauri it goes to the Downloads folder through the Rust side. */
export async function saveFile(name: string, blob: Blob): Promise<string | null> {
  if (isTauri) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const buf = new Uint8Array(await blob.arrayBuffer());
      const path = await invoke<string>('save_bytes', buf, { headers: { 'x-name': encodeURIComponent(name) } });
      return path;
    } catch {
      /* fall back to anchor */
    }
  }
  downloadBlobAnchor(name, blob);
  return null;
}

// ---- Wake lock (screen stays on during class; important on Android) ----
let wakeSentinel: { release: () => Promise<void> } | null = null;
let wakeWanted = false;
async function acquireWake() {
  try {
    const nav = navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } };
    if (nav.wakeLock && document.visibilityState === 'visible') wakeSentinel = await nav.wakeLock.request('screen');
  } catch {
    /* unsupported */
  }
}
export function keepAwake(on: boolean) {
  wakeWanted = on;
  if (on) acquireWake();
  else {
    wakeSentinel?.release().catch(() => undefined);
    wakeSentinel = null;
  }
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (wakeWanted && document.visibilityState === 'visible') acquireWake();
  });
}

/** True when the embedded web engine exposes WebRTC (false on WebKitGTK builds without WebRTC). */
export function hasWebRTC(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}
