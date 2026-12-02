import { useState } from 'react';
import { ChevronDown, GraduationCap, Loader2, LogIn, Network, RefreshCw, School, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { useApp, type Settings } from '../store';
import { Btn, Card, Field, inputCls } from './ui';
import { ShareSlider, SignalingForm } from './Settings';
import { detectOS, isMobileOS, isTauri, OS_LABEL } from '../lib/platform';
import { genClassCode, normalizeCode, uid } from '../lib/util';
import { NodeScorer } from '../p2p/scorer';
import { engine } from '../p2p/engine';
import type { Share } from '../p2p/types';
import { cn } from '../utils/cn';

export default function Login() {
  const { settings, saveSettings, conn } = useApp();
  const os = detectOS();
  const [mode, setMode] = useState<'teacher' | 'student'>('student');
  const [name, setName] = useState(localStorage.getItem('avaclass:name') ?? '');
  const [code, setCode] = useState(localStorage.getItem('avaclass:lastcode') ?? '');
  const [password, setPassword] = useState('');
  const [share, setShare] = useState<Share>(NodeScorer.defaultShare(os));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(conn.status === 'denied' ? conn.detail : '');
  const [advanced, setAdvanced] = useState(false);
  const [draft, setDraft] = useState<Settings>(settings);

  const pickMode = (m: 'teacher' | 'student') => {
    setMode(m);
    if (m === 'teacher' && !code) setCode(genClassCode());
    setError('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanCode = normalizeCode(code);
    if (!cleanName) return setError('لطفاً نام خود را وارد کنید.');
    if (cleanCode.length < 3) return setError('کد کلاس باید حداقل ۳ نویسه باشد.');
    setError('');
    setBusy(true);
    saveSettings(draft);
    localStorage.setItem('avaclass:name', cleanName);
    localStorage.setItem('avaclass:lastcode', cleanCode);
    const idKey = `avaclass:id:${cleanCode}:${mode}`;
    let id = localStorage.getItem(idKey);
    if (!id) {
      id = uid(10);
      localStorage.setItem(idKey, id);
    }
    try {
      await engine.start({ id, name: cleanName, code: cleanCode, password: password.trim(), role: mode, share });
      useApp.setState({ phase: 'class', tab: 'stage' });
    } catch (err) {
      const msg = err instanceof Error && err.message === 'DUPLICATE_TEACHER'
        ? 'کلاسی با این کد هم‌اکنون توسط معلم دیگری برگزار می‌شود. کد دیگری انتخاب کنید.'
        : 'اتصال برقرار نشد. اینترنت یا تنظیمات سیگنالینگ را بررسی کنید.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full w-full overflow-y-auto bg-[radial-gradient(ellipse_at_top_right,rgba(99,102,241,0.22),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(139,92,246,0.18),transparent_50%)]">
      <div className="mx-auto grid w-full max-w-5xl items-center gap-8 p-4 py-8 lg:grid-cols-[1.05fr_1fr]">
        <div className="space-y-6 lg:pe-6">
          <div className="flex items-center gap-3">
            <img src="favicon.png" alt="" className="h-12 w-12 rounded-2xl shadow-lg shadow-indigo-500/30" />
            <div>
              <h1 className="text-3xl font-black tracking-tight">آواکلاس</h1>
              <p className="text-sm text-mute">کلاس مجازی غیرمتمرکز؛ بدون سرور، بدون ثبت‌نام</p>
            </div>
          </div>
          <p className="text-lg font-bold leading-9">
            کلاس‌های <span className="bg-gradient-to-l from-brand to-brand2 bg-clip-text text-transparent">۲۸ نفره و بیشتر</span> روی اینترنت خانگی، فقط با کد کلاس.
          </p>
          <ul className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              [Network, 'درخت P2P خودترمیم', 'پخش زنده از طریق گره‌های واسط با والد رزرو'],
              [ShieldCheck, 'مشارکت کاملاً اختیاری', 'هیچ‌کس مجبور به اشتراک منابع نمی‌شود'],
              [Users, 'ابزار کامل کلاس', 'تخته، چت، فایل، حضور و غیاب، ضبط'],
              [Sparkles, 'ویندوز، مک، لینوکس، اندروید', 'یک برنامه؛ همه پلتفرم‌ها'],
            ].map(([Icon, t, d]) => {
              const I = Icon as typeof Network;
              return (
                <li key={t as string} className="flex gap-3 rounded-2xl border border-line bg-panel/70 p-3">
                  <I className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
                  <div>
                    <div className="font-bold">{t as string}</div>
                    <div className="text-xs leading-6 text-mute">{d as string}</div>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-mute">
            دستگاه شما: <b className="text-ink">{OS_LABEL[os]}</b> · {isTauri ? 'برنامه بومی' : 'نسخه وب'}
            {isMobileOS(os) && ' · نقش پیش‌فرض: گیرنده (صرفه‌جویی باتری و اینترنت)'}
          </p>
        </div>

        <form onSubmit={submit}>
          <Card className="space-y-5 p-5 shadow-2xl shadow-black/20">
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-panel2 p-1.5">
              {([
                ['teacher', 'ساخت کلاس جدید (معلم)', School],
                ['student', 'ورود به کلاس (دانش‌آموز)', GraduationCap],
              ] as const).map(([m, label, Icon]) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => pickMode(m)}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-xl px-2 py-3 text-xs font-bold transition sm:text-sm',
                    mode === m ? 'bg-gradient-to-l from-brand to-brand2 text-white shadow-lg' : 'text-mute hover:text-ink',
                  )}
                >
                  <Icon className="h-5 w-5" />
                  {label}
                </button>
              ))}
            </div>

            <Field label="نام شما">
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً: سارا احمدی" maxLength={32} autoComplete="name" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="کد کلاس">
                <div className="relative">
                  <input dir="ltr" className={`${inputCls} font-mono uppercase tracking-widest`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABC-1234" />
                  {mode === 'teacher' && (
                    <button type="button" title="کد جدید" onClick={() => setCode(genClassCode())} className="absolute end-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-mute hover:text-ink">
                      <RefreshCw className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </Field>
              <Field label="رمز کلاس (اختیاری)">
                <input dir="ltr" className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••" />
              </Field>
            </div>

            {mode === 'student' && (
              <div className="rounded-2xl border border-line bg-panel2/60 p-4">
                <ShareSlider value={share} onChange={setShare} />
              </div>
            )}

            <button type="button" onClick={() => setAdvanced(!advanced)} className="flex w-full items-center justify-between text-xs text-mute hover:text-ink">
              تنظیمات پیشرفته شبکه (بروکر، Nostr، TURN)
              <ChevronDown className={cn('h-4 w-4 transition', advanced && 'rotate-180')} />
            </button>
            {advanced && <SignalingForm draft={draft} setDraft={setDraft} />}

            {error && <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</div>}

            <Btn type="submit" variant="primary" className="h-12 w-full text-base" disabled={busy}>
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
              {mode === 'teacher' ? 'ساخت و شروع کلاس' : 'ورود به کلاس'}
            </Btn>
            <p className="text-center text-[11px] leading-6 text-mute">
              برای ورود به کلاس، معلم کد کلاس (و رمز در صورت وجود) را به شما می‌دهد. نیازی به حساب کاربری نیست.
            </p>
          </Card>
        </form>
      </div>
    </div>
  );
}
