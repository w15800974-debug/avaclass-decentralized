import mqtt, { type MqttClient } from 'mqtt';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import type { PeerInfo, TreeMap } from './types';

export type SignalingKind = 'mqtt' | 'nostr' | 'custom';

export const DEFAULT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081',
];
export const DEFAULT_NOSTR_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];

export const DEFAULT_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.nextcloud.com:443' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

export interface SigHandlers {
  onPresence(id: string, info: PeerInfo | null): void;
  onMap(map: TreeMap): void;
  onSignal(from: string, payload: any): void;
  /** Fallback data path (chat/whiteboard/control) relayed through the signaling channel. */
  onData(payload: string): void;
  onStatus(status: 'connecting' | 'online' | 'offline', detail?: string): void;
}

/** Modular signaling layer. Implementations: MQTT (primary), Nostr relays, custom WebSocket server. */
export interface SignalingAdapter {
  readonly kind: SignalingKind;
  readonly endpoint: string;
  connect(base: string, me: PeerInfo, h: SigHandlers): Promise<void>;
  publishPresence(info: PeerInfo): void;
  publishMap(map: TreeMap): void;
  sendSignal(to: string, payload: unknown): void;
  /** Broadcast a raw data payload to the class through the signaling server (fallback when P2P is unavailable). */
  sendData(payload: string): void;
  leave(): void;
}

export interface SignalingSettings {
  kind: SignalingKind;
  brokers: string[];
  customWs: string;
  nostrRelays: string[];
}

/* ------------------------------------------------------------------ */
/* MQTT: retained presence + retained tree map + LWT                    */
/* ------------------------------------------------------------------ */
export class MqttSignaling implements SignalingAdapter {
  readonly kind = 'mqtt' as const;
  endpoint = '';
  private client: MqttClient | null = null;
  private h!: SigHandlers;
  private base = '';
  private me!: PeerInfo;
  private idx = 0;
  private closed = false;
  private last: PeerInfo | null = null;
  private lastMap: TreeMap | null = null;

  constructor(private brokers: string[]) {}

  async connect(base: string, me: PeerInfo, h: SigHandlers): Promise<void> {
    this.base = base;
    this.me = me;
    this.h = h;
    this.last = me;
    await this.tryBrokers();
  }

  private tryBrokers(): Promise<void> {
    return new Promise((resolve, reject) => {
      let tried = 0;
      const attempt = () => {
        if (this.closed) return reject(new Error('closed'));
        if (tried >= this.brokers.length) return reject(new Error('all brokers failed'));
        const url = this.brokers[(this.idx + tried) % this.brokers.length];
        tried++;
        this.h.onStatus('connecting', url);
        let settled = false;
        let c: MqttClient;
        try {
          c = mqtt.connect(url, {
            clientId: `avc_${this.me.id}_${Math.random().toString(16).slice(2, 6)}`,
            clean: true,
            keepalive: 20,
            connectTimeout: 7000,
            reconnectPeriod: 0,
            will: { topic: `${this.base}/p/${this.me.id}`, payload: '', retain: true, qos: 0 },
          });
        } catch {
          attempt();
          return;
        }
        c.on('error', () => undefined);
        c.once('connect', () => {
          if (settled) return;
          settled = true;
          this.idx = (this.idx + tried - 1) % this.brokers.length;
          this.client = c;
          this.endpoint = url;
          this.wire(c);
          this.h.onStatus('online', url);
          resolve();
        });
        c.once('close', () => {
          if (!settled) {
            settled = true;
            c.end(true);
            attempt();
          }
        });
      };
      attempt();
    });
  }

  private wire(c: MqttClient) {
    const b = this.base;
    c.subscribe([`${b}/p/+`, `${b}/map`, `${b}/s/${this.me.id}`, `${b}/d`], { qos: 0 });
    c.on('message', (topic, payload) => {
      const text = payload.toString();
      if (topic.startsWith(`${b}/p/`)) {
        const id = topic.slice(b.length + 3);
        if (!text) return this.h.onPresence(id, null);
        try {
          this.h.onPresence(id, JSON.parse(text));
        } catch {
          /* ignore */
        }
      } else if (topic === `${b}/map`) {
        try {
          this.h.onMap(JSON.parse(text));
        } catch {
          /* ignore */
        }
      } else if (topic === `${b}/d`) {
        this.h.onData(text);
      } else if (topic === `${b}/s/${this.me.id}`) {
        try {
          const m = JSON.parse(text);
          this.h.onSignal(m.from, m.p);
        } catch {
          /* ignore */
        }
      }
    });
    if (this.last) this.publishPresence(this.last);
    if (this.lastMap) this.publishMap(this.lastMap);
    c.on('close', () => {
      if (this.closed || this.client !== c) return;
      this.client = null;
      this.h.onStatus('offline', 'اتصال بروکر قطع شد؛ تلاش برای بروکر بعدی…');
      this.idx = (this.idx + 1) % this.brokers.length;
      this.reconnectLoop();
    });
  }

  private async reconnectLoop() {
    while (!this.closed && !this.client) {
      try {
        await this.tryBrokers();
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  publishPresence(info: PeerInfo) {
    this.last = info;
    this.client?.publish(`${this.base}/p/${this.me.id}`, JSON.stringify(info), { retain: true, qos: 0 });
  }
  publishMap(map: TreeMap) {
    this.lastMap = map;
    this.client?.publish(`${this.base}/map`, JSON.stringify(map), { retain: true, qos: 0 });
  }
  sendSignal(to: string, payload: unknown) {
    this.client?.publish(`${this.base}/s/${to}`, JSON.stringify({ from: this.me.id, p: payload }), { qos: 1 });
  }
  sendData(payload: string) {
    this.client?.publish(`${this.base}/d`, payload, { retain: false, qos: 0 });
  }
  leave() {
    this.closed = true;
    try {
      this.client?.publish(`${this.base}/p/${this.me.id}`, '', { retain: true, qos: 0 });
      const c = this.client;
      setTimeout(() => c?.end(true), 200);
    } catch {
      /* ignore */
    }
    this.client = null;
  }
}

/* ------------------------------------------------------------------ */
/* Stateless bus (Nostr / custom WebSocket) with presence TTL           */
/* ------------------------------------------------------------------ */
type BusMsg =
  | { k: 'presence'; id: string; info: PeerInfo | null }
  | { k: 'map'; map: TreeMap }
  | { k: 'sig'; from: string; to: string; p: unknown }
  | { k: 'hello'; id: string }
  | { k: 'data'; raw: string };

abstract class BusSignaling implements SignalingAdapter {
  abstract readonly kind: SignalingKind;
  endpoint = '';
  protected h!: SigHandlers;
  protected me!: PeerInfo;
  protected base = '';
  private seen = new Map<string, { info: PeerInfo; ts: number }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private last: PeerInfo | null = null;
  private lastMap: TreeMap | null = null;

  protected abstract open(): Promise<void>;
  protected abstract emit(m: BusMsg): void;
  protected abstract close(): void;

  async connect(base: string, me: PeerInfo, h: SigHandlers): Promise<void> {
    this.base = base;
    this.me = me;
    this.h = h;
    this.last = me;
    h.onStatus('connecting', this.endpoint);
    await this.open();
    h.onStatus('online', this.endpoint);
    this.emit({ k: 'hello', id: me.id });
    this.publishPresence(me);
    this.timer = setInterval(() => {
      if (this.last) this.emit({ k: 'presence', id: this.me.id, info: this.last });
      if (this.lastMap) this.emit({ k: 'map', map: this.lastMap });
      const now = Date.now();
      for (const [id, v] of this.seen) {
        if (now - v.ts > 26000) {
          this.seen.delete(id);
          this.h.onPresence(id, null);
        }
      }
    }, 8000);
  }

  protected receive(m: BusMsg) {
    if (!m || typeof m !== 'object') return;
    switch (m.k) {
      case 'presence':
        if (m.id === this.me.id) return;
        if (m.info) {
          this.seen.set(m.id, { info: m.info, ts: Date.now() });
          this.h.onPresence(m.id, m.info);
        } else {
          this.seen.delete(m.id);
          this.h.onPresence(m.id, null);
        }
        break;
      case 'map':
        this.h.onMap(m.map);
        break;
      case 'sig':
        if (m.to === this.me.id) this.h.onSignal(m.from, m.p);
        break;
      case 'data':
        if (typeof m.raw === 'string') this.h.onData(m.raw);
        break;
      case 'hello':
        if (m.id !== this.me.id) {
          if (this.last) this.emit({ k: 'presence', id: this.me.id, info: this.last });
          if (this.lastMap) this.emit({ k: 'map', map: this.lastMap });
        }
        break;
    }
  }

  publishPresence(info: PeerInfo) {
    this.last = info;
    this.emit({ k: 'presence', id: this.me.id, info });
  }
  publishMap(map: TreeMap) {
    this.lastMap = map;
    this.emit({ k: 'map', map });
  }
  sendSignal(to: string, payload: unknown) {
    this.emit({ k: 'sig', from: this.me.id, to, p: payload });
  }
  sendData(payload: string) {
    this.emit({ k: 'data', raw: payload });
  }
  leave() {
    if (this.timer) clearInterval(this.timer);
    try {
      this.emit({ k: 'presence', id: this.me.id, info: null });
    } catch {
      /* ignore */
    }
    setTimeout(() => this.close(), 300);
  }
}

export class CustomWsSignaling extends BusSignaling {
  readonly kind = 'custom' as const;
  private ws: WebSocket | null = null;
  constructor(private url: string) {
    super();
    this.endpoint = url;
  }
  protected open(): Promise<void> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(this.url);
      } catch (e) {
        return reject(e);
      }
      const timeout = setTimeout(() => {
        reject(new Error('timeout'));
        ws.close();
      }, 7000);
      ws.onopen = () => {
        clearTimeout(timeout);
        this.ws = ws;
        ws.send(JSON.stringify({ t: 'join', ch: this.base }));
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('ws error'));
      };
      ws.onclose = () => this.h.onStatus('offline', 'اتصال سرور سفارشی قطع شد');
      ws.onmessage = (ev) => {
        try {
          const d = JSON.parse(String(ev.data));
          if (d && d.t === 'msg' && d.m) this.receive(d.m);
        } catch {
          /* ignore */
        }
      };
    });
  }
  protected emit(m: BusMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'msg', ch: this.base, m }));
  }
  protected close() {
    this.ws?.close();
  }
}

export class NostrSignaling extends BusSignaling {
  readonly kind = 'nostr' as const;
  private sockets: WebSocket[] = [];
  private sk = generateSecretKey();
  private seenEv = new Set<string>();
  constructor(private relays: string[]) {
    super();
    this.endpoint = relays.join(', ');
  }
  protected open(): Promise<void> {
    return new Promise((resolve, reject) => {
      let opened = 0;
      let failed = 0;
      this.relays.forEach((url) => {
        let ws: WebSocket;
        try {
          ws = new WebSocket(url);
        } catch {
          failed++;
          if (failed === this.relays.length) reject(new Error('no relay'));
          return;
        }
        const fail = () => {
          failed++;
          if (failed === this.relays.length && opened === 0) reject(new Error('no relay'));
        };
        const timeout = setTimeout(() => {
          if (ws.readyState !== WebSocket.OPEN) {
            fail();
            ws.close();
          }
        }, 7000);
        ws.onopen = () => {
          clearTimeout(timeout);
          opened++;
          this.sockets.push(ws);
          ws.send(JSON.stringify(['REQ', 'avc', { kinds: [21000], '#t': [this.base], since: Math.floor(Date.now() / 1000) - 5 }]));
          if (opened === 1) resolve();
        };
        ws.onerror = () => {
          clearTimeout(timeout);
          fail();
        };
        ws.onmessage = (ev) => {
          try {
            const d = JSON.parse(String(ev.data));
            if (d[0] === 'EVENT' && d[2]) {
              const e = d[2];
              if (this.seenEv.has(e.id)) return;
              this.seenEv.add(e.id);
              if (this.seenEv.size > 5000) this.seenEv.clear();
              this.receive(JSON.parse(e.content));
            }
          } catch {
            /* ignore */
          }
        };
      });
    });
  }
  protected emit(m: BusMsg) {
    const ev = finalizeEvent(
      { kind: 21000, created_at: Math.floor(Date.now() / 1000), tags: [['t', this.base]], content: JSON.stringify(m) },
      this.sk,
    );
    this.seenEv.add(ev.id);
    const frame = JSON.stringify(['EVENT', ev]);
    this.sockets.forEach((s) => s.readyState === WebSocket.OPEN && s.send(frame));
  }
  protected close() {
    this.sockets.forEach((s) => s.close());
  }
}

export function createAdapter(kind: SignalingKind, s: SignalingSettings): SignalingAdapter {
  if (kind === 'nostr') return new NostrSignaling(s.nostrRelays.length ? s.nostrRelays : DEFAULT_NOSTR_RELAYS);
  if (kind === 'custom' && s.customWs.trim()) return new CustomWsSignaling(s.customWs.trim());
  return new MqttSignaling(s.brokers.length ? s.brokers : DEFAULT_BROKERS);
}

export async function connectWithFallback(
  base: string,
  me: PeerInfo,
  h: SigHandlers,
  s: SignalingSettings,
): Promise<SignalingAdapter> {
  const order: SignalingKind[] = [s.kind, ...(['mqtt', 'nostr', 'custom'] as SignalingKind[]).filter((k) => k !== s.kind)];
  let lastErr: unknown = null;
  for (const kind of order) {
    if (kind === 'custom' && !s.customWs.trim()) continue;
    const adapter = createAdapter(kind, s);
    try {
      await adapter.connect(base, me, h);
      return adapter;
    } catch (e) {
      lastErr = e;
      adapter.leave();
    }
  }
  throw lastErr ?? new Error('signaling unavailable');
}
