import { useEffect, useState } from 'react';
import { CheckCircle2, Hand } from 'lucide-react';
import { useApp } from './store';
import { engine } from './p2p/engine';
import Login from './components/Login';
import Shell from './components/Shell';
import { Btn } from './components/ui';
import { toFa } from './lib/util';
import { cn } from './utils/cn';

function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-3">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            'slide-up max-w-md rounded-xl border px-4 py-2.5 text-sm shadow-xl backdrop-blur',
            t.type === 'ok' && 'border-emerald-500/40 bg-emerald-950/80 text-emerald-200',
            t.type === 'err' && 'border-rose-500/40 bg-rose-950/80 text-rose-200',
            t.type === 'info' && 'border-line bg-panel/90 text-ink',
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** Surprise attendance check shown on student screens. */
function AttendanceModal() {
  const ping = useApp((s) => s.attPing);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!ping) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [ping]);
  if (!ping) return null;
  const left = Math.max(0, Math.ceil((ping.deadline - now) / 1000));
  if (left === 0 && !ping.answered) {
    setTimeout(() => useApp.setState({ attPing: null }), 1500);
  }
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4">
      <div className="slide-up w-full max-w-sm space-y-4 rounded-3xl border border-line bg-panel p-6 text-center">
        {ping.answered ? (
          <>
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" />
            <h3 className="text-xl font-black">حضور شما ثبت شد</h3>
          </>
        ) : left > 0 ? (
          <>
            <div className="pulse-ring mx-auto grid h-20 w-20 place-items-center rounded-full bg-amber-500/20 text-3xl font-black text-amber-300">{toFa(left)}</div>
            <h3 className="text-xl font-black">تأیید حضور</h3>
            <p className="text-sm text-mute">معلم می‌خواهد حضور شما را بررسی کند. پیش از پایان شمارش، دکمه را بزنید.</p>
            <Btn variant="primary" className="h-12 w-full text-base" onClick={() => engine.ackAttPing()}>
              <Hand className="h-5 w-5" /> من حاضرم
            </Btn>
          </>
        ) : (
          <>
            <h3 className="text-xl font-black text-rose-300">زمان تأیید به پایان رسید</h3>
          </>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const phase = useApp((s) => s.phase);
  const theme = useApp((s) => s.theme);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', theme === 'light');
    root.classList.toggle('dark', theme === 'dark');
    root.dir = 'rtl';
    root.lang = 'fa';
  }, [theme]);

  useEffect(() => {
    void document.fonts?.load('600 28px "Vazirmatn Variable"');
    const bye = () => engine.leave(false);
    window.addEventListener('pagehide', bye);
    return () => window.removeEventListener('pagehide', bye);
  }, []);

  return (
    <div className="h-full w-full bg-bg text-ink">
      {phase === 'login' ? <Login /> : <Shell />}
      <AttendanceModal />
      <Toasts />
    </div>
  );
}
