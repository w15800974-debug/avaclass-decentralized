import { useMemo } from 'react';
import { Hand, Lock, Mic, MicOff, PenTool, UserX, Unlock, VolumeX } from 'lucide-react';
import { useApp } from '../store';
import { engine } from '../p2p/engine';
import { Avatar, Btn, OsBadge, RoleBadge, qualityColor } from './ui';
import { cn } from '../utils/cn';
import { toFa } from '../lib/util';
import { canWrite } from '../lib/wb';

export default function People() {
  const peers = useApp((s) => s.peers);
  const map = useApp((s) => s.map);
  const cls = useApp((s) => s.cls);
  const me = useApp((s) => s.me);
  const session = useApp((s) => s.session);
  const isTeacher = session?.role === 'teacher';

  const list = useMemo(() => {
    const all = Object.values(peers);
    return all.sort((a, b) => {
      if (a.isTeacher !== b.isTeacher) return a.isTeacher ? -1 : 1;
      const ha = cls.hands.findIndex((h) => h.id === a.id);
      const hb = cls.hands.findIndex((h) => h.id === b.id);
      if (ha !== hb) return (ha === -1 ? 999 : ha) - (hb === -1 ? 999 : hb);
      return a.name.localeCompare(b.name, 'fa');
    });
  }, [peers, cls.hands]);

  const hands = cls.hands.map((h) => peers[h.id]).filter(Boolean);

  return (
    <div className="flex h-full min-h-[300px] flex-col">
      {isTeacher && (
        <div className="grid grid-cols-2 gap-2 border-b border-line p-2">
          <Btn size="sm" onClick={() => engine.muteAll()}><VolumeX className="h-4 w-4" /> بی‌صدا کردن همه</Btn>
          <Btn size="sm" active={cls.locked} onClick={() => engine.updateCls({ locked: !cls.locked })}>
            {cls.locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />} {cls.locked ? 'ورود قفل است' : 'قفل ورود'}
          </Btn>
        </div>
      )}

      {hands.length > 0 && (
        <div className="border-b border-line bg-amber-500/5 p-2">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-400"><Hand className="h-3.5 w-3.5" /> صف دست بالا ({toFa(hands.length)})</div>
          <ol className="space-y-1">
            {hands.map((p, i) => (
              <li key={p.id} className="flex items-center gap-2 rounded-lg bg-panel2 px-2 py-1.5 text-xs">
                <span className="grid h-5 w-5 place-items-center rounded-full bg-amber-500/20 text-amber-300">{toFa(i + 1)}</span>
                <span className="flex-1 truncate">{p.name}</span>
                {isTeacher && <Btn size="sm" variant="ok" onClick={() => engine.grantMic(p.id, true)}><Mic className="h-3.5 w-3.5" /> اجازه صحبت</Btn>}
              </li>
            ))}
          </ol>
        </div>
      )}

      <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto">
        {list.map((p) => {
          const node = map?.nodes[p.id];
          const role = p.isTeacher ? 'root' : node?.r;
          const speaking = cls.speakers.includes(p.id);
          const hand = cls.hands.some((h) => h.id === p.id);
          const writer = canWrite(cls, p.id) && !p.isTeacher;
          const isMe = p.id === me?.id;
          return (
            <li key={p.id} className="flex items-center gap-2.5 px-3 py-2.5">
              <div className="relative">
                <Avatar name={p.name} size={36} />
                <span className={cn('absolute -bottom-0.5 -end-0.5 h-3 w-3 rounded-full border-2 border-panel', p.isTeacher ? 'bg-violet-500' : qualityColor(p.rtt, p.loss))} title={`پینگ ${Math.round(p.rtt)}ms`} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <span className="truncate">{p.name}</span>
                  {isMe && <span className="text-[10px] text-mute">(شما)</span>}
                  {hand && <Hand className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                  {speaking && <Mic className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                  {writer && <PenTool className="h-3.5 w-3.5 shrink-0 text-sky-400" />}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <OsBadge os={p.os} />
                  <RoleBadge role={role} />
                  {!p.isTeacher && <span className="rounded-md border border-line bg-panel2 px-1.5 py-0.5 text-[10px] text-mute">امتیاز {toFa(p.score)}</span>}
                  {p.isTeacher && <span className="rounded-md bg-violet-500/20 px-1.5 py-0.5 text-[10px] text-violet-300">معلم</span>}
                </div>
              </div>
              {isTeacher && !p.isTeacher && !isMe && (
                <div className="flex shrink-0 gap-0.5">
                  <button title={speaking ? 'گرفتن اجازه میکروفون' : 'اجازه میکروفون'} onClick={() => engine.grantMic(p.id, !speaking)} className={cn('grid h-8 w-8 place-items-center rounded-lg', speaking ? 'bg-emerald-600 text-white' : 'text-mute hover:bg-panel2')}>
                    {speaking ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                  </button>
                  <button title={writer ? 'گرفتن اجازه تخته' : 'اجازه نوشتن روی تخته'} onClick={() => engine.grantWb(p.id, !writer)} className={cn('grid h-8 w-8 place-items-center rounded-lg', writer ? 'bg-sky-600 text-white' : 'text-mute hover:bg-panel2')}>
                    <PenTool className="h-4 w-4" />
                  </button>
                  <button title="اخراج" onClick={() => { if (window.confirm(`«${p.name}» از کلاس اخراج شود؟`)) engine.kick(p.id); }} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 hover:bg-rose-500/10">
                    <UserX className="h-4 w-4" />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
