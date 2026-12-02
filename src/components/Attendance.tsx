import { useEffect, useState } from 'react';
import { BellRing, ClipboardCheck, FileSpreadsheet } from 'lucide-react';
import { useApp } from '../store';
import { engine } from '../p2p/engine';
import { Btn, Card, OsBadge } from './ui';
import { formatClock, formatDuration, toFa } from '../lib/util';
import { OS_LABEL, saveFile } from '../lib/platform';
import { cn } from '../utils/cn';

const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
const hhmmss = (ts: number | null) => (ts ? new Date(ts).toLocaleTimeString('en-GB') : '');

export default function Attendance() {
  const att = useApp((s) => s.attendance);
  const session = useApp((s) => s.session);
  const ping = useApp((s) => s.pingStat);
  const toast = useApp((s) => s.toast);
  const me = useApp((s) => s.me);
  const [secs, setSecs] = useState(30);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  if (session?.role !== 'teacher') {
    return (
      <div className="mx-auto max-w-xl p-4">
        <Card title="حضور و غیاب" icon={<ClipboardCheck className="h-4 w-4" />}>
          <p className="text-sm leading-8 text-mute">
            حضور و غیاب را معلم ثبت می‌کند. زمان ورود، قطعی‌ها و مدت حضور فعال شما به‌صورت خودکار برای معلم ثبت می‌شود. اگر معلم «تأیید حضور ناگهانی» بفرستد، پنجره‌ای با شمارش معکوس روی صفحه شما ظاهر می‌شود.
          </p>
          {me && <p className="mt-3 text-xs text-mute">ورود شما: {formatClock(me.joinedAt)}</p>}
        </Card>
      </div>
    );
  }

  const rows = Object.values(att).sort((a, b) => a.firstIn - b.firstIn);
  const exportCsv = async () => {
    const head = ['نام', 'سیستم‌عامل', 'ساعت ورود', 'ساعت خروج', 'تعداد قطعی', 'مجموع حضور (دقیقه)', 'حضور فعال (دقیقه)', 'تأیید حضور (پاسخ)', 'تأیید حضور (ارسال)', 'وضعیت'];
    const lines = [head.map(q).join(',')];
    rows.forEach((r) =>
      lines.push(
        [r.name, OS_LABEL[r.os], hhmmss(r.firstIn), r.online ? '' : hhmmss(r.lastOut), r.disconnects, (r.connectedMs / 60000).toFixed(1), (r.activeMs / 60000).toFixed(1), r.pingsOk, r.pingsSent, r.online ? 'آنلاین' : 'خارج شده'].map(q).join(','),
      ),
    );
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const path = await saveFile(`AvaClass-attendance-${session.code}.csv`, blob);
    toast(path ? `گزارش ذخیره شد: ${path}` : 'گزارش حضور و غیاب (CSV) ذخیره شد', 'ok');
  };

  const left = ping ? Math.max(0, Math.ceil((ping.deadline - now) / 1000)) : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 sm:p-4">
      <Card
        title="حضور و غیاب هوشمند"
        icon={<ClipboardCheck className="h-4 w-4 text-emerald-400" />}
        right={<Btn size="sm" variant="primary" onClick={exportCsv} disabled={!rows.length}><FileSpreadsheet className="h-4 w-4" /> خروجی CSV (اکسل)</Btn>}
      >
        <div className="flex flex-wrap items-center gap-2">
          <select className="h-10 rounded-xl border border-line bg-panel2 px-2 text-sm" value={secs} onChange={(e) => setSecs(Number(e.target.value))}>
            {[15, 30, 60, 90].map((s) => <option key={s} value={s}>{toFa(s)} ثانیه مهلت</option>)}
          </select>
          <Btn variant="ok" onClick={() => engine.sendAttPing(secs)}><BellRing className="h-4 w-4" /> تأیید حضور ناگهانی</Btn>
          {ping && (
            <span className="rounded-xl bg-panel2 px-3 py-2 text-xs">
              {left > 0 ? `منتظر پاسخ… ${toFa(left)} ثانیه` : 'پایان مهلت'} · پاسخ‌دهندگان: <b>{toFa(ping.ok)}</b> از {toFa(ping.total)}
            </span>
          )}
        </div>
      </Card>

      <div className="overflow-x-auto rounded-2xl border border-line bg-panel">
        <table className="w-full min-w-[720px] text-right text-sm">
          <thead className="bg-panel2 text-xs text-mute">
            <tr>
              {['نام', 'سیستم', 'ورود', 'خروج', 'قطعی', 'حضور کل', 'حضور فعال', 'تأیید حضور', 'وضعیت'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60">
            {rows.length === 0 && <tr><td colSpan={9} className="px-3 py-10 text-center text-mute">هنوز دانش‌آموزی وارد کلاس نشده است.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-panel2/50">
                <td className="px-3 py-2 font-medium">{r.name}</td>
                <td className="px-3 py-2"><OsBadge os={r.os} /></td>
                <td className="px-3 py-2 text-xs">{formatClock(r.firstIn)}</td>
                <td className="px-3 py-2 text-xs">{r.online ? '—' : formatClock(r.lastOut)}</td>
                <td className="px-3 py-2">{toFa(r.disconnects)}</td>
                <td className="px-3 py-2 text-xs">{formatDuration(r.connectedMs)}</td>
                <td className="px-3 py-2 text-xs">{formatDuration(r.activeMs)}</td>
                <td className="px-3 py-2 text-xs">{toFa(r.pingsOk)} / {toFa(r.pingsSent)}</td>
                <td className="px-3 py-2"><span className={cn('rounded-full px-2 py-0.5 text-[11px]', r.online ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-500/15 text-mute')}>{r.online ? 'آنلاین' : 'خارج شد'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
