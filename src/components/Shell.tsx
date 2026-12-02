import { useEffect, useState } from 'react';
import {
  BarChart3, ClipboardCheck, Copy, LogOut, MessageSquare, MoreHorizontal, Moon, Network as NetIcon, PenTool, Presentation, Settings as SettingsIcon, Sun, Users, Wifi, WifiOff, X, Loader2, Radio, ShieldCheck, Info,
} from 'lucide-react';
import { useApp, type TabKey } from '../store';
import { engine } from '../p2p/engine';
import { Btn, OsBadge } from './ui';
import { cn } from '../utils/cn';
import { toFa } from '../lib/util';
import { hasWebRTC } from '../lib/platform';
import Stage from './Stage';
import Whiteboard from './Whiteboard';
import Chat from './Chat';
import People from './People';
import NetworkView from './Network';
import Attendance from './Attendance';
import SettingsPanel from './Settings';

function useIsDesktop() {
  const [d, setD] = useState(() => window.matchMedia('(min-width:1024px)').matches);
  useEffect(() => {
    const m = window.matchMedia('(min-width:1024px)');
    const fn = () => setD(m.matches);
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, []);
  return d;
}

const MAIN_TABS: { k: TabKey; label: string; icon: typeof Presentation }[] = [
  { k: 'stage', label: 'کلاس', icon: Presentation },
  { k: 'board', label: 'تخته', icon: PenTool },
  { k: 'network', label: 'شبکه و توپولوژی', icon: NetIcon },
  { k: 'attendance', label: 'حضور و غیاب', icon: ClipboardCheck },
  { k: 'settings', label: 'تنظیمات', icon: SettingsIcon },
];

export default function Shell() {
  const s = useApp();
  const desktop = useIsDesktop();
  const [more, setMore] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const isTeacher = s.session?.role === 'teacher';
  const online = s.conn.status === 'online';
  const host = (() => {
    try {
      return new URL(s.conn.endpoint.split(',')[0].trim()).host;
    } catch {
      return s.conn.endpoint;
    }
  })();
  const peerCount = Object.keys(s.peers).length;
  const rtcOk = hasWebRTC();
  const tp = s.transport;
  const tpView =
    tp === 'p2p'
      ? { cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400', label: 'P2P متصل', short: 'P2P', icon: <ShieldCheck className="h-3.5 w-3.5" />, tip: 'اتصال مستقیم همتا‌به‌همتا برقرار است' }
      : tp === 'fallback'
        ? { cls: 'border-sky-500/40 bg-sky-500/10 text-sky-300', label: 'حالت پشتیبان (چت و تخته فعال)', short: 'پشتیبان', icon: <Radio className="h-3.5 w-3.5" />, tip: 'چت، تخته و کنترل کلاس از مسیر پشتیبان سیگنالینگ همگام می‌شوند؛ صدا و تصویر زنده نیازمند P2P است' }
        : { cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300', label: 'در حال اتصال P2P', short: 'اتصال…', icon: <Loader2 className="h-3.5 w-3.5 animate-spin" />, tip: 'در حال برقراری اتصال مستقیم؛ تا آن زمان چت و تخته از مسیر پشتیبان کار می‌کنند' };

  const mainTab: TabKey = desktop && (s.tab === 'chat' || s.tab === 'people') ? 'stage' : s.tab;
  const content = (() => {
    switch (mainTab) {
      case 'stage': return <Stage />;
      case 'board': return <Whiteboard />;
      case 'chat': return <Chat />;
      case 'people': return <People />;
      case 'network': return <NetworkView />;
      case 'attendance': return <Attendance />;
      case 'settings': return <SettingsPanel />;
    }
  })();

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(s.session?.code ?? '');
      s.toast('کد کلاس کپی شد', 'ok');
    } catch {
      s.toast('کپی ممکن نشد', 'err');
    }
  };

  return (
    <div className="flex h-dvh flex-col bg-bg">
      {/* header */}
      <header className="glass z-20 flex items-center gap-2 border-b border-line px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <img src="favicon.png" alt="" className="h-8 w-8 rounded-lg" />
        <div className="hidden min-w-0 sm:block">
          <div className="text-sm font-black leading-4">آواکلاس</div>
          <div className="text-[10px] text-mute">{isTeacher ? 'معلم' : 'دانش‌آموز'}: {s.session?.name}</div>
        </div>
        <button onClick={copyCode} className="ltr flex items-center gap-1.5 rounded-xl border border-line bg-panel2 px-2.5 py-1.5 font-mono text-xs tracking-widest hover:border-brand" title="کپی کد کلاس">
          <Copy className="h-3.5 w-3.5 text-mute" /> {s.session?.code}
        </button>
        <div
          className={cn(
            'hidden items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] md:flex',
            online ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' : s.conn.status === 'offline' ? 'border-rose-500/40 bg-rose-500/10 text-rose-300' : 'border-amber-500/40 bg-amber-500/10 text-amber-300',
          )}
        >
          {online ? <Wifi className="h-3.5 w-3.5" /> : s.conn.status === 'offline' ? <WifiOff className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{online ? 'آنلاین' : s.conn.status === 'offline' ? 'قطع؛ در حال اتصال مجدد' : 'در حال اتصال'}</span>
          {online && <span className="ltr font-mono opacity-80">{s.conn.kind}·{host}</span>}
        </div>
        {online && (
          <div title={tpView.tip} className={cn('flex items-center gap-1.5 rounded-xl border px-2 py-1.5 text-[11px]', tpView.cls)}>
            {tpView.icon}
            <span className="hidden sm:inline">{tpView.label}</span>
            <span className="sm:hidden">{tpView.short}</span>
          </div>
        )}
        <div className="flex-1" />
        {s.me && (
          <div className="hidden items-center gap-2 lg:flex">
            <OsBadge os={s.me.os} />
            <span className="rounded-md border border-line bg-panel2 px-1.5 py-0.5 text-[10px] text-mute">امتیاز {toFa(s.me.score)}</span>
          </div>
        )}
        <span className="flex items-center gap-1 rounded-xl border border-line bg-panel2 px-2 py-1.5 text-xs"><Users className="h-3.5 w-3.5" />{toFa(peerCount)}</span>
        <Btn variant="ghost" size="icon" onClick={() => s.setTheme(s.theme === 'dark' ? 'light' : 'dark')} aria-label="تغییر پوسته">
          {s.theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </Btn>
        <Btn variant="danger" size="sm" onClick={() => setConfirm(true)}><LogOut className="h-4 w-4" /><span className="hidden sm:inline">خروج</span></Btn>
      </header>

      {!s.teacherOnline && !isTeacher && (
        <div className="flex items-center justify-center gap-2 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> در انتظار ورود معلم به کلاس…
        </div>
      )}
      {!rtcOk && (
        <div className="flex items-center justify-center gap-2 bg-sky-500/15 px-3 py-1.5 text-center text-xs leading-5 text-sky-200">
          <Info className="h-4 w-4 shrink-0" />
          <span>چت و تخته از مسیر پشتیبان فعال هستند؛ برای صدا و تصویر زنده روی لینوکس از نسخه وب در Chrome استفاده کنید.</span>
        </div>
      )}
      {s.cls.ended && !isTeacher && <div className="bg-rose-500/20 px-3 py-1.5 text-center text-xs text-rose-200">این کلاس توسط معلم پایان یافته است.</div>}

      <div className="flex min-h-0 flex-1">
        {desktop && (
          <nav className="flex w-[72px] shrink-0 flex-col items-center gap-1 border-e border-line bg-panel py-3">
            {MAIN_TABS.map((t) => (
              <button
                key={t.k}
                onClick={() => s.setTab(t.k)}
                className={cn('flex w-[62px] flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] leading-4 transition', mainTab === t.k ? 'bg-brand/20 text-brand' : 'text-mute hover:bg-panel2 hover:text-ink')}
              >
                <t.icon className="h-5 w-5" />
                <span className="text-center">{t.label}</span>
              </button>
            ))}
          </nav>
        )}
        <main className="min-w-0 flex-1 overflow-y-auto">{content}</main>
        {desktop && (
          <aside className="flex w-[340px] shrink-0 flex-col border-s border-line bg-panel">
            <div className="grid grid-cols-2 border-b border-line text-sm">
              {(['chat', 'people'] as const).map((k) => (
                <button key={k} onClick={() => s.setTab(k)} className={cn('relative flex items-center justify-center gap-2 py-3 font-medium transition', s.sideTab === k ? 'text-brand' : 'text-mute hover:text-ink')}>
                  {k === 'chat' ? <MessageSquare className="h-4 w-4" /> : <Users className="h-4 w-4" />}
                  {k === 'chat' ? 'گفتگو' : 'حاضران'}
                  {k === 'chat' && s.unread > 0 && s.sideTab !== 'chat' && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] text-white">{toFa(s.unread)}</span>}
                  {s.sideTab === k && <span className="absolute inset-x-6 bottom-0 h-0.5 rounded bg-brand" />}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">{s.sideTab === 'chat' ? <Chat /> : <People />}</div>
          </aside>
        )}
      </div>

      {!desktop && (
        <nav className="glass z-20 grid grid-cols-5 border-t border-line pb-[max(0.25rem,env(safe-area-inset-bottom))]">
          {([
            ['stage', 'کلاس', Presentation],
            ['board', 'تخته', PenTool],
            ['chat', 'گفتگو', MessageSquare],
            ['people', 'حاضران', Users],
          ] as const).map(([k, label, Icon]) => (
            <button key={k} onClick={() => s.setTab(k)} className={cn('relative flex flex-col items-center gap-0.5 py-2 text-[10px]', s.tab === k ? 'text-brand' : 'text-mute')}>
              <Icon className="h-6 w-6" />
              {label}
              {k === 'chat' && s.unread > 0 && s.tab !== 'chat' && <span className="absolute end-[28%] top-1 rounded-full bg-rose-500 px-1.5 text-[9px] text-white">{toFa(s.unread)}</span>}
            </button>
          ))}
          <button onClick={() => setMore(true)} className={cn('flex flex-col items-center gap-0.5 py-2 text-[10px]', ['network', 'attendance', 'settings'].includes(s.tab) ? 'text-brand' : 'text-mute')}>
            <MoreHorizontal className="h-6 w-6" />
            بیشتر
          </button>
        </nav>
      )}

      {more && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/50" onClick={() => setMore(false)}>
          <div className="slide-up w-full rounded-t-3xl border-t border-line bg-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <b>منوی بیشتر</b>
              <Btn variant="ghost" size="icon" onClick={() => setMore(false)}><X className="h-5 w-5" /></Btn>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {([
                ['network', 'شبکه و توپولوژی', BarChart3],
                ['attendance', 'حضور و غیاب', ClipboardCheck],
                ['settings', 'تنظیمات', SettingsIcon],
              ] as const).map(([k, label, Icon]) => (
                <button key={k} onClick={() => { s.setTab(k); setMore(false); }} className="flex flex-col items-center gap-2 rounded-2xl border border-line bg-panel2 p-4 text-xs">
                  <Icon className="h-6 w-6 text-brand" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {confirm && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={() => setConfirm(false)}>
          <div className="slide-up w-full max-w-sm space-y-4 rounded-2xl border border-line bg-panel p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold">خروج از کلاس</h3>
            <p className="text-sm leading-7 text-mute">{isTeacher ? 'می‌توانید فقط خودتان خارج شوید یا کلاس را برای همه پایان دهید.' : 'آیا می‌خواهید از کلاس خارج شوید؟'}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Btn variant="ghost" onClick={() => setConfirm(false)}>انصراف</Btn>
              {isTeacher && <Btn variant="danger" onClick={() => engine.endClass()}>پایان کلاس برای همه</Btn>}
              <Btn variant={isTeacher ? 'soft' : 'danger'} onClick={() => engine.leave(true)}>خروج</Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
