import { useApp, defaultCls } from '../store';
import { detectOS, isTauri, readHardware, connectionDownlinkMbps, keepAwake, hasWebRTC } from '../lib/platform';
import { sha256Hex, uid } from '../lib/util';
import { applyWbOp, canWrite, isPageOp, mergeWb, type WbOp } from '../lib/wb';
import { media, QUALITY } from './media';
import { NodeScorer } from './scorer';
import {
  connectWithFallback,
  DEFAULT_ICE,
  type SignalingAdapter,
  type SigHandlers,
} from './signaling';
import { buildTree, treeEquals } from './tree';
import type { AttRec, ChatMsg, ClassState, Msg, PeerInfo, TreeMap } from './types';

export { hasWebRTC };

const HB_MS = 2000;
const HB_TIMEOUT = 10000;
const CONNECT_TIMEOUT = 20000;
/** fallback (signaling) data path limits */
const FB_FRAG = 24000;
const FB_CHUNK = 24 * 1024;
const FB_FILE_MAX = 1024 * 1024;

const b64enc = (u: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64dec = (b: string): Uint8Array => {
  const bin = atob(b);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};
const errText = (e: unknown): string => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
const FRAG = 48000;
const CHUNK = 32 * 1024;

const store = () => useApp.getState();

/* ------------------------- wire helpers ------------------------- */
function encodeBin(header: Msg, payload: Uint8Array): ArrayBuffer {
  const h = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + h.length + payload.length);
  new DataView(out.buffer).setUint32(0, h.length, true);
  out.set(h, 4);
  out.set(payload, 4 + h.length);
  return out.buffer;
}
function decodeBin(buf: ArrayBuffer): { header: Msg; payload: ArrayBuffer } {
  const hl = new DataView(buf).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))) as Msg;
  return { header, payload: buf.slice(4 + hl) };
}

class Link {
  open = false;
  closed = false;
  lastRx = Date.now();
  rtt = 0;
  remoteSet = false;
  pendingIce: RTCIceCandidateInit[] = [];
  queue: (string | ArrayBuffer)[] = [];
  frags = new Map<string, { n: number; got: number; parts: string[] }>();
  timer: ReturnType<typeof setTimeout> | null = null;
  discTimer: ReturnType<typeof setTimeout> | null = null;
  prevRx = 0;
  prevTx = 0;
  prevLost = 0;
  prevRecv = 0;
  openedAt = 0;
  constructor(
    public peerId: string,
    public dir: 'up' | 'down',
    public lid: string,
    public pc: RTCPeerConnection,
    public dc: RTCDataChannel | null = null,
  ) {
    if (dc) this.setDc(dc);
  }
  setDc(dc: RTCDataChannel) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = 1024 * 1024;
    dc.onbufferedamountlow = () => this.drain();
  }
  send(data: string | ArrayBuffer) {
    if (this.closed || !this.dc || this.dc.readyState !== 'open') return;
    if (typeof data === 'string' && data.length > FRAG) {
      const fid = uid(8);
      const n = Math.ceil(data.length / FRAG);
      for (let i = 0; i < n; i++) {
        this.push(JSON.stringify({ id: fid + i, from: '', t: '_frag', ts: 0, d: { fid, i, n, s: data.slice(i * FRAG, (i + 1) * FRAG) } }));
      }
      return;
    }
    this.push(data);
  }
  private push(data: string | ArrayBuffer) {
    if (this.queue.length || (this.dc?.bufferedAmount ?? 0) > 4 * 1024 * 1024) {
      this.queue.push(data);
      return;
    }
    this.raw(data);
  }
  private raw(data: string | ArrayBuffer) {
    try {
      this.dc?.send(data as string);
    } catch {
      /* channel closing */
    }
  }
  private drain() {
    while (this.queue.length && (this.dc?.bufferedAmount ?? 0) < 2 * 1024 * 1024) this.raw(this.queue.shift()!);
  }
  get buffered() {
    return (this.dc?.bufferedAmount ?? 0) + this.queue.length * 1024;
  }
}

interface PendingIce {
  pc: RTCPeerConnection;
  remoteSet: boolean;
  pendingIce: RTCIceCandidateInit[];
}
interface VoiceOut extends PendingIce {
  lid: string;
  stream: MediaStream;
}
interface VoiceIn extends PendingIce {
  lid: string;
}

interface RosterEntry extends PeerInfo {
  lastSeen: number;
}

export class ClassEngine {
  me!: PeerInfo;
  isTeacher = false;
  teacherId = '';
  private sig: SignalingAdapter | null = null;
  private up: Link | null = null;
  private pendingUp: Link | null = null;
  private downs = new Map<string, Link>();
  private presence = new Map<string, PeerInfo>();
  private roster = new Map<string, RosterEntry>();
  private seen = new Map<string, number>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private bad = new Map<string, number>();
  private standbyId: string | null = null;
  private healStart = 0;
  private healedAt = 0;
  private healFrom = '';
  private crashedUntil = 0;
  private mapRev = 0;
  private currentMap: TreeMap | null = null;
  private dirtyTree = false;
  private lastRosterAt = 0;
  private lastTick = Date.now();
  private base = '';
  private running = false;
  private startedAt = 0;
  private lastAnnounce = { score: 0, share: -1, focused: true };
  private remote: { audio?: MediaStream; cam?: MediaStream; screen?: MediaStream } = {};
  private voice: VoiceOut | null = null;
  private voiceIn = new Map<string, VoiceIn>();
  private voiceRetry: ReturnType<typeof setTimeout> | null = null;
  private incoming = new Map<string, { parts: ArrayBuffer[]; got: number; meta: ChatMsg; to?: string; last: number }>();
  private pingAcks = new Set<string>();
  private probeSent = 0;
  private noRtcLogged = false;
  private dataFrags = new Map<string, { n: number; got: number; parts: string[]; ts: number }>();
  private fbSynced = false;
  private fbSyncReqAt = 0;
  private fbSyncServed = new Map<string, number>();
  private noLinkSince = Date.now();
  private lastTp: 'none' | 'p2p' | 'fallback' | '' = '';
  onLaser: ((d: { x: number; y: number; page: string; color: string; name: string }, from: string) => void) | null = null;

  /* ============================ lifecycle ============================ */
  async start(session: { id: string; name: string; code: string; password: string; role: 'teacher' | 'student'; share: 0 | 1 | 2 }) {
    if (this.running) this.leave(false);
    this.running = true;
    this.startedAt = Date.now();
    this.isTeacher = session.role === 'teacher';
    this.teacherId = this.isTeacher ? session.id : '';
    const s = store();
    if (this.isTeacher) media.initAudio();
    media.onChange = () => this.onMediaChange();
    const hw = await readHardware();
    const os = detectOS();
    this.me = {
      id: session.id,
      name: session.name,
      os,
      isTeacher: this.isTeacher,
      share: this.isTeacher ? 2 : session.share,
      score: 0,
      cpu: hw.cpu,
      cores: hw.cores,
      memFreeMb: hw.memFreeMb,
      onAc: hw.onAc,
      battery: hw.battery,
      upKbps: Math.min(20000, connectionDownlinkMbps() * 1000 * 0.4),
      downKbps: 0,
      txKbps: 0,
      rtt: 0,
      loss: 0,
      focused: document.visibilityState === 'visible',
      parent: null,
      joinedAt: Date.now(),
      native: isTauri,
      rtc: hasWebRTC(),
      tp: 'none',
    };
    // devices without WebRTC are pure receivers on the fallback path (never tree relays)
    if (!this.me.rtc) this.me.share = 0;
    this.me.score = NodeScorer.score(this.me);
    this.noLinkSince = Date.now();
    this.fbSynced = false;
    const k = s.settings.k;
    useApp.setState({
      session,
      me: { ...this.me },
      peers: { [this.me.id]: { ...this.me } },
      cls: this.isTeacher ? { ...defaultCls(this.me.id, k) } : defaultCls('', k),
      conn: { status: 'connecting', detail: '', endpoint: '', kind: '' },
      map: null,
      chat: [],
      attendance: this.isTeacher ? this.loadAtt(session.code) : {},
      teacherOnline: this.isTeacher,
      logs: [],
      transport: 'none',
    });
    if (!this.me.rtc) {
      store().log('⚠ موتور وب این دستگاه WebRTC ندارد؛ اتصال مستقیم P2P ممکن نیست و چت/تخته/کنترل کلاس از مسیر پشتیبان (سیگنالینگ) انجام می‌شود.');
    }

    this.base = 'avaclass/v1/' + (await sha256Hex(`${session.code}|${session.password}`)).slice(0, 32);
    const handlers: SigHandlers = {
      onPresence: (id, info) => this.onPresence(id, info),
      onMap: (m) => this.onMapMsg(m),
      onSignal: (from, p) => this.onSignal(from, p),
      onData: (payload) => this.onData(payload),
      onStatus: (st, detail) => {
        const cur = store().conn;
        useApp.setState({
          conn: {
            ...cur,
            status: st === 'online' ? 'online' : st === 'offline' ? 'offline' : 'connecting',
            detail: detail ?? '',
            endpoint: st === 'online' ? detail ?? cur.endpoint : cur.endpoint,
          },
        });
        if (st === 'online') store().log(`سیگنالینگ متصل شد: ${detail}`);
        if (st === 'offline') store().log(detail ?? 'سیگنالینگ قطع شد');
      },
    };
    try {
      this.sig = await connectWithFallback(this.base, this.me, handlers, {
        kind: s.settings.signaling,
        brokers: s.settings.brokers.split('\n').map((x) => x.trim()).filter(Boolean),
        nostrRelays: s.settings.nostrRelays.split('\n').map((x) => x.trim()).filter(Boolean),
        customWs: s.settings.customWs,
      });
    } catch (e) {
      this.running = false;
      useApp.setState({ conn: { status: 'error', detail: 'اتصال به هیچ مسیر سیگنالینگی ممکن نشد. اینترنت را بررسی کنید.', endpoint: '', kind: '' } });
      throw e;
    }
    useApp.setState({ conn: { ...store().conn, kind: this.sig.kind, endpoint: this.sig.endpoint, status: 'online' } });

    if (this.isTeacher) {
      await new Promise((r) => setTimeout(r, 1600));
      const other = [...this.presence.values()].find((p) => p.isTeacher && p.id !== this.me.id);
      if (other) {
        this.leave(false);
        throw new Error('DUPLICATE_TEACHER');
      }
    }
    keepAwake(true);
    this.timers.push(setInterval(() => this.tickHeartbeat(), HB_MS));
    this.timers.push(setInterval(() => this.tickHello(), 5000));
    this.timers.push(setInterval(() => this.tickStats(), 3000));
    this.timers.push(setInterval(() => this.tickHardware(), 5000));
    this.timers.push(setInterval(() => this.tickEnsure(), 1500));
    this.timers.push(setInterval(() => this.cleanup(), 20000));
    this.timers.push(setInterval(() => this.tickTransport(), 1500));
    if (this.isTeacher) {
      this.timers.push(setInterval(() => this.tickTeacher(), 1000));
      this.sig.publishPresence(this.me);
      this.recomputeTree(true);
    }
  }

  leave(resetUi = true) {
    if (!this.running && !resetUi) return;
    this.running = false;
    this.timers.forEach(clearInterval);
    this.timers = [];
    try {
      this.sig?.leave();
    } catch {
      /* ignore */
    }
    this.sig = null;
    [this.up, this.pendingUp, ...this.downs.values()].forEach((l) => l && this.closeLink(l));
    this.up = null;
    this.pendingUp = null;
    this.downs.clear();
    this.stopVoice();
    this.voiceIn.forEach((v) => v.pc.close());
    this.voiceIn.clear();
    media.stopAll();
    media.onChange = () => undefined;
    keepAwake(false);
    this.presence.clear();
    this.roster.clear();
    this.seen.clear();
    this.remote = {};
    this.currentMap = null;
    this.mapRev = 0;
    this.dataFrags.clear();
    this.fbSyncServed.clear();
    this.lastTp = '';
    if (resetUi) {
      useApp.setState({
        phase: 'login',
        session: null,
        me: null,
        peers: {},
        map: null,
        chat: [],
        pinnedId: null,
        attPing: null,
        recording: 'idle',
        tab: 'stage',
        conn: { status: 'idle', detail: '', endpoint: '', kind: '' },
        transport: 'none',
      });
    }
  }

  /* ============================ signaling ============================ */
  private onPresence(id: string, info: PeerInfo | null) {
    if (!this.running || id === this.me.id) return;
    if (!info) {
      this.presence.delete(id);
      this.onPeerGone(id);
      if (!this.isTeacher) this.syncPeersFromPresence();
      return;
    }
    const isNew = !this.presence.has(id);
    this.presence.set(id, info);
    if (this.isTeacher) {
      this.teacherSees(id, info, isNew);
    } else {
      if (info.isTeacher) {
        if (this.teacherId !== info.id) this.teacherId = info.id;
        const cls = store().cls;
        if (cls.teacherId !== info.id) useApp.setState({ cls: { ...cls, teacherId: info.id } });
        if (!store().teacherOnline) useApp.setState({ teacherOnline: true });
      }
      this.syncPeersFromPresence();
      this.tickEnsure();
    }
  }

  private syncPeersFromPresence() {
    if (this.isTeacher) return;
    const s = store();
    if (this.lastRosterAt && Date.now() - this.lastRosterAt < 10000) return;
    const peers: Record<string, PeerInfo> = {};
    this.presence.forEach((p, id) => (peers[id] = p));
    peers[this.me.id] = { ...this.me };
    useApp.setState({ peers, teacherOnline: s.teacherOnline });
  }

  private onPeerGone(id: string) {
    if (this.isTeacher) {
      if (this.roster.delete(id)) {
        this.attLeave(id);
        this.dirtyTree = true;
      }
    } else if (id === this.teacherId) {
      useApp.setState({ teacherOnline: false });
      store().toast('معلم از کلاس خارج شد؛ منتظر بازگشت او هستیم…', 'err');
    }
    if (this.up?.peerId === id) this.failLink(this.up, 'LWT');
    if (this.pendingUp?.peerId === id) this.failLink(this.pendingUp, 'LWT');
    const d = this.downs.get(id);
    if (d) this.closeLink(d);
    const v = this.voiceIn.get(id);
    if (v) {
      v.pc.close();
      this.voiceIn.delete(id);
      media.removeStudent(id);
    }
  }

  private onMapMsg(m: TreeMap) {
    if (this.isTeacher || !m || !m.nodes) return;
    if (this.teacherId && m.root !== this.teacherId) return;
    this.applyMap(m);
  }

  private applyMap(m: TreeMap) {
    const cur = store().map;
    if (cur && cur.rev > m.rev && cur.root === m.root) return;
    useApp.setState({ map: m });
    this.currentMap = m;
    const node = m.nodes[this.me.id];
    if (node) this.standbyId = node.s;
    this.tickEnsure();
  }

  private denied(reason: string) {
    const msg = reason === 'kicked' ? 'شما توسط معلم از کلاس حذف شده‌اید.' : reason === 'locked' ? 'ورود به این کلاس توسط معلم قفل شده است.' : 'ورود به کلاس رد شد.';
    this.leave(false);
    useApp.setState({ phase: 'login', conn: { status: 'denied', detail: msg, endpoint: '', kind: '' } });
    store().toast(msg, 'err');
  }

  /* ============================ links ============================ */
  private iceServers(): RTCIceServer[] {
    const s = store().settings;
    const list = [...DEFAULT_ICE];
    if (s.turnUrl.trim()) {
      list.push({ urls: s.turnUrl.trim().split(/[\s,]+/).filter(Boolean), username: s.turnUser, credential: s.turnPass });
    }
    return list;
  }

  private openLinks(): Link[] {
    const out: Link[] = [];
    if (this.up?.open) out.push(this.up);
    this.downs.forEach((l) => l.open && out.push(l));
    return out;
  }

  private makePc(): RTCPeerConnection {
    return new RTCPeerConnection({ iceServers: this.iceServers(), iceCandidatePoolSize: 2 });
  }

  private logRtcMissing() {
    if (this.noRtcLogged) return;
    this.noRtcLogged = true;
    store().log('WebRTC در این دستگاه در دسترس نیست (RTCPeerConnection تعریف نشده)؛ فقط مسیر پشتیبان سیگنالینگ برای چت و تخته فعال است. برای صدا و تصویر زنده از Chrome استفاده کنید.');
  }

  private logErr(ctx: string, e: unknown) {
    store().log(`خطا در ${ctx}: ${errText(e)}`);
  }

  private wireLink(link: Link) {
    const { pc } = link;
    if (link.dc) this.attachDc(link, link.dc);
    pc.onicecandidate = (ev) => {
      if (ev.candidate) this.sig?.sendSignal(link.peerId, { k: 'ice', kind: 'tree', lid: link.lid, cand: ev.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'failed' || st === 'closed') this.failLink(link, st);
      else if (st === 'disconnected') {
        link.discTimer = setTimeout(() => {
          if (pc.connectionState === 'disconnected') this.failLink(link, 'disconnected');
        }, 2500);
      } else if (link.discTimer) clearTimeout(link.discTimer);
    };
  }

  private attachDc(link: Link, dc: RTCDataChannel) {
    link.setDc(dc);
    dc.onopen = () => this.onLinkOpen(link);
    dc.onclose = () => this.failLink(link, 'dc-close');
    dc.onerror = (ev) => {
      const err = (ev as unknown as { error?: unknown }).error;
      store().log(`خطای کانال داده با «${this.nameOf(link.peerId)}»: ${err ? errText(err) : 'نامشخص'}`);
    };
    dc.onmessage = (ev) => this.onWire(link, ev.data as string | ArrayBuffer);
    if (dc.readyState === 'open') this.onLinkOpen(link);
  }

  /** child -> parent: three recvonly media slots (mixed audio, camera, screen) + control channel */
  private async connectUp(peerId: string) {
    if (!this.sig || !this.running) return;
    if (!hasWebRTC()) {
      this.logRtcMissing();
      return;
    }
    if (this.pendingUp) this.closeLink(this.pendingUp);
    let link: Link;
    let pc: RTCPeerConnection;
    try {
      pc = this.makePc();
      const dc = pc.createDataChannel('ctrl');
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('video', { direction: 'recvonly' });
      link = new Link(peerId, 'up', uid(8), pc, dc);
    } catch (e) {
      this.logErr('ساخت اتصال P2P به والد', e);
      return;
    }
    this.pendingUp = link;
    this.wireLink(link);
    link.timer = setTimeout(() => {
      if (!link.open) this.failLink(link, 'timeout');
    }, CONNECT_TIMEOUT);
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sig.sendSignal(peerId, { k: 'offer', kind: 'tree', lid: link.lid, sdp: offer.sdp });
      store().log(`درخواست اتصال به والد ${this.nameOf(peerId)}`);
    } catch (e) {
      this.logErr('ارسال Offer', e);
      this.failLink(link, 'offer-error');
    }
  }

  private async acceptOffer(from: string, p: { lid: string; sdp: string }) {
    if (!this.sig) return;
    const reject = () => this.sig?.sendSignal(from, { k: 'reject', kind: 'tree', lid: p.lid });
    if (!hasWebRTC()) {
      this.logRtcMissing();
      return reject();
    }
    if (Date.now() < this.crashedUntil) return;
    if (!this.isTeacher && this.me.share === 0) return reject();
    const cap = this.isTeacher ? 64 : store().settings.k + 3;
    if (this.downs.size >= cap && !this.downs.has(from)) return reject();
    const old = this.downs.get(from);
    if (old) this.closeLink(old);
    let pc: RTCPeerConnection;
    try {
      pc = this.makePc();
    } catch (e) {
      this.logErr('ساخت اتصال P2P برای فرزند', e);
      return reject();
    }
    const link = new Link(from, 'down', p.lid, pc, null);
    pc.ondatachannel = (ev) => {
      if (!link.closed) this.attachDc(link, ev.channel);
    };
    this.downs.set(from, link);
    this.wireLink(link);
    link.timer = setTimeout(() => {
      if (!link.open) this.failLink(link, 'timeout');
    }, CONNECT_TIMEOUT);
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: p.sdp });
      link.remoteSet = true;
      const trs = pc.getTransceivers().filter((t) => t.receiver.track?.kind === 'audio' || t.receiver.track?.kind === 'video').slice(0, 3);
      for (let i = 0; i < trs.length; i++) {
        const t = trs[i];
        try {
          t.direction = 'sendonly';
          const track = this.slotTrack(i as 0 | 1 | 2);
          // await replaceTrack BEFORE createAnswer; with no media yet the slot stays empty (filled later via refreshDownlinks)
          if (track) await t.sender.replaceTrack(track);
        } catch (e) {
          this.logErr(`تنظیم ترنسیور ${i}`, e);
        }
      }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.sig.sendSignal(from, { k: 'answer', kind: 'tree', lid: link.lid, sdp: answer.sdp });
      for (const c of link.pendingIce.splice(0)) await pc.addIceCandidate(c).catch((e) => this.logErr('ICE', e));
    } catch (e) {
      this.logErr('پذیرش Offer', e);
      this.failLink(link, 'answer-error');
    }
  }

  private async onSignal(from: string, p: any) {
    if (!this.running || !p) return;
    try {
      if (p.k === 'deny') {
        if (from === this.teacherId || this.presence.get(from)?.isTeacher) this.denied(p.reason);
        return;
      }
      if (p.kind === 'voice') return this.onVoiceSignal(from, p);
      if (p.k === 'offer') return await this.acceptOffer(from, p);
      const link = [this.pendingUp, this.up, this.downs.get(from)].find((l) => l && l.lid === p.lid && l.peerId === from) ?? null;
      if (!link) return;
      if (p.k === 'answer') {
        await link.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp });
        link.remoteSet = true;
        for (const c of link.pendingIce.splice(0)) await link.pc.addIceCandidate(c).catch((e) => this.logErr('ICE', e));
      } else if (p.k === 'ice') {
        if (link.remoteSet) await link.pc.addIceCandidate(p.cand).catch(() => undefined);
        else link.pendingIce.push(p.cand);
      } else if (p.k === 'reject') {
        this.bad.set(from, Date.now() + 15000);
        this.failLink(link, 'rejected');
      }
    } catch (e) {
      this.logErr(`پردازش سیگنال ${p?.k ?? ''}`, e);
    }
  }

  private onLinkOpen(link: Link) {
    if (link.closed) return;
    link.open = true;
    link.openedAt = Date.now();
    link.lastRx = Date.now();
    if (link.timer) clearTimeout(link.timer);
    if (link.dir === 'up') {
      const old = this.up;
      this.up = link;
      if (this.pendingUp === link) this.pendingUp = null;
      if (old && old !== link) this.closeLink(old);
      this.me.parent = link.peerId;
      this.bad.clear();
      this.buildRemoteStreams();
      this.fbSynced = true;
      this.sendLocal(link, '_sync-req', {});
      this.sendProbe(link);
      if (this.healStart) {
        const ms = Math.round(performance.now() - this.healStart);
        useApp.setState({ lastHeal: { ms, at: Date.now(), from: this.healFrom, to: this.nameOf(link.peerId) } });
        store().log(`خودترمیمی انجام شد: اتصال به والد جدید «${this.nameOf(link.peerId)}» در ${ms} میلی‌ثانیه`);
        store().toast(`شبکه ترمیم شد (${ms}ms)`, 'ok');
        this.healStart = 0;
        this.healedAt = Date.now();
      } else store().log(`متصل به والد «${this.nameOf(link.peerId)}»`);
      this.announce(true);
    } else {
      store().log(`فرزند «${this.nameOf(link.peerId)}» متصل شد`);
      this.refreshDownlinks();
    }
    this.pushMe();
    this.tickTransport();
  }

  private failLink(link: Link, reason: string) {
    if (link.closed) return;
    const wasUp = link === this.up || link === this.pendingUp;
    this.closeLink(link);
    if (link.dir === 'down') {
      if (link.open || reason !== 'timeout') store().log(`اتصال فرزند «${this.nameOf(link.peerId)}» بسته شد (${reason})`);
      return;
    }
    if (!wasUp || !this.running) return;
    if (link === this.up) {
      this.up = null;
      this.noLinkSince = Date.now();
      this.me.parent = null;
      this.remote = {};
      useApp.setState((s) => ({ mediaVersion: s.mediaVersion + 1 }));
      this.refreshDownlinks();
    }
    if (link === this.pendingUp) this.pendingUp = null;
    store().log(`قطع ارتباط با والد «${this.nameOf(link.peerId)}» (${reason})`);
    this.bad.set(link.peerId, Date.now() + 10000);
    if (!this.healStart) {
      this.healStart = performance.now();
      this.healFrom = this.nameOf(link.peerId);
    }
    this.heal();
  }

  private closeLink(link: Link) {
    if (link.closed) return;
    link.closed = true;
    link.open = false;
    if (link.timer) clearTimeout(link.timer);
    if (link.discTimer) clearTimeout(link.discTimer);
    try {
      if (link.dc) {
        link.dc.onclose = null;
        link.dc.close();
      }
    } catch {
      /* ignore */
    }
    try {
      link.pc.onconnectionstatechange = null;
      link.pc.close();
    } catch {
      /* ignore */
    }
    if (link.dir === 'down' && this.downs.get(link.peerId) === link) this.downs.delete(link.peerId);
    this.pushMe();
    if (this.running) setTimeout(() => this.tickTransport(), 0);
  }

  /** Self-healing: standby parent first, then the root. */
  private heal() {
    if (!this.running || this.isTeacher || this.up || this.pendingUp || Date.now() < this.crashedUntil || !hasWebRTC()) return;
    const now = Date.now();
    const alive = (id: string | null) =>
      !!id && id !== this.me.id && (id === this.teacherId || this.presence.has(id)) && (this.bad.get(id) ?? 0) < now;
    const map = this.currentMap ?? store().map;
    const want = map?.nodes[this.me.id]?.p ?? null;
    const cands = [this.standbyId, want, this.teacherId].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
    const next = cands.find((c) => alive(c));
    if (!next) {
      // everything was marked bad: forget and retry the root shortly
      setTimeout(() => {
        this.bad.clear();
        this.heal();
      }, 1500);
      return;
    }
    store().log(`ترمیم: تلاش برای اتصال به «${this.nameOf(next)}»${next === this.standbyId ? ' (والد رزرو)' : ''}`);
    void this.connectUp(next);
  }

  /** periodic: make sure we have a parent that matches the map */
  private tickEnsure() {
    if (!this.running || this.isTeacher || Date.now() < this.crashedUntil) return;
    if (!hasWebRTC()) {
      this.logRtcMissing();
      return;
    }
    if (!this.teacherId || !this.presence.has(this.teacherId)) return;
    const map = this.currentMap ?? store().map;
    const want = map?.nodes[this.me.id]?.p ?? null;
    if (this.pendingUp) return;
    const now = Date.now();
    const alive = (id: string) => (id === this.teacherId || this.presence.has(id)) && (this.bad.get(id) ?? 0) < now;
    if (!this.up) {
      if (this.healStart) return this.heal();
      // new students wait briefly for the teacher's tree assignment instead of piling onto the root
      if (!map?.nodes[this.me.id] && now - this.startedAt < 3500) return;
      const target = want && alive(want) ? want : this.teacherId;
      void this.connectUp(target);
      return;
    }
    if (want && want !== this.up.peerId && alive(want) && now - this.healedAt > 8000 && now - this.up.openedAt > 3000) {
      store().log(`جابه‌جایی طبق نقشه درخت به «${this.nameOf(want)}»`);
      void this.connectUp(want);
    }
  }

  private nameOf(id: string): string {
    return this.presence.get(id)?.name ?? store().peers[id]?.name ?? id.slice(0, 5);
  }

  simulateCrash() {
    const downsCount = this.downs.size;
    this.crashedUntil = Date.now() + 10000;
    store().log(`شبیه‌سازی قطع ناگهانی: ${downsCount} فرزند رها شدند`);
    [...this.downs.values()].forEach((l) => {
      try {
        l.pc.close();
      } catch {
        /* ignore */
      }
      l.closed = true;
      l.open = false;
    });
    this.downs.clear();
    if (this.up) {
      const u = this.up;
      this.up = null;
      this.closeLink(u);
    }
    if (this.pendingUp) this.closeLink(this.pendingUp);
    this.pendingUp = null;
    this.remote = {};
    useApp.setState((s) => ({ mediaVersion: s.mediaVersion + 1 }));
    store().toast('این دستگاه به‌طور شبیه‌سازی‌شده قطع شد؛ ۱۰ ثانیه بعد دوباره وصل می‌شود.', 'info');
    setTimeout(() => this.tickEnsure(), 10200);
  }

  get downCount() {
    return this.downs.size;
  }

  /* ============================ wire / gossip ============================ */
  private sendLocal(link: Link, t: string, d: unknown) {
    link.send(JSON.stringify({ id: '', from: this.me.id, t, ts: Date.now(), d } satisfies Msg));
  }

  private onWire(link: Link, data: string | ArrayBuffer) {
    link.lastRx = Date.now();
    try {
      if (typeof data === 'string') {
        let msg = JSON.parse(data) as Msg;
        if (msg.t === '_frag') {
          const { fid, i, n, s } = msg.d;
          let f = link.frags.get(fid);
          if (!f) link.frags.set(fid, (f = { n, got: 0, parts: new Array(n) }));
          if (!f.parts[i]) {
            f.parts[i] = s;
            f.got++;
          }
          if (f.got < f.n) return;
          link.frags.delete(fid);
          data = f.parts.join('');
          msg = JSON.parse(data) as Msg;
        }
        this.onMsg(link, msg, data as string);
      } else {
        const { header, payload } = decodeBin(data);
        this.onMsg(link, header, data, payload);
      }
    } catch {
      /* ignore malformed frame */
    }
  }

  private onMsg(link: Link, msg: Msg, raw: string | ArrayBuffer, payload?: ArrayBuffer) {
    if (msg.t.startsWith('_')) return this.onLocal(link, msg, payload);
    if (this.seen.has(msg.id)) return;
    this.seen.set(msg.id, Date.now());
    for (const l of this.openLinks()) if (l !== link) l.send(raw);
    this.deliver(msg, payload);
  }

  /** true when a message must ALSO travel over the signaling fallback path */
  private needFallback(): boolean {
    if (!this.sig) return false;
    if (!hasWebRTC() || this.openLinks().length === 0) return true;
    for (const p of this.presence.values()) {
      if (p.sim) continue;
      if (p.tp !== 'p2p') return true; // peer without a direct P2P tree link (or old client)
    }
    return false;
  }

  /** Send a raw string over the signaling data topic, fragmenting big payloads. */
  private sendFallback(s: string) {
    const sig = this.sig;
    if (!sig) return;
    try {
      if (s.length <= FB_FRAG) {
        sig.sendData(s);
        return;
      }
      const fid = uid(8);
      const n = Math.ceil(s.length / FB_FRAG);
      for (let i = 0; i < n; i++) {
        sig.sendData(JSON.stringify({ id: fid + i, from: this.me.id, t: '_frag', ts: Date.now(), d: { fid, i, n, s: s.slice(i * FB_FRAG, (i + 1) * FB_FRAG) } }));
      }
    } catch (e) {
      this.logErr('ارسال روی مسیر پشتیبان', e);
    }
  }

  broadcast(t: string, d: unknown, to?: string) {
    const msg: Msg = { id: uid(12), from: this.me.id, t, to, d, ts: Date.now() };
    this.seen.set(msg.id, Date.now());
    const s = JSON.stringify(msg);
    for (const l of this.openLinks()) l.send(s);
    if (this.needFallback()) this.sendFallback(s);
  }

  private broadcastBin(t: string, id: string, d: unknown, payload: Uint8Array, to?: string) {
    const msg: Msg = { id, from: this.me.id, t, to, d, ts: Date.now() };
    this.seen.set(id, Date.now());
    const buf = encodeBin(msg, payload);
    for (const l of this.openLinks()) l.send(buf);
  }

  /* ----------------------- fallback receive path ----------------------- */
  private onData(payload: string) {
    if (!this.running || typeof payload !== 'string') return;
    try {
      let msg = JSON.parse(payload) as Msg;
      if (!msg || typeof msg.t !== 'string') return;
      if (msg.from === this.me.id) return;
      if (msg.t === '_frag') {
        const { fid, i, n, s } = msg.d as { fid: string; i: number; n: number; s: string };
        let f = this.dataFrags.get(fid);
        if (!f) this.dataFrags.set(fid, (f = { n, got: 0, parts: new Array(n), ts: Date.now() }));
        if (f.parts[i] === undefined) {
          f.parts[i] = s;
          f.got++;
        }
        if (f.got < f.n) return;
        this.dataFrags.delete(fid);
        msg = JSON.parse(f.parts.join('')) as Msg;
        if (!msg || typeof msg.t !== 'string') return;
      }
      if (msg.t === '_dsync-req') {
        this.serveFallbackSync(msg.from);
        return;
      }
      if (msg.t === '_dsync-res') {
        if (msg.to === this.me.id) {
          this.fbSynced = true;
          this.applySnapshot(msg.d);
          store().log('همگام‌سازی اولیه (تاریخچه چت، وضعیت کلاس و تخته) از مسیر پشتیبان دریافت شد.');
        }
        return;
      }
      if (msg.t.startsWith('_')) return;
      if (msg.id) {
        if (this.seen.has(msg.id)) return;
        this.seen.set(msg.id, Date.now());
      }
      if (msg.t === 'chunk-b64') {
        const { fid, i, b } = msg.d as { fid: string; i: number; b: string };
        const bytes = b64dec(b);
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        void this.onChunk({ ...msg, t: 'chunk', d: { fid, i, to: msg.to } }, buf);
        return;
      }
      this.deliver(msg);
    } catch (e) {
      this.logErr('پردازش پیام مسیر پشتیبان', e);
    }
  }

  private requestFallbackSync() {
    if (!this.sig) return;
    this.fbSyncReqAt = Date.now();
    this.sendFallback(JSON.stringify({ id: '', from: this.me.id, t: '_dsync-req', ts: Date.now(), d: {} } satisfies Msg));
  }

  private serveFallbackSync(to: string) {
    // the teacher is the source of truth for class state, chat history and whiteboard
    if (!this.isTeacher || !this.sig) return;
    const now = Date.now();
    if (now - (this.fbSyncServed.get(to) ?? 0) < 4000) return;
    this.fbSyncServed.set(to, now);
    this.sendFallback(JSON.stringify({ id: '', from: this.me.id, t: '_dsync-res', to, ts: now, d: this.snapshot() } satisfies Msg));
  }

  /* ----------------------- transport status ----------------------- */
  private computeTransport(): 'none' | 'p2p' | 'fallback' {
    if (!this.running || !this.sig) return 'none';
    if (this.openLinks().length > 0) return 'p2p';
    if (!hasWebRTC()) return 'fallback';
    if (this.isTeacher) {
      const peers = [...this.presence.values()].filter((p) => !p.isTeacher && !p.sim);
      return peers.length === 0 ? 'p2p' : 'fallback';
    }
    return Date.now() - this.noLinkSince < CONNECT_TIMEOUT ? 'none' : 'fallback';
  }

  private tickTransport() {
    if (!this.running) return;
    const tp = this.computeTransport();
    if (store().transport !== tp) useApp.setState({ transport: tp });
    if (tp !== this.lastTp) {
      const prev = this.lastTp;
      this.lastTp = tp;
      this.me.tp = tp;
      store().log(`وضعیت انتقال داده: ${tp === 'p2p' ? 'P2P مستقیم' : tp === 'fallback' ? 'حالت پشتیبان (سیگنالینگ)' : 'در حال اتصال P2P'}`);
      this.sig?.publishPresence(this.me);
      if (tp === 'fallback' && prev === 'p2p') this.fbSynced = false;
      this.pushMe();
    }
    // initial snapshot via the fallback path for peers without a P2P parent
    if (!this.isTeacher && tp !== 'p2p' && !this.fbSynced && this.presence.has(this.teacherId) && Date.now() - this.fbSyncReqAt > 4000) {
      if (tp === 'fallback' || !hasWebRTC() || Date.now() - this.startedAt > 2500) this.requestFallbackSync();
    }
  }

  private onLocal(link: Link, msg: Msg, payload?: ArrayBuffer) {
    switch (msg.t) {
      case '_hb':
        this.sendLocal(link, '_hback', msg.d);
        break;
      case '_hback': {
        const rtt = Date.now() - (msg.d as number);
        link.rtt = link.rtt ? link.rtt * 0.6 + rtt * 0.4 : rtt;
        if (link === this.up) this.me.rtt = Math.round(link.rtt);
        break;
      }
      case '_sync-req':
        this.sendLocal(link, '_sync-res', this.snapshot());
        break;
      case '_sync-res':
        this.applySnapshot(msg.d);
        break;
      case '_probe':
        if (msg.d?.last) this.sendLocal(link, '_probe-done', { bytes: msg.d.total, t0: msg.d.t0 });
        void payload;
        break;
      case '_probe-done': {
        const dt = Math.max(30, Date.now() - msg.d.t0);
        const kbps = (msg.d.bytes * 8) / dt;
        this.me.upKbps = Math.round(this.me.upKbps * 0.5 + Math.min(40000, kbps * 3) * 0.5);
        this.updateScore();
        break;
      }
    }
  }

  private sendProbe(link: Link) {
    const now = Date.now();
    if (now - this.probeSent < 30000) return;
    this.probeSent = now;
    const blob = new Uint8Array(32 * 1024);
    const total = 8 * blob.length;
    for (let i = 0; i < 8; i++) {
      const h: Msg = { id: '', from: this.me.id, t: '_probe', ts: now, d: { last: i === 7, total, t0: now } };
      link.send(encodeBin(h, blob));
    }
  }

  /* ============================ message delivery ============================ */
  private deliver(msg: Msg, payload?: ArrayBuffer) {
    const s = store();
    const fromTeacher = msg.from === this.teacherId;
    switch (msg.t) {
      case 'hello':
        if (this.isTeacher && msg.from !== this.me.id) this.onHello(msg.d as PeerInfo);
        break;
      case 'roster':
        if (fromTeacher && !this.isTeacher) this.onRoster(msg.d);
        break;
      case 'cls':
        if (fromTeacher && !this.isTeacher) this.setClsFromRemote(msg.d as ClassState);
        break;
      case 'chat':
        this.onChat(msg);
        break;
      case 'chunk':
        if (payload) this.onChunk(msg, payload);
        break;
      case 'chat-react': {
        const { mid, emoji } = msg.d as { mid: string; emoji: string };
        useApp.setState({
          chat: s.chat.map((m) => {
            if (m.id !== mid) return m;
            const cur = m.reactions[emoji] ?? [];
            const next = cur.includes(msg.from) ? cur.filter((x) => x !== msg.from) : [...cur, msg.from];
            const reactions = { ...m.reactions, [emoji]: next };
            if (!next.length) delete reactions[emoji];
            return { ...m, reactions };
          }),
        });
        break;
      }
      case 'chat-del':
        useApp.setState({
          chat: s.chat.map((m) => (m.id === msg.d.mid && (fromTeacher || m.from === msg.from) ? { ...m, deleted: true, text: '', file: undefined } : m)),
        });
        break;
      case 'chat-pin':
        if (fromTeacher) useApp.setState({ pinnedId: msg.d.mid });
        break;
      case 'wb': {
        const op = msg.d as WbOp;
        useApp.setState({ wb: applyWbOp(s.wb, op, msg.from, s.cls) });
        break;
      }
      case 'laser':
        if (canWrite(s.cls, msg.from)) this.onLaser?.(msg.d, msg.from);
        break;
      case 'hand':
        if (this.isTeacher) this.onHand(msg.from, !!msg.d.up);
        break;
      case 'att-ping':
        if (fromTeacher && !this.isTeacher) useApp.setState({ attPing: { pid: msg.d.pid, deadline: msg.d.deadline, answered: false } });
        break;
      case 'att-ack':
        if (this.isTeacher) this.onAck(msg.from, msg.d.pid);
        break;
      case 'kick':
        if (fromTeacher && msg.d.target === this.me.id) this.denied('kicked');
        break;
    }
  }

  /* ============================ snapshot sync ============================ */
  private snapshot() {
    const s = store();
    return {
      cls: s.cls,
      chat: s.chat.slice(-200).map((m) => (m.file ? { ...m, file: { ...m.file, url: undefined, state: 'missed' as const, progress: 0 } } : m)),
      pinnedId: s.pinnedId,
      wb: s.wb,
      map: s.map,
    };
  }

  private applySnapshot(d: ReturnType<ClassEngine['snapshot']>) {
    const s = store();
    if (!d) return;
    if (d.cls && d.cls.rev >= s.cls.rev) this.setClsFromRemote(d.cls);
    const have = new Set(s.chat.map((m) => m.id));
    const merged = [...d.chat.filter((m) => !have.has(m.id)), ...s.chat].sort((a, b) => a.ts - b.ts);
    useApp.setState({ chat: merged, pinnedId: d.pinnedId ?? s.pinnedId, wb: mergeWb(s.wb, d.wb) });
    if (d.map) this.applyMap(d.map);
  }

  /* ============================ hello / roster / tree (teacher) ============================ */
  private tickHello() {
    if (!this.running) return;
    this.sig?.publishPresence(this.me);
    if (!this.isTeacher) this.broadcast('hello', this.me);
  }

  private announce(force = false) {
    const a = this.lastAnnounce;
    const changed =
      force || Math.abs(a.score - this.me.score) >= 5 || a.share !== this.me.share || a.focused !== this.me.focused;
    if (!changed) return;
    this.lastAnnounce = { score: this.me.score, share: this.me.share, focused: this.me.focused };
    this.sig?.publishPresence(this.me);
    if (!this.isTeacher) this.broadcast('hello', this.me);
  }

  private onHello(info: PeerInfo) {
    if (!info || info.id === this.me.id) return;
    const prev = this.roster.get(info.id);
    if (!this.presence.has(info.id) && !prev) return; // only admitted peers
    const eligChanged = !prev || NodeScorer.eligible(prev) !== NodeScorer.eligible(info) || prev.parent !== info.parent;
    this.roster.set(info.id, { ...info, lastSeen: Date.now() });
    if (eligChanged) this.dirtyTree = true;
  }

  private teacherSees(id: string, info: PeerInfo, isNew: boolean) {
    const cls = store().cls;
    if (info.isTeacher) return;
    const att = store().attendance;
    if (cls.banned.includes(id) || (cls.locked && !att[id])) {
      this.sig?.sendSignal(id, { k: 'deny', reason: cls.banned.includes(id) ? 'kicked' : 'locked' });
      return;
    }
    const prev = this.roster.get(id);
    this.roster.set(id, { ...info, ...(prev ? { parent: prev.parent, rtt: prev.rtt, upKbps: prev.upKbps } : {}), lastSeen: Date.now() });
    if (isNew) {
      this.attJoin(info);
      this.dirtyTree = true;
      store().log(`${info.name} وارد کلاس شد`);
    }
  }

  private recomputeTree(force = false) {
    const k = store().cls.k;
    // peers without WebRTC live only on the fallback path and never take a tree slot
    const peers = [...this.roster.values()].filter((p) => this.presence.has(p.id) && p.rtc !== false);
    this.mapRev++;
    const next = buildTree(this.me.id, peers, k, this.currentMap, this.mapRev);
    if (!force && treeEquals(this.currentMap, next)) return false;
    this.currentMap = next;
    useApp.setState({ map: next });
    this.sig?.publishMap(next);
    return true;
  }

  private tickTeacher() {
    const now = Date.now();
    const dt = now - this.lastTick;
    this.lastTick = now;
    // attendance accumulation
    const att = { ...store().attendance };
    let attChanged = false;
    this.roster.forEach((p, id) => {
      const r = att[id];
      if (r && r.online) {
        att[id] = { ...r, connectedMs: r.connectedMs + dt, activeMs: r.activeMs + (p.focused ? dt : 0) };
        attChanged = true;
      }
    });
    if (attChanged) useApp.setState({ attendance: att });
    const changed = this.dirtyTree ? this.recomputeTree() : false;
    this.dirtyTree = false;
    if (changed || now - this.lastRosterAt > 3000) this.publishRoster();
    if (Math.floor(now / 1000) % 15 === 0) this.saveAtt();
  }

  private publishRoster() {
    this.lastRosterAt = Date.now();
    const peers: Record<string, PeerInfo> = { [this.me.id]: { ...this.me } };
    this.roster.forEach((p, id) => {
      const { lastSeen, ...info } = p;
      void lastSeen;
      peers[id] = info;
    });
    useApp.setState({ peers });
    const map = this.currentMap;
    if (map) this.broadcast('roster', { peers: Object.values(peers), map });
    if (Math.random() < 0.3) this.broadcast('cls', store().cls);
  }

  private onRoster(d: { peers: PeerInfo[]; map: TreeMap }) {
    this.lastRosterAt = Date.now();
    const peers: Record<string, PeerInfo> = {};
    d.peers.forEach((p) => (peers[p.id] = p));
    peers[this.me.id] = { ...this.me };
    useApp.setState({ peers, teacherOnline: true });
    this.applyMap(d.map);
  }

  /* ============================ class state ============================ */
  updateCls(patch: Partial<ClassState>) {
    if (!this.isTeacher) return;
    const old = store().cls;
    const cls: ClassState = { ...old, ...patch, rev: old.rev + 1 };
    useApp.setState({ cls });
    this.broadcast('cls', cls);
    this.afterCls(old, cls);
    if (patch.k !== undefined && patch.k !== old.k) this.dirtyTree = true;
  }

  private setClsFromRemote(c: ClassState) {
    const old = store().cls;
    if (c.rev < old.rev) return;
    useApp.setState({ cls: c });
    this.afterCls(old, c);
  }

  private afterCls(old: ClassState, cls: ClassState) {
    if (old.quality !== cls.quality) {
      void media.applyQuality(cls.quality).then(() => this.applySenderParams());
      this.applySenderParams();
    }
    if (cls.banned.includes(this.me.id) && !this.isTeacher) return this.denied('kicked');
    if (cls.ended && !old.ended && !this.isTeacher) store().toast('معلم کلاس را به پایان رساند.', 'info');
    if (cls.layout !== old.layout || cls.camOn !== old.camOn || cls.screenOn !== old.screenOn) {
      useApp.setState((s) => ({ mediaVersion: s.mediaVersion + 1 }));
    }
    if (!old.hands.some((h) => h.id === this.me.id) && cls.hands.some((h) => h.id === this.me.id)) {
      /* own hand registered */
    }
    // voice permissions
    if (this.isTeacher) {
      this.voiceIn.forEach((v, id) => {
        if (!cls.speakers.includes(id)) {
          v.pc.close();
          this.voiceIn.delete(id);
          media.removeStudent(id);
        }
      });
    } else {
      const should = cls.speakers.includes(this.me.id);
      if (should && !this.voice) {
        store().toast('معلم اجازه صحبت به شما داد 🎤', 'ok');
        void this.startVoice();
      }
      if (!should && this.voice) {
        this.stopVoice();
        store().toast('اجازه میکروفون شما پایان یافت', 'info');
      }
    }
  }

  private onHand(from: string, up: boolean) {
    const cls = store().cls;
    const has = cls.hands.some((h) => h.id === from);
    if (up && !has && !cls.speakers.includes(from)) this.updateCls({ hands: [...cls.hands, { id: from, ts: Date.now() }] });
    if (!up && has) this.updateCls({ hands: cls.hands.filter((h) => h.id !== from) });
  }

  raiseHand(up: boolean) {
    if (this.isTeacher) return;
    this.broadcast('hand', { up });
    const cls = store().cls;
    // optimistic local update (authoritative state arrives from teacher)
    useApp.setState({
      cls: {
        ...cls,
        hands: up ? [...cls.hands.filter((h) => h.id !== this.me.id), { id: this.me.id, ts: Date.now() }] : cls.hands.filter((h) => h.id !== this.me.id),
      },
    });
  }

  grantMic(id: string, on: boolean) {
    const cls = store().cls;
    let sp = cls.speakers.filter((x) => x !== id);
    if (on) {
      if (sp.length >= 2) return store().toast('حداکثر ۲ دانش‌آموز هم‌زمان می‌توانند صحبت کنند.', 'err');
      sp = [...sp, id];
    }
    this.updateCls({ speakers: sp, hands: cls.hands.filter((h) => h.id !== id) });
  }
  muteAll() {
    this.updateCls({ speakers: [], hands: [] });
    store().toast('همه بی‌صدا شدند', 'ok');
  }
  grantWb(id: string, on: boolean) {
    const cls = store().cls;
    const w = cls.wbWriters.filter((x) => x !== id);
    if (on) w.push(id);
    this.updateCls({ wbWriters: w, wbMode: cls.wbMode === 'teacher' && on ? 'selected' : cls.wbMode });
  }
  kick(id: string) {
    const cls = store().cls;
    this.updateCls({ banned: [...cls.banned, id], speakers: cls.speakers.filter((x) => x !== id), hands: cls.hands.filter((h) => h.id !== id) });
    this.broadcast('kick', { target: id });
    this.sig?.sendSignal(id, { k: 'deny', reason: 'kicked' });
    const l = this.downs.get(id);
    if (l) setTimeout(() => this.closeLink(l), 800);
  }
  endClass() {
    this.updateCls({ ended: true });
    setTimeout(() => this.leave(true), 900);
  }

  /* ============================ attendance (teacher) ============================ */
  private attKey = '';
  private loadAtt(code: string): Record<string, AttRec> {
    this.attKey = `avaclass:att:${code}`;
    try {
      const raw = localStorage.getItem(this.attKey);
      if (raw) {
        const o = JSON.parse(raw) as Record<string, AttRec>;
        Object.values(o).forEach((r) => (r.online = false));
        return o;
      }
    } catch {
      /* ignore */
    }
    return {};
  }
  private saveAtt() {
    try {
      if (this.attKey) localStorage.setItem(this.attKey, JSON.stringify(store().attendance));
    } catch {
      /* ignore */
    }
  }
  private attJoin(info: PeerInfo) {
    const att = { ...store().attendance };
    const r = att[info.id];
    const now = Date.now();
    att[info.id] = r
      ? { ...r, name: info.name, os: info.os, sessions: r.sessions + 1, disconnects: r.disconnects + (r.lastOut ? 1 : 0), online: true }
      : { id: info.id, name: info.name, os: info.os, firstIn: now, lastOut: null, sessions: 1, disconnects: 0, connectedMs: 0, activeMs: 0, pingsSent: 0, pingsOk: 0, online: true };
    useApp.setState({ attendance: att });
  }
  private attLeave(id: string) {
    const att = { ...store().attendance };
    if (att[id]) {
      att[id] = { ...att[id], online: false, lastOut: Date.now() };
      useApp.setState({ attendance: att });
      store().log(`${att[id].name} از کلاس خارج شد`);
    }
  }
  sendAttPing(seconds: number) {
    if (!this.isTeacher) return;
    const pid = uid(6);
    const deadline = Date.now() + seconds * 1000;
    const att = { ...store().attendance };
    let total = 0;
    Object.keys(att).forEach((id) => {
      if (att[id].online) {
        att[id] = { ...att[id], pingsSent: att[id].pingsSent + 1 };
        total++;
      }
    });
    useApp.setState({ attendance: att, pingStat: { pid, total, ok: 0, deadline } });
    this.broadcast('att-ping', { pid, deadline });
  }
  private onAck(from: string, pid: string) {
    const ps = store().pingStat;
    if (!ps || ps.pid !== pid || Date.now() > ps.deadline + 2500) return;
    const key = pid + from;
    if (this.pingAcks.has(key)) return;
    this.pingAcks.add(key);
    const att = { ...store().attendance };
    if (att[from]) att[from] = { ...att[from], pingsOk: att[from].pingsOk + 1 };
    useApp.setState({ attendance: att, pingStat: { ...ps, ok: ps.ok + 1 } });
  }
  ackAttPing() {
    const p = store().attPing;
    if (!p || p.answered || Date.now() > p.deadline) return;
    this.broadcast('att-ack', { pid: p.pid });
    useApp.setState({ attPing: { ...p, answered: true } });
    setTimeout(() => useApp.setState({ attPing: null }), 900);
  }

  /* ============================ chat & files ============================ */
  sendChat(text: string, opts: { replyTo?: string; to?: string } = {}) {
    const s = store();
    if (!text.trim()) return;
    if (!this.isTeacher && !s.cls.chatOpen) return s.toast('گفتگوی کلاس توسط معلم بسته شده است.', 'err');
    const m: ChatMsg = {
      id: uid(12),
      from: this.me.id,
      name: this.me.name,
      ts: Date.now(),
      text: text.trim().slice(0, 2000),
      to: opts.to,
      replyTo: opts.replyTo,
      reactions: {},
    };
    useApp.setState({ chat: [...s.chat, m] });
    this.broadcast('chat', m, opts.to);
  }

  private onChat(msg: Msg) {
    const s = store();
    const m = msg.d as ChatMsg;
    if (msg.from === this.me.id) return;
    if (msg.to && msg.to !== this.me.id) return;
    if (!s.cls.chatOpen && msg.from !== this.teacherId) return;
    if (s.chat.some((x) => x.id === m.id)) return;
    const incoming: ChatMsg = m.file ? { ...m, file: { ...m.file, state: 'receiving', progress: 0, url: undefined } } : m;
    if (incoming.file) {
      this.incoming.set(incoming.file.fid, { parts: new Array(incoming.file.chunks), got: 0, meta: incoming, to: msg.to, last: Date.now() });
    }
    const showing = s.tab === 'chat' || (s.sideTab === 'chat' && window.matchMedia('(min-width:1024px)').matches);
    useApp.setState({ chat: [...s.chat, incoming], unread: showing ? 0 : s.unread + 1 });
  }

  react(mid: string, emoji: string) {
    this.broadcast('chat-react', { mid, emoji });
    this.deliver({ id: '', from: this.me.id, t: 'chat-react', ts: Date.now(), d: { mid, emoji } });
  }
  deleteChat(mid: string) {
    this.broadcast('chat-del', { mid });
    this.deliver({ id: '', from: this.me.id, t: 'chat-del', ts: Date.now(), d: { mid } });
  }
  pinChat(mid: string | null) {
    if (!this.isTeacher) return;
    useApp.setState({ pinnedId: mid });
    this.broadcast('chat-pin', { mid });
  }

  async sendFile(file: File, to?: string) {
    const s = store();
    if (!this.isTeacher && !s.cls.chatOpen) return s.toast('گفتگوی کلاس بسته است.', 'err');
    if (file.size > 64 * 1024 * 1024) return s.toast('حداکثر حجم فایل ۶۴ مگابایت است.', 'err');
    const p2pOpen = this.openLinks().length > 0;
    const viaFallback = this.needFallback();
    if (viaFallback && file.size > FB_FILE_MAX) {
      if (!p2pOpen) {
        return s.toast('ارسال فایل بزرگ‌تر از ۱ مگابایت نیازمند اتصال مستقیم P2P یا تنظیم سرور TURN است. اتصال P2P هنوز برقرار نیست.', 'err');
      }
      s.toast('فایل بزرگ فقط برای کاربرانِ دارای اتصال مستقیم P2P ارسال می‌شود؛ کاربران حالت پشتیبان آن را دریافت نمی‌کنند (نیازمند P2P یا TURN).', 'info');
    }
    const fbFile = viaFallback && file.size <= FB_FILE_MAX;
    const buf = await file.arrayBuffer();
    const sha = await sha256Hex(buf);
    const fid = uid(10);
    const chunkSize = p2pOpen && !fbFile ? CHUNK : FB_CHUNK;
    const chunks = Math.max(1, Math.ceil(buf.byteLength / chunkSize));
    const meta: ChatMsg = {
      id: uid(12),
      from: this.me.id,
      name: this.me.name,
      ts: Date.now(),
      text: '',
      to,
      reactions: {},
      file: { fid, name: file.name, size: file.size, mime: file.type || 'application/octet-stream', sha, chunks, state: 'sending', progress: 0 },
    };
    const url = URL.createObjectURL(file);
    const patch = (p: Partial<NonNullable<ChatMsg['file']>>) =>
      useApp.setState({ chat: store().chat.map((m) => (m.id === meta.id && m.file ? { ...m, file: { ...m.file, ...p } } : m)) });
    useApp.setState({ chat: [...store().chat, { ...meta, file: { ...meta.file!, url } }] });
    this.broadcast('chat', meta, to);
    const u8 = new Uint8Array(buf);
    for (let i = 0; i < chunks; i++) {
      while (this.openLinks().some((l) => l.buffered > 2 * 1024 * 1024)) await new Promise((r) => setTimeout(r, 15));
      const part = u8.subarray(i * chunkSize, (i + 1) * chunkSize);
      if (p2pOpen) this.broadcastBin('chunk', `${fid}:${i}`, { fid, i, to }, part, to);
      if (fbFile) {
        // base64 chunks over the signaling fallback (same id => receivers dedupe against the P2P copy)
        this.seen.set(`${fid}:${i}`, Date.now());
        this.sendFallback(JSON.stringify({ id: `${fid}:${i}`, from: this.me.id, t: 'chunk-b64', to, d: { fid, i, to, b: b64enc(part) }, ts: Date.now() } satisfies Msg));
        await new Promise((r) => setTimeout(r, 40));
      }
      if (i % 8 === 0) {
        patch({ progress: (i + 1) / chunks });
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    patch({ progress: 1, state: 'done' });
  }

  private async onChunk(msg: Msg, payload: ArrayBuffer) {
    const { fid, i } = msg.d as { fid: string; i: number };
    const inc = this.incoming.get(fid);
    if (!inc || inc.parts[i]) return;
    inc.parts[i] = payload;
    inc.got++;
    inc.last = Date.now();
    const file = inc.meta.file!;
    const setFile = (p: Partial<typeof file>) =>
      useApp.setState({ chat: store().chat.map((m) => (m.id === inc.meta.id && m.file ? { ...m, file: { ...m.file, ...p } } : m)) });
    if (inc.got < file.chunks) {
      if (inc.got % 6 === 0) setFile({ progress: inc.got / file.chunks });
      return;
    }
    this.incoming.delete(fid);
    const blob = new Blob(inc.parts, { type: file.mime });
    const sha = await sha256Hex(await blob.arrayBuffer());
    if (sha !== file.sha) setFile({ state: 'failed', progress: 1 });
    else setFile({ state: 'done', progress: 1, url: URL.createObjectURL(blob) });
  }

  /* ============================ whiteboard ============================ */
  wbSend(op: WbOp) {
    const s = store();
    if (isPageOp(op) && !this.isTeacher) return;
    if ((op.op === 'put' || op.op === 'seg') && !canWrite(s.cls, this.me.id)) return;
    useApp.setState({ wb: applyWbOp(s.wb, op, this.me.id, s.cls) });
    this.broadcast('wb', op);
  }
  laser(x: number, y: number, color: string) {
    const s = store();
    if (!canWrite(s.cls, this.me.id)) return;
    this.broadcast('laser', { x, y, page: s.wb.current, color, name: this.me.name });
  }

  /* ============================ media distribution ============================ */
  private slotTrack(i: 0 | 1 | 2): MediaStreamTrack | null {
    if (this.isTeacher) return media.getTrack(i);
    const t = this.up?.pc.getTransceivers()[i];
    return t?.receiver.track ?? null;
  }

  private buildRemoteStreams() {
    const up = this.up;
    if (!up) return;
    const tr = up.pc.getTransceivers();
    this.remote = {
      audio: tr[0] ? new MediaStream([tr[0].receiver.track]) : undefined,
      cam: tr[1] ? new MediaStream([tr[1].receiver.track]) : undefined,
      screen: tr[2] ? new MediaStream([tr[2].receiver.track]) : undefined,
    };
    useApp.setState((s) => ({ mediaVersion: s.mediaVersion + 1 }));
    this.refreshDownlinks();
  }

  getStream(kind: 'audio' | 'cam' | 'screen'): MediaStream | null {
    if (this.isTeacher) return kind === 'audio' ? null : media.getStream(kind);
    return this.remote[kind] ?? null;
  }

  refreshDownlinks() {
    this.downs.forEach((l) => {
      l.pc.getTransceivers().slice(0, 3).forEach((t, i) => {
        if (t.sender) t.sender.replaceTrack(this.slotTrack(i as 0 | 1 | 2)).catch((e) => this.logErr('replaceTrack', e));
      });
    });
    this.applySenderParams();
  }

  private applySenderParams() {
    const q = QUALITY[store().cls.quality];
    this.downs.forEach((l) => {
      l.pc.getTransceivers().slice(1, 3).forEach((t) => {
        try {
          const p = t.sender.getParameters();
          if (!p.encodings || !p.encodings.length) p.encodings = [{}];
          p.encodings[0].maxBitrate = q.bitrate;
          t.sender.setParameters(p).catch(() => undefined);
        } catch {
          /* ignore */
        }
      });
    });
  }

  private onMediaChange() {
    if (!this.isTeacher) return;
    this.refreshDownlinks();
    const cls = store().cls;
    const camOn = !!media.camStream;
    const screenOn = !!media.screenStream;
    if (cls.camOn !== camOn || cls.screenOn !== screenOn) this.updateCls({ camOn, screenOn });
    else useApp.setState((s) => ({ mediaVersion: s.mediaVersion + 1 }));
  }

  /* ============================ student voice (back-channel) ============================ */
  private async startVoice() {
    if (this.voice || this.isTeacher || !this.sig || !this.teacherId) return;
    if (!hasWebRTC()) {
      this.logRtcMissing();
      store().toast('این دستگاه از WebRTC پشتیبانی نمی‌کند؛ برای صحبت از نسخه وب در Chrome استفاده کنید.', 'err');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!store().cls.speakers.includes(this.me.id)) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const pc = this.makePc();
      const track = stream.getAudioTracks()[0];
      const sender = pc.addTrack(track, stream);
      try {
        const p = sender.getParameters();
        p.encodings = [{ maxBitrate: 32000 }];
        await sender.setParameters(p);
      } catch {
        /* optional */
      }
      const v: VoiceOut = { pc, remoteSet: false, pendingIce: [], lid: uid(8), stream };
      this.voice = v;
      pc.onicecandidate = (ev) => {
        if (ev.candidate) this.sig?.sendSignal(this.teacherId, { k: 'ice', kind: 'voice', lid: v.lid, cand: ev.candidate.toJSON() });
      };
      pc.onconnectionstatechange = () => {
        if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.voice === v) {
          this.stopVoice();
          if (store().cls.speakers.includes(this.me.id)) {
            this.voiceRetry = setTimeout(() => void this.startVoice(), 2000);
          }
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sig.sendSignal(this.teacherId, { k: 'offer', kind: 'voice', lid: v.lid, sdp: offer.sdp });
    } catch (e) {
      this.logErr('شروع میکروفون/اتصال صدا', e);
      store().toast('دسترسی به میکروفون ممکن نشد.', 'err');
    }
  }

  stopVoice() {
    if (this.voiceRetry) clearTimeout(this.voiceRetry);
    const v = this.voice;
    this.voice = null;
    if (v) {
      v.stream.getTracks().forEach((t) => t.stop());
      try {
        v.pc.close();
      } catch {
        /* ignore */
      }
    }
  }

  private async onVoiceSignal(from: string, p: any) {
    if (this.isTeacher) {
      if (p.k === 'offer') {
        if (!hasWebRTC()) {
          this.logRtcMissing();
          this.sig?.sendSignal(from, { k: 'reject', kind: 'voice', lid: p.lid });
          return;
        }
        if (!store().cls.speakers.includes(from)) {
          this.sig?.sendSignal(from, { k: 'reject', kind: 'voice', lid: p.lid });
          return;
        }
        this.voiceIn.get(from)?.pc.close();
        const pc = this.makePc();
        const v: VoiceIn = { pc, remoteSet: false, pendingIce: [], lid: p.lid };
        this.voiceIn.set(from, v);
        pc.ontrack = (e) => media.addStudent(from, e.streams[0] ?? new MediaStream([e.track]));
        pc.onicecandidate = (ev) => {
          if (ev.candidate) this.sig?.sendSignal(from, { k: 'ice', kind: 'voice', lid: v.lid, cand: ev.candidate.toJSON() });
        };
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            media.removeStudent(from);
            if (this.voiceIn.get(from) === v) this.voiceIn.delete(from);
          }
        };
        await pc.setRemoteDescription({ type: 'offer', sdp: p.sdp });
        v.remoteSet = true;
        const ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        this.sig?.sendSignal(from, { k: 'answer', kind: 'voice', lid: v.lid, sdp: ans.sdp });
        for (const c of v.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
      } else if (p.k === 'ice') {
        const v = this.voiceIn.get(from);
        if (!v || v.lid !== p.lid) return;
        if (v.remoteSet) await v.pc.addIceCandidate(p.cand).catch(() => undefined);
        else v.pendingIce.push(p.cand);
      }
    } else {
      const v = this.voice;
      if (!v || v.lid !== p.lid) return;
      if (p.k === 'answer') {
        await v.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp });
        v.remoteSet = true;
        for (const c of v.pendingIce.splice(0)) await v.pc.addIceCandidate(c).catch(() => undefined);
      } else if (p.k === 'ice') {
        if (v.remoteSet) await v.pc.addIceCandidate(p.cand).catch(() => undefined);
        else v.pendingIce.push(p.cand);
      } else if (p.k === 'reject') this.stopVoice();
    }
  }

  /* ============================ periodic ticks ============================ */
  private tickHeartbeat() {
    if (!this.running) return;
    const now = Date.now();
    for (const l of [this.up, this.pendingUp, ...this.downs.values()]) {
      if (!l || l.closed) continue;
      if (l.open) {
        this.sendLocal(l, '_hb', now);
        if (now - l.lastRx > HB_TIMEOUT) this.failLink(l, 'heartbeat');
      }
    }
    this.pushMe();
  }

  private async tickHardware() {
    if (!this.running) return;
    const hw = await readHardware();
    Object.assign(this.me, {
      cpu: hw.cpu,
      cores: hw.cores,
      memFreeMb: hw.memFreeMb,
      onAc: hw.onAc,
      battery: hw.battery,
      focused: document.visibilityState === 'visible',
    });
    this.updateScore();
    this.announce();
  }

  setShare(share: 0 | 1 | 2) {
    this.me.share = share;
    this.updateScore();
    this.announce(true);
    if (share === 0) {
      [...this.downs.values()].forEach((l) => this.closeLink(l));
    }
  }

  private updateScore() {
    this.me.score = this.isTeacher ? 100 : NodeScorer.score(this.me);
    this.pushMe();
  }

  private pushMe() {
    const me = { ...this.me, parent: this.up?.peerId ?? (this.isTeacher ? null : this.me.parent) };
    const peers = { ...store().peers, [me.id]: me };
    useApp.setState({ me, peers });
  }

  private async tickStats() {
    if (!this.running) return;
    let rx = 0, tx = 0, lost = 0, recv = 0;
    const links = this.openLinks();
    for (const l of links) {
      try {
        const rep = await l.pc.getStats();
        let lRx = 0, lTx = 0, lLost = 0, lRecv = 0;
        rep.forEach((r: any) => {
          if (r.type === 'inbound-rtp') {
            lRx += r.bytesReceived ?? 0;
            lLost += r.packetsLost ?? 0;
            lRecv += r.packetsReceived ?? 0;
          } else if (r.type === 'outbound-rtp') lTx += r.bytesSent ?? 0;
          else if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime && l === this.up) {
            l.rtt = l.rtt ? l.rtt * 0.5 + r.currentRoundTripTime * 500 : r.currentRoundTripTime * 1000;
            this.me.rtt = Math.round(l.rtt);
          }
        });
        rx += Math.max(0, lRx - l.prevRx);
        tx += Math.max(0, lTx - l.prevTx);
        lost += Math.max(0, lLost - l.prevLost);
        recv += Math.max(0, lRecv - l.prevRecv);
        l.prevRx = lRx;
        l.prevTx = lTx;
        l.prevLost = lLost;
        l.prevRecv = lRecv;
      } catch {
        /* ignore */
      }
    }
    this.me.downKbps = Math.round((rx * 8) / 3000);
    this.me.txKbps = Math.round((tx * 8) / 3000);
    if (recv + lost > 20) this.me.loss = this.me.loss * 0.5 + (lost / (lost + recv)) * 0.5;
    this.updateScore();
  }

  private cleanup() {
    const now = Date.now();
    for (const [k, t] of this.seen) if (now - t > 90000) this.seen.delete(k);
    for (const [k, f] of this.dataFrags) if (now - f.ts > 60000) this.dataFrags.delete(k);
    for (const [fid, inc] of this.incoming) {
      if (now - inc.last > 60000) {
        this.incoming.delete(fid);
        useApp.setState({
          chat: store().chat.map((m) => (m.file?.fid === fid ? { ...m, file: { ...m.file, state: 'failed' } } : m)),
        });
      }
    }
  }
}

export const engine = new ClassEngine();
