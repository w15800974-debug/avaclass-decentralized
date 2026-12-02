import { useEffect, useState } from 'react';
import { Cpu, KeyRound, Moon, Radio, Sparkles, Sun, Wifi } from 'lucide-react';
import { useApp, defaultSettings, type Settings } from '../store';
import { Btn, Card, Field, inputCls, Toggle } from './ui';
import { engine } from '../p2p/engine';
import { NodeScorer } from '../p2p/scorer';
import { OS_LABEL, isTauri } from '../lib/platform';
import { toFa } from '../lib/util';
import type { Share } from '../p2p/types';
import { generateQuiz, generateStudyNotes, type QuizQuestion } from '../modules/ai/aiHook';

const SHARE_INFO: { v: Share; title: string; desc: string }[] = [
  { v: 0, title: 'خاموش', desc: 'فقط دریافت؛ هیچ پهنای باند آپلودی مصرف نمی‌شود' },
  { v: 1, title: 'متعادل', desc: 'حداکثر ۲ همکلاسی را در صورت قدرتمند بودن پوشش می‌دهد' },
  { v: 2, title: 'مشارکت بالا', desc: 'تا ۳ همکلاسی؛ برای رایانه‌های قوی و اینترنت پرسرعت' },
];

export function ShareSlider({ value, onChange }: { value: Share; onChange: (v: Share) => void }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">میزان مشارکت اختیاری دستگاه در شبکه</span>
        <span className="rounded-lg bg-brand/20 px-2 py-0.5 text-xs font-bold text-brand">{SHARE_INFO[value].title}</span>
      </div>
      <input
        type="range"
        min={0}
        max={2}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) as Share)}
        className="h-2 w-full cursor-pointer"
        aria-label="میزان مشارکت"
      />
      <div className="grid grid-cols-3 gap-2 text-center text-[11px] text-mute">
        {SHARE_INFO.map((s) => (
          <button
            type="button"
            key={s.v}
            onClick={() => onChange(s.v)}
            className={`rounded-lg border px-1.5 py-1.5 transition ${value === s.v ? 'border-brand bg-brand/10 text-ink' : 'border-line'}`}
          >
            {s.title}
          </button>
        ))}
      </div>
      <p className="text-xs leading-6 text-mute">{SHARE_INFO[value].desc}. هیچ‌گاه بدون اجازه شما از دستگاه‌تان به‌عنوان رله استفاده نمی‌شود.</p>
    </div>
  );
}

export function SignalingForm({ draft, setDraft }: { draft: Settings; setDraft: (s: Settings) => void }) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...draft, [k]: v });
  return (
    <div className="space-y-3">
      <Field label="مسیر اصلی سیگنالینگ">
        <select className={inputCls} value={draft.signaling} onChange={(e) => set('signaling', e.target.value as Settings['signaling'])}>
          <option value="mqtt">MQTT روی WebSocket امن (پیش‌فرض)</option>
          <option value="nostr">رله‌های عمومی Nostr (پشتیبان)</option>
          <option value="custom">سرور WebSocket دلخواه</option>
        </select>
      </Field>
      <Field label="بروکرهای MQTT (هر خط یک آدرس؛ جابه‌جایی خودکار در قطعی)">
        <textarea dir="ltr" rows={3} className={`${inputCls} font-mono text-xs`} value={draft.brokers} onChange={(e) => set('brokers', e.target.value)} />
      </Field>
      <Field label="رله‌های Nostr">
        <textarea dir="ltr" rows={2} className={`${inputCls} font-mono text-xs`} value={draft.nostrRelays} onChange={(e) => set('nostrRelays', e.target.value)} />
      </Field>
      <Field label="آدرس سرور WebSocket دلخواه" hint="نمونه: ws://192.168.1.10:8787  (فایل tools/ws-relay.mjs در مخزن)">
        <input dir="ltr" className={`${inputCls} font-mono text-xs`} placeholder="wss://example.com/avaclass" value={draft.customWs} onChange={(e) => set('customWs', e.target.value)} />
      </Field>
      <div className="rounded-xl border border-line p-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-mute">
          <KeyRound className="h-4 w-4" /> سرور TURN اختیاری (برای اینترنت موبایل، VPN و شبکه‌های Symmetric NAT)
        </div>
        <p className="mb-3 text-[11px] leading-6 text-mute">
          اگر دانش‌آموزی با اینترنت موبایل (CGNAT)، VPN یا پراکسی وارد می‌شود و نشانگر بالای صفحه روی «حالت پشتیبان» می‌ماند، اتصال مستقیم P2P برقرار نشده است. در این حالت چت و تخته همچنان کار می‌کنند،
          اما صدا و تصویر زنده و فایل‌های بزرگ (بیش از ۱ مگابایت) به یک سرور TURN نیاز دارند. آدرس را به‌صورت <span dir="ltr" className="font-mono">turn:host:3478</span> یا
          <span dir="ltr" className="font-mono"> turns:host:5349</span> وارد کنید (چند آدرس را با فاصله یا ویرگول جدا کنید) و نام‌کاربری/رمز همان سرور را بنویسید؛ سپس ذخیره کنید و دوباره وارد کلاس شوید.
          همین تنظیم باید روی دستگاه‌های همه شرکت‌کنندگان انجام شود (نمونه: coturn یا سرویس‌های TURN رایگان/ارزان).
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          <input dir="ltr" className={`${inputCls} font-mono text-xs sm:col-span-3`} placeholder="turn:turn.example.com:3478" value={draft.turnUrl} onChange={(e) => set('turnUrl', e.target.value)} />
          <input dir="ltr" className={`${inputCls} font-mono text-xs sm:col-span-1`} placeholder="username" value={draft.turnUser} onChange={(e) => set('turnUser', e.target.value)} />
          <input dir="ltr" type="password" className={`${inputCls} font-mono text-xs sm:col-span-2`} placeholder="credential" value={draft.turnPass} onChange={(e) => set('turnPass', e.target.value)} />
        </div>
      </div>
    </div>
  );
}

function AiPanel() {
  const [text, setText] = useState('');
  const [notes, setNotes] = useState('');
  const [quiz, setQuiz] = useState<QuizQuestion[]>([]);
  return (
    <Card title="دستیار هوشمند (جزوه و آزمون)" icon={<Sparkles className="h-4 w-4 text-amber-400" />}>
      <p className="mb-2 text-xs leading-6 text-mute">
        زیرساخت ماژولار هوش مصنوعی (<span className="ltr font-mono">src/modules/ai/aiHook.ts</span>) آماده اتصال به مدل‌های محلی یا API است. تا آن زمان، رونوشت را اینجا بچسبانید تا جزوه و آزمون آفلاین ساخته شود.
      </p>
      <textarea className={`${inputCls} min-h-24`} placeholder="متن رونوشت کلاس را اینجا بچسبانید…" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-2 flex gap-2">
        <Btn size="sm" onClick={async () => setNotes(await generateStudyNotes(text))}>ساخت جزوه</Btn>
        <Btn size="sm" onClick={async () => setQuiz(await generateQuiz(text, 5))}>ساخت آزمون</Btn>
      </div>
      {notes && <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-panel2 p-3 text-xs leading-7">{notes}</pre>}
      {quiz.length > 0 && (
        <ol className="mt-3 space-y-3 text-xs leading-7">
          {quiz.map((q, i) => (
            <li key={i} className="rounded-xl bg-panel2 p-3">
              <div className="font-medium">{toFa(i + 1)}. {q.question}</div>
              <div className="mt-1 grid grid-cols-2 gap-1 text-mute">{q.options.map((o) => <span key={o}>◻ {o}</span>)}</div>
              <div className="mt-1 text-emerald-400">پاسخ: {q.answer}</div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export default function SettingsPanel() {
  const { settings, saveSettings, me, theme, setTheme, toast, session, cls } = useApp();
  const [draft, setDraft] = useState<Settings>(settings);
  const [share, setShare] = useState<Share>(me?.share ?? 1);
  useEffect(() => setShare(me?.share ?? 1), [me?.share]);
  const bd = me ? NodeScorer.breakdown(me) : null;
  const isTeacher = session?.role === 'teacher';

  return (
    <div className="mx-auto grid max-w-5xl gap-4 p-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Card title="مشارکت این دستگاه" icon={<Radio className="h-4 w-4 text-brand" />}>
          {isTeacher ? (
            <p className="text-sm leading-7 text-mute">دستگاه معلم همواره ریشه درخت است و استریم را فقط به حداکثر {toFa(cls.k)} گره واسط می‌فرستد.</p>
          ) : (
            <ShareSlider
              value={share}
              onChange={(v) => {
                setShare(v);
                engine.setShare(v);
              }}
            />
          )}
        </Card>

        {me && bd && (
          <Card title="سخت‌افزار و امتیاز لحظه‌ای" icon={<Cpu className="h-4 w-4 text-emerald-400" />}>
            <div className="mb-3 flex items-end justify-between">
              <div>
                <div className="text-3xl font-black text-ink">{toFa(me.score)}<span className="text-sm text-mute"> / ۱۰۰</span></div>
                <div className="text-xs text-mute">{OS_LABEL[me.os]} · {isTauri ? 'برنامه بومی Tauri' : 'مرورگر'}</div>
              </div>
              <div className="h-2 w-32 overflow-hidden rounded-full bg-line"><div className="h-full bg-gradient-to-l from-brand to-emerald-400" style={{ width: `${me.score}%` }} /></div>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              {([
                ['پردازنده', `${toFa(Math.round(me.cpu))}٪ · ${toFa(me.cores)} هسته`],
                ['رم آزاد', `${toFa(Math.round(me.memFreeMb))} مگابایت`],
                ['برق / باتری', me.onAc === null && me.battery === null ? 'نامشخص' : `${me.onAc ? 'متصل به برق' : 'باتری'}${me.battery != null ? ` · ${toFa(me.battery)}٪` : ''}`],
                ['ظرفیت آپلود', `${toFa(Math.round(me.upKbps))} kbps`],
                ['پینگ (RTT)', `${toFa(Math.round(me.rtt))} ms`],
                ['گم‌شدن بسته', `${toFa((me.loss * 100).toFixed(1))}٪`],
              ] as const).map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-line/60 pb-1.5"><dt className="text-mute">{k}</dt><dd>{v}</dd></div>
              ))}
            </dl>
          </Card>
        )}

        <Card title="ظاهر برنامه" icon={theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}>
          <Toggle on={theme === 'light'} onChange={(v) => setTheme(v ? 'light' : 'dark')} label="حالت روشن" />
        </Card>
        <AiPanel />
      </div>

      <div className="space-y-4">
        <Card title="شبکه و سیگنالینگ" icon={<Wifi className="h-4 w-4 text-sky-400" />}>
          <SignalingForm draft={draft} setDraft={setDraft} />
          <div className="mt-4 flex gap-2">
            <Btn variant="primary" onClick={() => { saveSettings(draft); toast('تنظیمات ذخیره شد (برای ورود بعدی اعمال می‌شود)', 'ok'); }}>ذخیره تنظیمات</Btn>
            <Btn variant="ghost" onClick={() => setDraft(defaultSettings)}>بازنشانی</Btn>
          </div>
        </Card>
        {isTeacher && (
          <Card title="ضریب انشعاب درخت (k)">
            <div className="flex items-center gap-3">
              <input type="range" min={2} max={6} value={cls.k} onChange={(e) => engine.updateCls({ k: Number(e.target.value) })} className="flex-1" />
              <span className="w-8 text-center text-lg font-bold">{toFa(cls.k)}</span>
            </div>
            <p className="mt-2 text-xs leading-6 text-mute">هر گره (از جمله معلم) استریم را حداکثر به همین تعداد فرزند می‌فرستد. مقدار پیش‌فرض ۳ است.</p>
          </Card>
        )}
      </div>
    </div>
  );
}
