import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerUpRight, Download, File as FileIcon, Lock, MessageSquareOff, Paperclip, Pin, PinOff, Send, SmilePlus, Trash2, Unlock, X, Lock as LockIcon } from 'lucide-react';
import { useApp } from '../store';
import { engine } from '../p2p/engine';
import { Avatar } from './ui';
import { cn } from '../utils/cn';
import { formatBytes, formatClock, toFa } from '../lib/util';
import { saveFile } from '../lib/platform';
import type { ChatMsg } from '../p2p/types';

const EMOJIS = ['👍', '❤️', '😂', '👏', '🙏', '🎉'];

function FileCard({ m }: { m: ChatMsg }) {
  const f = m.file!;
  const toast = useApp((s) => s.toast);
  const download = async () => {
    if (!f.url) return;
    try {
      const blob = await (await fetch(f.url)).blob();
      const path = await saveFile(f.name, blob);
      if (path) toast(`ذخیره شد: ${path}`, 'ok');
    } catch {
      toast('ذخیره فایل ممکن نشد', 'err');
    }
  };
  const label =
    f.state === 'sending' ? 'در حال ارسال…' : f.state === 'receiving' ? 'در حال دریافت…' : f.state === 'failed' ? 'ناموفق (خطای صحت فایل)' : f.state === 'missed' ? 'پیش از ورود شما ارسال شده' : 'صحت فایل تأیید شد ✓';
  return (
    <div className="mt-1 w-full min-w-[200px] rounded-xl border border-line/70 bg-black/10 p-2">
      {f.state === 'done' && f.url && f.mime.startsWith('image/') && <img src={f.url} alt={f.name} className="mb-2 max-h-40 rounded-lg object-contain" />}
      <div className="flex items-center gap-2">
        <FileIcon className="h-8 w-8 shrink-0 text-sky-400" />
        <div className="min-w-0 flex-1">
          <div className="ltr truncate text-xs font-medium" title={f.name}>{f.name}</div>
          <div className="text-[10px] opacity-70">{formatBytes(f.size)} · {label}</div>
        </div>
        {f.state === 'done' && f.url && (
          <button onClick={download} className="grid h-8 w-8 place-items-center rounded-lg bg-brand text-white" title="دانلود">
            <Download className="h-4 w-4" />
          </button>
        )}
      </div>
      {(f.state === 'sending' || f.state === 'receiving') && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full bg-gradient-to-l from-brand to-emerald-400 transition-all" style={{ width: `${Math.round(f.progress * 100)}%` }} />
        </div>
      )}
      {f.state === 'receiving' && <div className="mt-1 text-[10px] opacity-70">{toFa(Math.round(f.progress * 100))}٪ · ۳۲ کیلوبایت × {toFa(f.chunks)} قطعه</div>}
    </div>
  );
}

export default function Chat() {
  const chat = useApp((s) => s.chat);
  const cls = useApp((s) => s.cls);
  const me = useApp((s) => s.me);
  const peers = useApp((s) => s.peers);
  const pinnedId = useApp((s) => s.pinnedId);
  const session = useApp((s) => s.session);
  const isTeacher = session?.role === 'teacher';
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [to, setTo] = useState('');
  const [drag, setDrag] = useState(false);
  const [picker, setPicker] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const visible = useMemo(() => chat.filter((m) => !m.to || m.to === me?.id || m.from === me?.id), [chat, me?.id]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [visible.length]);
  useEffect(() => {
    useApp.setState({ unread: 0 });
  }, [visible.length]);

  const closed = !cls.chatOpen && !isTeacher;
  const others = Object.values(peers).filter((p) => p.id !== me?.id);
  const pinned = visible.find((m) => m.id === pinnedId && !m.deleted);
  const nameOf = (id: string) => peers[id]?.name ?? 'کاربر';

  const send = () => {
    if (!text.trim()) return;
    engine.sendChat(text, { replyTo: replyTo?.id, to: to || undefined });
    setText('');
    setReplyTo(null);
  };
  const sendFiles = (files: FileList | File[]) => {
    Array.from(files).forEach((f) => void engine.sendFile(f, to || undefined));
  };

  return (
    <div
      className="relative flex h-full min-h-[360px] flex-col"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (!closed && e.dataTransfer.files.length) sendFiles(e.dataTransfer.files);
      }}
    >
      {isTeacher && (
        <div className="flex items-center justify-between border-b border-line px-3 py-2 text-xs">
          <span className="text-mute">{cls.chatOpen ? 'گفتگو برای همه باز است' : 'گفتگو بسته است'}</span>
          <button onClick={() => engine.updateCls({ chatOpen: !cls.chatOpen })} className="flex items-center gap-1 rounded-lg border border-line px-2 py-1 hover:border-brand">
            {cls.chatOpen ? <><Lock className="h-3 w-3" /> بستن چت</> : <><Unlock className="h-3 w-3" /> باز کردن چت</>}
          </button>
        </div>
      )}
      {pinned && (
        <div className="flex items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
          <Pin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1"><b>{pinned.name}: </b>{pinned.text || pinned.file?.name}</div>
          {isTeacher && <button onClick={() => engine.pinChat(null)}><PinOff className="h-3.5 w-3.5" /></button>}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {visible.length === 0 && (
          <div className="m-auto text-center text-xs leading-7 text-mute">
            <MessageSquareOff className="mx-auto mb-2 h-8 w-8 opacity-50" />
            هنوز پیامی نیست. فایل‌ها را بکشید و رها کنید تا به‌صورت همتابه‌همتا ارسال شوند.
          </div>
        )}
        {visible.map((m) => {
          const mine = m.from === me?.id;
          const quote = m.replyTo ? chat.find((x) => x.id === m.replyTo) : undefined;
          return (
            <div key={m.id} className={cn('group flex max-w-[92%] gap-2', mine ? 'self-start' : 'self-end flex-row-reverse')}>
              <Avatar name={m.name} size={28} />
              <div className={cn('min-w-0 rounded-2xl px-3 py-2 text-sm', mine ? 'rounded-ss-sm bg-brand/25' : 'rounded-se-sm bg-panel2', m.to && 'border border-dashed border-amber-400/60')}>
                <div className="mb-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-mute">
                  <b className="text-ink/90">{m.name}</b>
                  {m.to && <span className="flex items-center gap-0.5 text-amber-400"><LockIcon className="h-2.5 w-2.5" /> خصوصی{mine ? ` ← ${nameOf(m.to)}` : ''}</span>}
                  <span>{formatClock(m.ts)}</span>
                </div>
                {quote && (
                  <div className="mb-1 line-clamp-2 rounded-lg border-s-2 border-brand bg-black/10 px-2 py-1 text-[11px] opacity-80">
                    {quote.name}: {quote.deleted ? 'پیام حذف شد' : quote.text || quote.file?.name}
                  </div>
                )}
                {m.deleted ? (
                  <em className="text-xs text-mute">این پیام حذف شد</em>
                ) : (
                  <>
                    {m.text && <p dir="auto" className="whitespace-pre-wrap break-words leading-7">{m.text}</p>}
                    {m.file && <FileCard m={m} />}
                  </>
                )}
                {Object.keys(m.reactions).length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {Object.entries(m.reactions).map(([e, ids]) => (
                      <button key={e} onClick={() => engine.react(m.id, e)} className={cn('rounded-full border px-1.5 py-0.5 text-xs', ids.includes(me?.id ?? '') ? 'border-brand bg-brand/20' : 'border-line')}>
                        {e} {toFa(ids.length)}
                      </button>
                    ))}
                  </div>
                )}
                {!m.deleted && (
                  <div className="mt-1 flex items-center gap-1 opacity-60 transition group-hover:opacity-100">
                    <button title="پاسخ" onClick={() => setReplyTo(m)} className="rounded p-1 hover:bg-black/10"><CornerUpRight className="h-3.5 w-3.5" /></button>
                    <div className="relative">
                      <button title="واکنش" onClick={() => setPicker(picker === m.id ? null : m.id)} className="rounded p-1 hover:bg-black/10"><SmilePlus className="h-3.5 w-3.5" /></button>
                      {picker === m.id && (
                        <div className="slide-up absolute bottom-7 start-0 z-10 flex gap-1 rounded-xl border border-line bg-panel p-1.5 shadow-xl">
                          {EMOJIS.map((e) => (
                            <button key={e} className="text-lg hover:scale-125" onClick={() => { engine.react(m.id, e); setPicker(null); }}>{e}</button>
                          ))}
                        </div>
                      )}
                    </div>
                    {isTeacher && <button title="سنجاق" onClick={() => engine.pinChat(m.id)} className="rounded p-1 hover:bg-black/10"><Pin className="h-3.5 w-3.5" /></button>}
                    {(isTeacher || mine) && <button title="حذف" onClick={() => engine.deleteChat(m.id)} className="rounded p-1 text-rose-400 hover:bg-black/10"><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <div className="space-y-2 border-t border-line p-2">
        {replyTo && (
          <div className="flex items-center gap-2 rounded-lg bg-panel2 px-2 py-1 text-xs">
            <CornerUpRight className="h-3.5 w-3.5 text-brand" />
            <span className="line-clamp-1 flex-1">پاسخ به {replyTo.name}: {replyTo.text || replyTo.file?.name}</span>
            <button onClick={() => setReplyTo(null)}><X className="h-3.5 w-3.5" /></button>
          </div>
        )}
        {others.length > 0 && (
          <select value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-full rounded-lg border border-line bg-panel2 px-2 text-xs" aria-label="گیرنده">
            <option value="">به همه (گفتگوی عمومی)</option>
            {others.map((p) => <option key={p.id} value={p.id}>پیام خصوصی به {p.name}</option>)}
          </select>
        )}
        {closed ? (
          <div className="rounded-xl bg-rose-500/10 p-2 text-center text-xs text-rose-300">گفتگو توسط معلم بسته شده است.</div>
        ) : (
          <div className="flex items-end gap-2">
            <button onClick={() => fileRef.current?.click()} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-panel2 text-mute hover:text-ink" title="پیوست فایل">
              <Paperclip className="h-4 w-4" />
            </button>
            <textarea
              rows={1}
              value={text}
              dir="auto"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="پیام خود را بنویسید…"
              className="max-h-28 min-h-10 flex-1 resize-none rounded-xl border border-line bg-panel2 px-3 py-2 text-sm outline-none focus:border-brand"
            />
            <button onClick={send} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-l from-brand to-brand2 text-white" aria-label="ارسال">
              <Send className="h-4 w-4 -scale-x-100" />
            </button>
          </div>
        )}
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => { if (e.target.files) sendFiles(e.target.files); e.target.value = ''; }} />
      </div>

      {drag && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-brand bg-brand/15 text-sm font-bold">
          فایل را اینجا رها کنید (PDF، پاورپوینت، تصویر، صوت، فشرده…)
        </div>
      )}
    </div>
  );
}
