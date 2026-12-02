export type OS = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'web';
/** 0 = off (receiver only), 1 = balanced, 2 = high participation */
export type Share = 0 | 1 | 2;
export type Role = 'root' | 'super' | 'leaf';
export type QualityKey = '360' | '720' | '1080';
export type LayoutKey = 'focus' | 'pip' | 'grid';

export interface PeerInfo {
  id: string;
  name: string;
  os: OS;
  isTeacher: boolean;
  share: Share;
  score: number;
  cpu: number;
  cores: number;
  memFreeMb: number;
  onAc: boolean | null;
  battery: number | null;
  upKbps: number;
  downKbps: number;
  txKbps: number;
  rtt: number;
  loss: number;
  focused: boolean;
  parent: string | null;
  joinedAt: number;
  native: boolean;
  /** engine exposes WebRTC (false => fallback-only receiver) */
  rtc?: boolean;
  /** live transport status, used to decide whether messages need the fallback path */
  tp?: 'none' | 'p2p' | 'fallback';
  sim?: boolean;
}

export interface MapNode {
  p: string | null;
  s: string | null;
  d: number;
  r: Role;
}
export interface TreeMap {
  rev: number;
  k: number;
  root: string;
  nodes: Record<string, MapNode>;
  ts: number;
}

export interface ClassState {
  teacherId: string;
  locked: boolean;
  chatOpen: boolean;
  wbMode: 'teacher' | 'selected' | 'all';
  wbWriters: string[];
  speakers: string[];
  hands: { id: string; ts: number }[];
  layout: LayoutKey;
  quality: QualityKey;
  camOn: boolean;
  screenOn: boolean;
  k: number;
  banned: string[];
  ended: boolean;
  rev: number;
}

export interface ChatFile {
  fid: string;
  name: string;
  size: number;
  mime: string;
  sha: string;
  chunks: number;
  state: 'sending' | 'receiving' | 'done' | 'failed' | 'missed';
  progress: number;
  url?: string;
}
export interface ChatMsg {
  id: string;
  from: string;
  name: string;
  ts: number;
  text: string;
  to?: string;
  replyTo?: string;
  file?: ChatFile;
  reactions: Record<string, string[]>;
  deleted?: boolean;
  system?: boolean;
}

export interface Msg {
  id: string;
  from: string;
  t: string;
  to?: string;
  d?: any;
  ts: number;
}

export interface AttRec {
  id: string;
  name: string;
  os: OS;
  firstIn: number;
  lastOut: number | null;
  sessions: number;
  disconnects: number;
  connectedMs: number;
  activeMs: number;
  pingsSent: number;
  pingsOk: number;
  online: boolean;
}
