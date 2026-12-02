import { create } from 'zustand';
import type { AttRec, ChatMsg, ClassState, PeerInfo, Share, TreeMap } from './p2p/types';
import { DEFAULT_BROKERS, DEFAULT_NOSTR_RELAYS, type SignalingKind } from './p2p/signaling';
import { initialWb, type WbState } from './lib/wb';

export interface Session {
  id: string;
  name: string;
  code: string;
  password: string;
  role: 'teacher' | 'student';
  share: Share;
}

export interface Settings {
  k: number;
  signaling: SignalingKind;
  brokers: string;
  nostrRelays: string;
  customWs: string;
  turnUrl: string;
  turnUser: string;
  turnPass: string;
}

export interface Toast {
  id: number;
  text: string;
  type: 'info' | 'ok' | 'err';
}

export type TabKey = 'stage' | 'board' | 'chat' | 'people' | 'network' | 'attendance' | 'settings';

export const defaultCls = (teacherId = '', k = 3): ClassState => ({
  teacherId,
  locked: false,
  chatOpen: true,
  wbMode: 'teacher',
  wbWriters: [],
  speakers: [],
  hands: [],
  layout: 'focus',
  quality: '720',
  camOn: false,
  screenOn: false,
  k,
  banned: [],
  ended: false,
  rev: 0,
});

const SETTINGS_KEY = 'avaclass:settings:v1';
export const defaultSettings: Settings = {
  k: 3,
  signaling: 'mqtt',
  brokers: DEFAULT_BROKERS.join('\n'),
  nostrRelays: DEFAULT_NOSTR_RELAYS.join('\n'),
  customWs: '',
  turnUrl: '',
  turnUser: '',
  turnPass: '',
};

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return defaultSettings;
}

export interface AppState {
  phase: 'login' | 'class';
  session: Session | null;
  theme: 'dark' | 'light';
  settings: Settings;
  conn: { status: 'idle' | 'connecting' | 'online' | 'offline' | 'denied' | 'error'; detail: string; endpoint: string; kind: string };
  transport: 'none' | 'p2p' | 'fallback';
  me: PeerInfo | null;
  peers: Record<string, PeerInfo>;
  map: TreeMap | null;
  cls: ClassState;
  teacherOnline: boolean;
  chat: ChatMsg[];
  pinnedId: string | null;
  wb: WbState;
  attendance: Record<string, AttRec>;
  attPing: { pid: string; deadline: number; answered: boolean } | null;
  pingStat: { pid: string; total: number; ok: number; deadline: number } | null;
  logs: { ts: number; text: string }[];
  toasts: Toast[];
  mediaVersion: number;
  lastHeal: { ms: number; at: number; from: string; to: string } | null;
  tab: TabKey;
  sideTab: 'chat' | 'people';
  recording: 'idle' | 'rec' | 'paused';
  unread: number;
  // actions
  setTheme(t: 'dark' | 'light'): void;
  saveSettings(s: Settings): void;
  toast(text: string, type?: Toast['type']): void;
  log(text: string): void;
  setTab(t: TabKey): void;
}

let toastId = 1;

export const useApp = create<AppState>()((set, get) => ({
  phase: 'login',
  session: null,
  theme: (localStorage.getItem('avaclass:theme') as 'dark' | 'light') || 'dark',
  settings: loadSettings(),
  conn: { status: 'idle', detail: '', endpoint: '', kind: '' },
  transport: 'none',
  me: null,
  peers: {},
  map: null,
  cls: defaultCls(),
  teacherOnline: false,
  chat: [],
  pinnedId: null,
  wb: initialWb(),
  attendance: {},
  attPing: null,
  pingStat: null,
  logs: [],
  toasts: [],
  mediaVersion: 0,
  lastHeal: null,
  tab: 'stage',
  sideTab: 'chat',
  recording: 'idle',
  unread: 0,
  setTheme(t) {
    localStorage.setItem('avaclass:theme', t);
    set({ theme: t });
  },
  saveSettings(s) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    set({ settings: s });
  },
  toast(text, type = 'info') {
    const id = toastId++;
    set({ toasts: [...get().toasts, { id, text, type }].slice(-4) });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), 4200);
  },
  log(text) {
    set({ logs: [...get().logs, { ts: Date.now(), text }].slice(-120) });
  },
  setTab(t) {
    if (t === 'chat' || t === 'people') set({ tab: t, sideTab: t, unread: t === 'chat' ? 0 : get().unread });
    else set({ tab: t });
  },
}));
