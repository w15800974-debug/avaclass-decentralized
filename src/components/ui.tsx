import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Apple, Monitor, Smartphone, Terminal, Globe } from 'lucide-react';
import { cn } from '../utils/cn';
import type { OS, Role } from '../p2p/types';
import { OS_LABEL } from '../lib/platform';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'soft' | 'ok';
  size?: 'sm' | 'md' | 'icon';
  active?: boolean;
};

export function Btn({ variant = 'soft', size = 'md', active, className, ...rest }: BtnProps) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-xl font-medium transition active:scale-[0.97] disabled:opacity-40 disabled:pointer-events-none select-none whitespace-nowrap';
  const sizes = { sm: 'h-8 px-2.5 text-xs', md: 'h-10 px-4 text-sm', icon: 'h-10 w-10' };
  const variants = {
    primary: 'bg-gradient-to-l from-brand to-brand2 text-white shadow-lg shadow-indigo-500/20 hover:brightness-110',
    ghost: 'text-mute hover:text-ink hover:bg-panel2',
    danger: 'bg-rose-600/90 text-white hover:bg-rose-500',
    ok: 'bg-emerald-600 text-white hover:bg-emerald-500',
    soft: 'bg-panel2 text-ink border border-line hover:border-brand/60',
  };
  return (
    <button
      {...rest}
      className={cn(base, sizes[size], variants[variant], active && 'ring-2 ring-brand bg-brand/20 border-brand', className)}
    />
  );
}

export function OsIcon({ os, className }: { os: OS; className?: string }) {
  const p = { className: cn('h-3.5 w-3.5', className) };
  if (os === 'android' || os === 'ios') return <Smartphone {...p} />;
  if (os === 'macos') return <Apple {...p} />;
  if (os === 'linux') return <Terminal {...p} />;
  if (os === 'windows') return <Monitor {...p} />;
  return <Globe {...p} />;
}

export function OsBadge({ os }: { os: OS }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-panel2 border border-line px-1.5 py-0.5 text-[10px] text-mute">
      <OsIcon os={os} /> {OS_LABEL[os]}
    </span>
  );
}

const ROLE_LABEL: Record<Role, string> = { root: 'ریشه', super: 'گره واسط', leaf: 'گیرنده' };
const ROLE_STYLE: Record<Role, string> = {
  root: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
  super: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
  leaf: 'bg-slate-500/15 text-mute border-line',
};
export function RoleBadge({ role }: { role: Role | undefined }) {
  if (!role) return null;
  return <span className={cn('rounded-md border px-1.5 py-0.5 text-[10px]', ROLE_STYLE[role])}>{ROLE_LABEL[role]}</span>;
}

export function Avatar({ name, size = 36, hue }: { name: string; size?: number; hue?: number }) {
  const h = hue ?? [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return (
    <div
      className="grid shrink-0 place-items-center rounded-full font-bold text-white"
      style={{ width: size, height: size, fontSize: size * 0.4, background: `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 50) % 360} 70% 42%))` }}
    >
      {name.trim().slice(0, 1) || '؟'}
    </div>
  );
}

export function Card({ title, icon, children, className, right }: { title?: ReactNode; icon?: ReactNode; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={cn('rounded-2xl border border-line bg-panel p-4', className)}>
      {title && (
        <header className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
            {icon}
            {title}
          </h3>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="flex items-center gap-2 text-sm" role="switch" aria-checked={on}>
      <span className={cn('relative h-6 w-11 rounded-full transition', on ? 'bg-brand' : 'bg-line')}>
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all', on ? 'start-[22px]' : 'start-0.5')} />
      </span>
      {label}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-mute">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-mute/80">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'w-full rounded-xl border border-line bg-panel2 px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-mute/60 focus:border-brand focus:ring-2 focus:ring-brand/25';

export function qualityColor(rtt: number, loss: number): string {
  if (rtt > 220 || loss > 0.05) return 'bg-rose-500';
  if (rtt > 120 || loss > 0.02) return 'bg-amber-400';
  return 'bg-emerald-500';
}
