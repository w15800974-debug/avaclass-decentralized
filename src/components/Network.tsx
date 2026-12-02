import { useMemo, useState } from 'react';
import { Activity, FlaskConical, GitBranch, Layers, Server, Skull, Timer, Users } from 'lucide-react';
import { useApp } from '../store';
import { useSim } from '../p2p/sim';
import { engine } from '../p2p/engine';
import { NodeScorer } from '../p2p/scorer';
import { Btn, Card, OsBadge, RoleBadge } from './ui';
import { cn } from '../utils/cn';
import { formatClock, toFa } from '../lib/util';
import type { PeerInfo, Role, TreeMap } from '../p2p/types';

type NNode = PeerInfo & { dead?: boolean; healing?: boolean };

function layoutTree(map: TreeMap) {
  const children: Record<string, string[]> = {};
  Object.entries(map.nodes).forEach(([id, n]) => {
    if (n.p) (children[n.p] ??= []).push(id);
  });
  const pos: Record<string, { x: number; y: number }> = {};
  const seen = new Set<string>();
  let leaf = 0;
  const rec = (id: string, depth: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    const ch = children[id] ?? [];
    if (!ch.length) {
      pos[id] = { x: leaf++, y: depth };
      return;
    }
    ch.forEach((c) => rec(c, depth + 1));
    const xs = ch.filter((c) => pos[c]).map((c) => pos[c].x);
    pos[id] = { x: xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : leaf++, y: depth };
  };
  rec(map.root, 0);
  return { pos, leaves: Math.max(leaf, 1), depth: Math.max(...Object.values(pos).map((p) => p.y), 0) };
}

const ROLE_FILL: Record<Role, string> = { root: '#8b5cf6', super: '#10b981', leaf: '#64748b' };

export default function NetworkView() {
  const real = useApp();
  const sim = useSim();
  const [sel, setSel] = useState<string | null>(null);
  const simOn = sim.active;
  const map = simOn ? sim.map : real.map;
  const nodes: Record<string, NNode> = simOn ? sim.nodes : real.peers;
  const logs = simOn ? sim.log : real.logs;
  const lastHeal = simOn ? sim.lastHeal : real.lastHeal;
  const myId = simOn ? 'sim-teacher' : real.me?.id;
  const isTeacher = real.session?.role === 'teacher';

  const lay = useMemo(() => (map ? layoutTree(map) : null), [map]);
  const X = (x: number) => 50 + x * 74;
  const Y = (y: number) => 46 + y * 108;

  const stats = useMemo(() => {
    if (!map) return null;
    const ids = Object.keys(map.nodes);
    return {
      total: ids.length,
      supers: ids.filter((i) => map.nodes[i].r === 'super').length,
      rootFan: ids.filter((i) => map.nodes[i].p === map.root).length,
      depth: lay?.depth ?? 0,
    };
  }, [map, lay]);

  const crash = () => {
    if (simOn) {
      if (!sim.killSuper()) real.toast('گره واسطی برای قطع کردن وجود ندارد', 'err');
    } else if (engine.downCount > 0) engine.simulateCrash();
    else real.toast('برای دیدن خودترمیمی، ابتدا «حالت آزمایشی کلاس ۲۸ نفره» را روشن کنید.', 'info');
  };

  const selected = sel ? nodes[sel] : null;
  const selMap = sel && map ? map.nodes[sel] : null;
  const me = real.me;
  const bd = me ? NodeScorer.breakdown(me) : null;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Btn variant={simOn ? 'primary' : 'soft'} onClick={() => (simOn ? sim.stop() : sim.start(real.cls.k))}>
          <FlaskConical className="h-4 w-4" /> {simOn ? 'خروج از حالت آزمایشی' : 'حالت آزمایشی کلاس ۲۸ نفره'}
        </Btn>
        <Btn variant="danger" onClick={crash}>
          <Skull className="h-4 w-4" /> شبیه‌سازی قطع ناگهانی گره واسط
        </Btn>
        {simOn && <span className="rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-xs text-amber-300">داده‌ها شبیه‌سازی‌شده‌اند؛ شبکه واقعی کلاس تغییری نمی‌کند.</span>}
        {!simOn && !isTeacher && <span className="text-xs text-mute">نمای درخت واقعی (نقشه ارسالی معلم)</span>}
      </div>

      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([
            ['تعداد گره‌ها', stats.total, Users],
            ['گره‌های واسط', stats.supers, Server],
            ['فرزندان مستقیم ریشه', `${stats.rootFan} / k=${map?.k}`, GitBranch],
            ['عمق درخت', stats.depth, Layers],
          ] as const).map(([label, v, Icon]) => (
            <div key={label} className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-3">
              <Icon className="h-5 w-5 text-brand" />
              <div>
                <div className="text-lg font-black leading-5">{typeof v === 'number' ? toFa(v) : v}</div>
                <div className="text-[11px] text-mute">{label}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {lastHeal && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
          <Timer className="h-4 w-4" />
          آخرین خودترمیمی: <b>{toFa(lastHeal.ms)} میلی‌ثانیه</b>
          {'count' in lastHeal && <span className="text-xs opacity-80">· {toFa(lastHeal.count)} گره به «{lastHeal.to}» منتقل شد</span>}
          {!('count' in lastHeal) && <span className="text-xs opacity-80">· از «{lastHeal.from}» به «{lastHeal.to}»</span>}
        </div>
      )}

      <Card title="گراف زنده درخت P2P" icon={<GitBranch className="h-4 w-4 text-brand" />} right={
        <div className="hidden items-center gap-3 text-[11px] text-mute sm:flex">
          {(['root', 'super', 'leaf'] as Role[]).map((r) => (
            <span key={r} className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full" style={{ background: ROLE_FILL[r] }} />{r === 'root' ? 'ریشه' : r === 'super' ? 'گره واسط' : 'گیرنده'}</span>
          ))}
          <span className="flex items-center gap-1"><i className="h-0 w-4 border-t-2 border-dashed border-amber-400" />والد رزرو</span>
        </div>
      }>
        {!map || !lay ? (
          <div className="py-12 text-center text-sm text-mute">
            هنوز نقشه‌ای از درخت دریافت نشده است. {isTeacher ? 'پس از ورود دانش‌آموزان، درخت اینجا ساخته می‌شود.' : 'منتظر معلم هستیم.'}
            <br />برای مشاهده بدون نیاز به دانش‌آموز، «حالت آزمایشی کلاس ۲۸ نفره» را روشن کنید.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <svg viewBox={`0 0 ${lay.leaves * 74 + 60} ${(lay.depth + 1) * 108 + 40}`} style={{ minWidth: Math.min(1000, lay.leaves * 56 + 60), direction: "ltr" }} className="w-full">
              {Object.entries(map.nodes).map(([id, n]) => {
                if (!n.p || !lay.pos[id] || !lay.pos[n.p]) return null;
                const a = lay.pos[n.p];
                const b = lay.pos[id];
                const d = nodes[id];
                const dead = d?.dead || nodes[n.p]?.dead;
                const x1 = X(a.x), y1 = Y(a.y) + 20, x2 = X(b.x), y2 = Y(b.y) - 20;
                return <path key={id} d={`M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`} fill="none" stroke={dead ? '#f43f5e' : d?.healing ? '#f59e0b' : 'currentColor'} strokeOpacity={dead ? 0.8 : 0.35} strokeWidth={dead ? 1.5 : 2} strokeDasharray={dead ? '4 4' : undefined} className="text-slate-400" />;
              })}
              {sel && selMap?.s && lay.pos[selMap.s] && lay.pos[sel] && (
                <path
                  d={`M${X(lay.pos[sel].x)},${Y(lay.pos[sel].y)} Q${(X(lay.pos[sel].x) + X(lay.pos[selMap.s].x)) / 2},${Y(lay.pos[sel].y) - 60} ${X(lay.pos[selMap.s].x)},${Y(lay.pos[selMap.s].y)}`}
                  fill="none" stroke="#f59e0b" strokeWidth={2.5} strokeDasharray="6 5"
                />
              )}
              {Object.entries(lay.pos).map(([id, p]) => {
                const n = nodes[id];
                const m = map.nodes[id];
                const fill = n?.dead ? '#f43f5e' : n?.healing ? '#f59e0b' : ROLE_FILL[m?.r ?? 'leaf'];
                return (
                  <g key={id} transform={`translate(${X(p.x)},${Y(p.y)})`} className="cursor-pointer" onClick={() => setSel(id === sel ? null : id)}>
                    {n?.healing && <circle r={26} fill="none" stroke="#f59e0b" strokeWidth={2} className="pulse-ring" />}
                    {id === myId && <circle r={25} fill="none" stroke="#38bdf8" strokeWidth={2} />}
                    {id === sel && <circle r={28} fill="none" stroke="#fff" strokeWidth={1.5} strokeOpacity={0.7} />}
                    <circle r={20} fill={fill} opacity={n?.dead ? 0.55 : 1} />
                    <text textAnchor="middle" dy="0.35em" fontSize={n?.dead ? 16 : 12} fontWeight={700} fill="#fff">{n?.dead ? '✕' : n ? n.score : '?'}</text>
                    <text textAnchor="middle" y={36} fontSize={11} fill="currentColor" className="fill-current text-ink" style={{ direction: 'rtl' }}>{(n?.name ?? id.slice(0, 5)).slice(0, 9)}</text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card title="جزئیات گره‌ها" icon={<Activity className="h-4 w-4 text-emerald-400" />}>
          <div className="max-h-[360px] overflow-auto">
            <table className="w-full min-w-[560px] text-right text-xs">
              <thead className="sticky top-0 bg-panel text-mute">
                <tr>{['نام', 'سیستم', 'نقش', 'امتیاز', 'آپلود', 'دانلود', 'پینگ'].map((h) => <th key={h} className="px-2 py-2 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {Object.values(nodes).filter((n) => map?.nodes[n.id]).sort((a, b) => (map!.nodes[a.id].d - map!.nodes[b.id].d) || b.score - a.score).map((n) => (
                  <tr key={n.id} onClick={() => setSel(n.id)} className={cn('cursor-pointer hover:bg-panel2/60', sel === n.id && 'bg-brand/10', n.dead && 'opacity-50')}>
                    <td className="px-2 py-1.5 font-medium">{n.name}</td>
                    <td className="px-2 py-1.5"><OsBadge os={n.os} /></td>
                    <td className="px-2 py-1.5"><RoleBadge role={n.isTeacher ? 'root' : map?.nodes[n.id]?.r} /></td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5"><div className="h-1.5 w-12 overflow-hidden rounded-full bg-line"><div className="h-full bg-brand" style={{ width: `${n.score}%` }} /></div>{toFa(n.score)}</div>
                    </td>
                    <td className="px-2 py-1.5 ltr">{toFa(Math.round(n.txKbps))} kbps</td>
                    <td className="px-2 py-1.5 ltr">{toFa(Math.round(n.downKbps))} kbps</td>
                    <td className="px-2 py-1.5 ltr">{toFa(Math.round(n.rtt))} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-4">
          {selected && selMap && (
            <Card title={`گره «${selected.name}»`}>
              <dl className="space-y-1.5 text-xs">
                {([
                  ['امتیاز', `${toFa(selected.score)} / ۱۰۰`],
                  ['نقش', selMap.r === 'root' ? 'ریشه' : selMap.r === 'super' ? 'گره واسط' : 'گیرنده'],
                  ['لایه', toFa(selMap.d)],
                  ['والد', selMap.p ? (nodes[selMap.p]?.name ?? '—') : '—'],
                  ['والد رزرو', selMap.s ? (nodes[selMap.s]?.name ?? '—') : '—'],
                  ['مشارکت', ['خاموش', 'متعادل', 'مشارکت بالا'][selected.share]],
                  ['ظرفیت آپلود', `${toFa(Math.round(selected.upKbps))} kbps`],
                  ['گم‌شدن بسته', `${toFa((selected.loss * 100).toFixed(1))}٪`],
                  ['پردازنده', `${toFa(Math.round(selected.cpu))}٪ (${toFa(selected.cores)} هسته)`],
                ] as const).map(([k, v]) => <div key={k} className="flex justify-between border-b border-line/50 pb-1"><dt className="text-mute">{k}</dt><dd>{v}</dd></div>)}
              </dl>
            </Card>
          )}
          {!simOn && bd && (
            <Card title="اجزای امتیاز دستگاه شما">
              <div className="space-y-1.5">
                {([
                  ['پلتفرم', bd.platform], ['پردازنده', bd.cpu], ['رم آزاد', bd.mem], ['برق/باتری', bd.power], ['سرعت آپلود', bd.upload], ['پینگ', bd.rtt], ['گم‌شدن بسته', bd.loss], ['رضایت کاربر', bd.consent],
                ] as const).map(([k, v]) => (
                  <div key={k} className="flex items-center gap-2 text-xs"><span className="w-20 text-mute">{k}</span><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line"><div className="h-full bg-emerald-400" style={{ width: `${v * 100}%` }} /></div></div>
                ))}
              </div>
            </Card>
          )}
          <Card title="گزارش رویدادهای شبکه">
            <ul className="max-h-60 space-y-1 overflow-y-auto text-[11px] leading-6">
              {logs.length === 0 && <li className="text-mute">رویدادی ثبت نشده است.</li>}
              {[...logs].reverse().map((l, i) => (
                <li key={i} className="flex gap-2"><span className="ltr shrink-0 font-mono text-mute">{formatClock(l.ts)}</span><span>{l.text}</span></li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
