import { create } from 'zustand';
import { NodeScorer } from './scorer';
import { buildTree } from './tree';
import type { OS, PeerInfo, Share, TreeMap } from './types';

export interface SimNode extends PeerInfo {
  dead?: boolean;
  healing?: boolean;
}
interface SimState {
  active: boolean;
  nodes: Record<string, SimNode>;
  map: TreeMap | null;
  log: { ts: number; text: string }[];
  lastHeal: { ms: number; from: string; to: string; count: number } | null;
  start(k: number): void;
  stop(): void;
  killSuper(): boolean;
}

const NAMES = [
  'آرین', 'سارا', 'محمد', 'نیلوفر', 'امیرحسین', 'مریم', 'پارسا', 'ملیکا', 'علیرضا', 'یاسمن',
  'کیان', 'هانیه', 'سینا', 'ریحانه', 'بهراد', 'الهه', 'مهدی', 'نگار', 'آرمین', 'پریسا',
  'سپهر', 'مینا', 'رضا', 'ترانه', 'کامران', 'شیما', 'دانیال',
];
const OS_POOL: OS[] = [
  'windows', 'windows', 'windows', 'windows', 'windows', 'windows', 'windows', 'windows', 'windows',
  'macos', 'macos', 'macos', 'macos', 'linux', 'linux', 'linux',
  'android', 'android', 'android', 'android', 'android', 'android', 'android', 'android', 'android', 'android', 'android',
];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

function makeNode(id: string, name: string, os: OS, share: Share, teacher = false): SimNode {
  const mobile = os === 'android';
  const n: SimNode = {
    id,
    name,
    os,
    isTeacher: teacher,
    share,
    score: 0,
    cpu: rnd(8, mobile ? 70 : 55),
    cores: mobile ? [4, 6, 8][Math.floor(rnd(0, 3))] : [4, 6, 8, 12, 16][Math.floor(rnd(0, 5))],
    memFreeMb: mobile ? rnd(800, 3000) : rnd(2000, 12000),
    onAc: mobile ? Math.random() < 0.25 : Math.random() < 0.7,
    battery: mobile ? Math.round(rnd(20, 95)) : Math.random() < 0.4 ? Math.round(rnd(30, 100)) : null,
    upKbps: mobile ? rnd(800, 5000) : rnd(2500, 22000),
    downKbps: 0,
    txKbps: 0,
    rtt: rnd(18, 140),
    loss: rnd(0, 0.025),
    focused: true,
    parent: null,
    joinedAt: Date.now() - rnd(0, 600000),
    native: !mobile,
    sim: true,
  };
  n.score = teacher ? 100 : NodeScorer.score(n);
  return n;
}

let timer: ReturnType<typeof setInterval> | null = null;
const ROOT = 'sim-teacher';

export const useSim = create<SimState>()((set, get) => ({
  active: false,
  nodes: {},
  map: null,
  log: [],
  lastHeal: null,
  start(k) {
    get().stop();
    const nodes: Record<string, SimNode> = {};
    nodes[ROOT] = makeNode(ROOT, 'معلم (شما)', 'windows', 2, true);
    NAMES.forEach((name, i) => {
      const os = OS_POOL[i];
      const share: Share = os === 'android' ? (Math.random() < 0.2 ? 1 : 0) : ((Math.random() < 0.35 ? 2 : Math.random() < 0.85 ? 1 : 0) as Share);
      const id = `sim-${i}`;
      nodes[id] = makeNode(id, name, os, share);
    });
    const map = buildTree(ROOT, Object.values(nodes), k, null, 1);
    Object.values(nodes).forEach((n) => (n.parent = map.nodes[n.id]?.p ?? null));
    set({
      active: true,
      nodes,
      map,
      log: [{ ts: Date.now(), text: `کلاس آزمایشی ۲۸ نفره ساخته شد (k=${k})` }],
      lastHeal: null,
    });
    let rev = 1;
    timer = setInterval(() => {
      const s = get();
      const next: Record<string, SimNode> = {};
      Object.values(s.nodes).forEach((n) => {
        if (n.dead || n.isTeacher) return void (next[n.id] = n);
        const m = { ...n };
        m.cpu = Math.min(95, Math.max(3, m.cpu + rnd(-6, 6)));
        m.rtt = Math.min(300, Math.max(10, m.rtt + rnd(-10, 10)));
        m.loss = Math.min(0.08, Math.max(0, m.loss + rnd(-0.004, 0.004)));
        m.score = NodeScorer.score(m);
        const kids = Object.values(s.nodes).filter((x) => !x.dead && s.map?.nodes[x.id]?.p === m.id).length;
        m.txKbps = Math.round(kids * rnd(900, 1500));
        m.downKbps = Math.round(rnd(900, 1600));
        next[m.id] = m;
      });
      const root = next[ROOT];
      const rootKids = Object.values(next).filter((x) => !x.dead && s.map?.nodes[x.id]?.p === ROOT).length;
      next[ROOT] = { ...root, txKbps: rootKids * 1500, downKbps: 0 };
      rev++;
      const map2 = buildTree(ROOT, Object.values(next).filter((n) => !n.dead), k, s.map, rev);
      set({ nodes: next, map: map2 });
    }, 1500);
  },
  stop() {
    if (timer) clearInterval(timer);
    timer = null;
    set({ active: false, nodes: {}, map: null, log: [], lastHeal: null });
  },
  killSuper() {
    const s = get();
    if (!s.map) return false;
    const supers = Object.values(s.nodes).filter(
      (n) => !n.dead && !n.isTeacher && s.map!.nodes[n.id]?.r === 'super',
    );
    if (!supers.length) return false;
    const victim = supers[Math.floor(Math.random() * supers.length)];
    const children = Object.values(s.nodes).filter((n) => !n.dead && s.map!.nodes[n.id]?.p === victim.id);
    const log = (text: string) => set({ log: [...get().log, { ts: Date.now(), text }].slice(-80) });
    set({
      nodes: {
        ...s.nodes,
        [victim.id]: { ...victim, dead: true },
        ...Object.fromEntries(children.map((c) => [c.id, { ...c, healing: true }])),
      },
    });
    log(`⚠️ گره واسط «${victim.name}» ناگهان قطع شد؛ ${children.length} زیرشاخه بدون والد ماندند`);
    const detect = Math.round(rnd(900, 1500));
    const connect = Math.round(rnd(450, 850));
    setTimeout(() => log(`تشخیص قطع از طریق LWT/Heartbeat پس از ${detect}ms`), detect);
    setTimeout(() => {
      const cur = get();
      if (!cur.map) return;
      const nodes = { ...cur.nodes };
      const standbys: string[] = [];
      children.forEach((c) => {
        const sb = cur.map!.nodes[c.id]?.s;
        const target = sb && nodes[sb] && !nodes[sb].dead ? sb : ROOT;
        standbys.push(nodes[target].name);
        nodes[c.id] = { ...nodes[c.id], healing: false, parent: target };
      });
      const alive = Object.values(nodes).filter((n) => !n.dead);
      const map = buildTree(ROOT, alive, cur.map.k, cur.map, cur.map.rev + 1);
      set({
        nodes,
        map,
        lastHeal: { ms: detect + connect, from: victim.name, to: [...new Set(standbys)].join('، '), count: children.length },
      });
      log(`✅ ${children.length} گره به والد رزرو (${[...new Set(standbys)].join('، ') || '—'}) متصل شدند — ${detect + connect}ms`);
    }, detect + connect);
    return true;
  },
}));
