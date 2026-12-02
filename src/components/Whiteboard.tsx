import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Circle, Crosshair, Download, Eraser, Highlighter, ImagePlus, Lock, Minus, Move, MoveUpRight, Pencil, Plus, Redo2, Square, Trash2, Type, Undo2, Unlock, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useApp } from '../store';
import { engine } from '../p2p/engine';
import { canWrite, defaultInk, drawBackground, drawItems, setImageLoadHandler, type View, type WbBg, type WbItem, type WbTool } from '../lib/wb';
import { isRtlText, toFa, uid } from '../lib/util';
import { saveFile } from '../lib/platform';
import { stage } from '../lib/recorder';
import { Btn } from './ui';
import { cn } from '../utils/cn';

const COLORS = ['#111827', '#ef4444', '#f97316', '#eab308', '#22c55e', '#0ea5e9', '#6366f1', '#ec4899', '#ffffff'];
const BGS: { k: WbBg; label: string }[] = [
  { k: 'white', label: 'سفید' },
  { k: 'grid', label: 'شطرنجی' },
  { k: 'lines', label: 'خط‌دار' },
  { k: 'dark', label: 'تخته‌سیاه' },
];
const TOOLS: { k: WbTool; label: string; icon: typeof Pencil }[] = [
  { k: 'pen', label: 'قلم', icon: Pencil },
  { k: 'hl', label: 'ماژیک هایلایتر', icon: Highlighter },
  { k: 'eraser', label: 'پاک‌کن', icon: Eraser },
  { k: 'line', label: 'خط', icon: Minus },
  { k: 'arrow', label: 'فلش', icon: MoveUpRight },
  { k: 'rect', label: 'مستطیل', icon: Square },
  { k: 'ellipse', label: 'بیضی / دایره', icon: Circle },
  { k: 'text', label: 'متن فارسی', icon: Type },
  { k: 'laser', label: 'نشانگر لیزری', icon: Crosshair },
  { k: 'pan', label: 'جابه‌جایی', icon: Move },
];

async function fileToDataUrl(file: File, maxW = 1000): Promise<{ src: string; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  const r = Math.min(1, maxW / bmp.width);
  const w = Math.round(bmp.width * r);
  const h = Math.round(bmp.height * r);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const png = file.type === 'image/png' && file.size < 120_000;
  return { src: c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.82), w, h };
}

interface Laser {
  x: number;
  y: number;
  t: number;
  color: string;
}

export default function Whiteboard() {
  const wb = useApp((s) => s.wb);
  const cls = useApp((s) => s.cls);
  const me = useApp((s) => s.me);
  const session = useApp((s) => s.session);
  const toast = useApp((s) => s.toast);
  const isTeacher = session?.role === 'teacher';
  const page = wb.pages.find((p) => p.id === wb.current) ?? wb.pages[0];
  const allowed = !!me && canWrite(cls, me.id);

  const [tool, setTool] = useState<WbTool>('pen');
  const [color, setColor] = useState('#111827');
  const [sw, setSw] = useState(4);
  const [text, setText] = useState<{ sx: number; sy: number; wx: number; wy: number } | null>(null);
  const [zoomLabel, setZoomLabel] = useState(100);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<View>({ x: 0, y: 0, z: 1 });
  const pageRef = useRef(page);
  pageRef.current = page;
  const draft = useRef<WbItem | null>(null);
  const lastSend = useRef({ t: 0, n: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number; cx: number; cy: number; vx: number; vy: number } | null>(null);
  const pan = useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null);
  const lasers = useRef<Laser[]>([]);
  const lastLaser = useRef(0);
  const undo = useRef<{ page: string; id: string }[]>([]);
  const redo = useRef<{ page: string; item: WbItem }[]>([]);
  const raf = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const warned = useRef(0);

  const draw = useCallback(() => {
    raf.current = 0;
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const v = viewRef.current;
    const p = pageRef.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawBackground(ctx, p.bg, { x: v.x * dpr, y: v.y * dpr, z: v.z * dpr }, c.width, c.height);
    let layer = layerRef.current;
    if (!layer) layer = layerRef.current = document.createElement('canvas');
    if (layer.width !== c.width || layer.height !== c.height) {
      layer.width = c.width;
      layer.height = c.height;
    }
    const lctx = layer.getContext('2d')!;
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, layer.width, layer.height);
    lctx.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
    const d = draft.current;
    drawItems(lctx, d ? p.items.filter((i) => i.id !== d.id) : p.items);
    if (d) drawItems(lctx, [d]);
    ctx.drawImage(layer, 0, 0);
    ctx.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
    ctx.strokeStyle = 'rgba(128,128,128,0.35)';
    ctx.setLineDash([10 / v.z, 8 / v.z]);
    ctx.lineWidth = 1 / v.z;
    ctx.strokeRect(0, 0, 1600, 900);
    ctx.setLineDash([]);
    // lasers
    const now = performance.now();
    lasers.current = lasers.current.filter((l) => now - l.t < 900);
    for (const l of lasers.current) {
      const a = 1 - (now - l.t) / 900;
      ctx.beginPath();
      ctx.fillStyle = l.color;
      ctx.globalAlpha = a * 0.9;
      ctx.arc(l.x, l.y, (6 + 6 * a) / v.z, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (lasers.current.length) schedule();
  }, []);

  const schedule = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(draw);
  }, [draw]);

  const fit = useCallback(() => {
    const w = wrapRef.current;
    if (!w) return;
    const z = Math.min(w.clientWidth / 1640, w.clientHeight / 940);
    viewRef.current = { z, x: (w.clientWidth - 1600 * z) / 2, y: (w.clientHeight - 900 * z) / 2 };
    setZoomLabel(Math.round(z * 100));
    schedule();
  }, [schedule]);

  // sizing
  useEffect(() => {
    const w = wrapRef.current;
    const c = canvasRef.current;
    if (!w || !c) return;
    let first = true;
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.max(1, Math.floor(w.clientWidth * dpr));
      c.height = Math.max(1, Math.floor(w.clientHeight * dpr));
      if (first) {
        first = false;
        fit();
      }
      schedule();
    });
    ro.observe(w);
    stage.main = c;
    setImageLoadHandler(schedule);
    return () => {
      ro.disconnect();
      stage.main = null;
      setImageLoadHandler(null);
      cancelAnimationFrame(raf.current);
    };
  }, [fit, schedule]);

  // redraw on data change
  useEffect(() => {
    schedule();
  }, [wb, schedule]);

  // remote lasers
  useEffect(() => {
    engine.onLaser = (d) => {
      if (d.page !== pageRef.current.id) return;
      lasers.current.push({ x: d.x, y: d.y, t: performance.now(), color: d.color });
      schedule();
    };
    return () => {
      engine.onLaser = null;
    };
  }, [schedule]);

  // wheel zoom
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function zoomAt(sx: number, sy: number, factor: number) {
    const v = viewRef.current;
    const z = Math.min(6, Math.max(0.15, v.z * factor));
    const wx = (sx - v.x) / v.z;
    const wy = (sy - v.y) / v.z;
    viewRef.current = { z, x: sx - wx * z, y: sy - wy * z };
    setZoomLabel(Math.round(z * 100));
    schedule();
  }

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (e.clientX - r.left - v.x) / v.z, y: (e.clientY - r.top - v.y) / v.z, sx: e.clientX - r.left, sy: e.clientY - r.top };
  };

  const flushDraft = (final = false) => {
    const d = draft.current;
    if (!d || !me) return;
    const now = performance.now();
    if (!final && now - lastSend.current.t < 45) return;
    lastSend.current.t = now;
    if (d.type === 'pen' || d.type === 'hl' || d.type === 'eraser') {
      const from = lastSend.current.n;
      if (d.pts.length > from) {
        const { pts, ...head } = d;
        engine.wbSend({ op: 'seg', page: pageRef.current.id, item: head, pts: pts.slice(from) });
        lastSend.current.n = d.pts.length;
      }
    } else {
      engine.wbSend({ op: 'put', page: pageRef.current.id, item: { ...d, pts: [...d.pts] } });
    }
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    c.setPointerCapture(e.pointerId);
    const w = toWorld(e);
    pointers.current.set(e.pointerId, { x: w.sx, y: w.sy });
    if (pointers.current.size === 2) {
      draft.current = null;
      const [a, b] = [...pointers.current.values()];
      const v = viewRef.current;
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: v.z, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, vx: v.x, vy: v.y };
      return;
    }
    const eff: WbTool = e.button === 1 ? 'pan' : tool;
    if (eff === 'pan') {
      pan.current = { sx: w.sx, sy: w.sy, vx: viewRef.current.x, vy: viewRef.current.y };
      return;
    }
    if (eff === 'laser') {
      lasers.current.push({ x: w.x, y: w.y, t: performance.now(), color: '#ef4444' });
      engine.laser(w.x, w.y, '#ef4444');
      schedule();
      return;
    }
    if (!allowed || !me) {
      if (Date.now() - warned.current > 3000) {
        warned.current = Date.now();
        toast('تخته فقط برای معلم باز است؛ برای نوشتن از معلم اجازه بگیرید.', 'info');
      }
      return;
    }
    if (eff === 'text') {
      setText({ sx: w.sx, sy: w.sy, wx: w.x, wy: w.y });
      return;
    }
    const type = eff as WbItem['type'];
    const isFree = type === 'pen' || type === 'hl' || type === 'eraser';
    draft.current = { id: uid(10), by: me.id, type, color, sw, pts: isFree ? [w.x, w.y] : [w.x, w.y, w.x, w.y] };
    lastSend.current = { t: 0, n: 0 };
    flushDraft(true);
    schedule();
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const w = toWorld(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: w.sx, y: w.sy });
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const p = pinch.current;
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const z = Math.min(6, Math.max(0.15, (p.z * d) / p.d));
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const wx = (p.cx - p.vx) / p.z;
      const wy = (p.cy - p.vy) / p.z;
      viewRef.current = { z, x: cx - wx * z, y: cy - wy * z };
      setZoomLabel(Math.round(z * 100));
      schedule();
      return;
    }
    if (pan.current) {
      viewRef.current = { ...viewRef.current, x: pan.current.vx + (w.sx - pan.current.sx), y: pan.current.vy + (w.sy - pan.current.sy) };
      schedule();
      return;
    }
    if (tool === 'laser' && (e.buttons || e.pointerType === 'mouse')) {
      const now = performance.now();
      if (now - lastLaser.current > 35) {
        lastLaser.current = now;
        lasers.current.push({ x: w.x, y: w.y, t: now, color: '#ef4444' });
        engine.laser(w.x, w.y, '#ef4444');
        schedule();
      }
      return;
    }
    const d = draft.current;
    if (!d) return;
    if (d.type === 'pen' || d.type === 'hl' || d.type === 'eraser') d.pts.push(w.x, w.y);
    else {
      let x = w.x;
      let y = w.y;
      if (e.shiftKey && (d.type === 'rect' || d.type === 'ellipse')) {
        const s = Math.max(Math.abs(x - d.pts[0]), Math.abs(y - d.pts[1]));
        x = d.pts[0] + Math.sign(x - d.pts[0] || 1) * s;
        y = d.pts[1] + Math.sign(y - d.pts[1] || 1) * s;
      }
      d.pts[2] = x;
      d.pts[3] = y;
    }
    flushDraft();
    schedule();
  };

  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    pan.current = null;
    const d = draft.current;
    if (d && pointers.current.size === 0) {
      flushDraft(true);
      undo.current.push({ page: pageRef.current.id, id: d.id });
      redo.current = [];
      draft.current = null;
      schedule();
    }
  };

  const commitText = (value: string) => {
    const t = text;
    setText(null);
    if (!t || !value.trim() || !me) return;
    const rtl = isRtlText(value);
    const size = Math.max(16, sw * 6 + 8);
    const item: WbItem = { id: uid(10), by: me.id, type: 'text', color, sw: 1, size, dir: rtl ? 'rtl' : 'ltr', text: value.trim(), pts: [rtl ? t.wx : t.wx - 240 / viewRef.current.z, t.wy] };
    engine.wbSend({ op: 'put', page: pageRef.current.id, item });
    undo.current.push({ page: pageRef.current.id, id: item.id });
    redo.current = [];
  };

  const doUndo = () => {
    const u = undo.current.pop();
    if (!u) return;
    const item = wb.pages.find((p) => p.id === u.page)?.items.find((i) => i.id === u.id);
    if (!item) return;
    redo.current.push({ page: u.page, item });
    engine.wbSend({ op: 'del', page: u.page, ids: [u.id] });
  };
  const doRedo = () => {
    const r = redo.current.pop();
    if (!r) return;
    undo.current.push({ page: r.page, id: r.item.id });
    engine.wbSend({ op: 'put', page: r.page, item: r.item });
  };

  const insertImage = async (file: File) => {
    if (!allowed || !me) return toast('اجازه نوشتن روی تخته ندارید.', 'err');
    try {
      const { src, w, h } = await fileToDataUrl(file);
      const v = viewRef.current;
      const cv = canvasRef.current!;
      const cx = (cv.clientWidth / 2 - v.x) / v.z;
      const cy = (cv.clientHeight / 2 - v.y) / v.z;
      const s = Math.min(1, 700 / Math.max(w, h));
      const item: WbItem = { id: uid(10), by: me.id, type: 'image', color: '#000', sw: 1, pts: [cx - (w * s) / 2, cy - (h * s) / 2], w: w * s, h: h * s, src };
      engine.wbSend({ op: 'put', page: pageRef.current.id, item });
      undo.current.push({ page: pageRef.current.id, id: item.id });
    } catch {
      toast('بارگذاری تصویر ممکن نشد.', 'err');
    }
  };

  const savePng = () => {
    canvasRef.current?.toBlob(async (b) => {
      if (!b) return;
      const path = await saveFile(`AvaClass-board-${wb.pages.findIndex((p) => p.id === page.id) + 1}.png`, b);
      toast(path ? `تخته ذخیره شد: ${path}` : 'تخته به‌صورت PNG ذخیره شد', 'ok');
    }, 'image/png');
  };

  const addPage = () => {
    const id = uid(6);
    engine.wbSend({ op: 'page-add', page: { id, bg: page.bg } });
    engine.wbSend({ op: 'page-go', id });
  };
  const idx = wb.pages.findIndex((p) => p.id === page.id);
  const lockedForStudents = cls.wbMode === 'teacher';

  const btn = (active: boolean) => cn('grid h-9 w-9 shrink-0 place-items-center rounded-lg transition', active ? 'bg-brand text-white' : 'text-mute hover:bg-panel2 hover:text-ink');

  return (
    <div className="flex h-full min-h-[460px] flex-col gap-2 p-2 sm:p-3">
      <div className="glass flex items-center gap-1 overflow-x-auto rounded-2xl border border-line p-1.5">
        {TOOLS.map((t) => (
          <button key={t.k} title={t.label} onClick={() => setTool(t.k)} className={btn(tool === t.k)}>
            <t.icon className="h-[18px] w-[18px]" />
          </button>
        ))}
        <span className="mx-1 h-6 w-px shrink-0 bg-line" />
        {COLORS.map((c) => (
          <button
            key={c}
            onClick={() => setColor(c)}
            className={cn('h-6 w-6 shrink-0 rounded-full border-2 transition', color === c ? 'scale-110 border-brand' : 'border-line')}
            style={{ background: c }}
            aria-label={`رنگ ${c}`}
          />
        ))}
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-7 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent" title="رنگ دلخواه" />
        <span className="mx-1 h-6 w-px shrink-0 bg-line" />
        <input type="range" min={1} max={24} value={sw} onChange={(e) => setSw(Number(e.target.value))} className="w-20 shrink-0" title={`ضخامت ${toFa(sw)}`} />
        <span className="mx-1 h-6 w-px shrink-0 bg-line" />
        <button className={btn(false)} title="بازگشت" onClick={doUndo}><Undo2 className="h-[18px] w-[18px]" /></button>
        <button className={btn(false)} title="تکرار" onClick={doRedo}><Redo2 className="h-[18px] w-[18px]" /></button>
        <button className={btn(false)} title="درج تصویر / اسلاید" onClick={() => fileRef.current?.click()}><ImagePlus className="h-[18px] w-[18px]" /></button>
        <button className={btn(false)} title="ذخیره PNG" onClick={savePng}><Download className="h-[18px] w-[18px]" /></button>
        <span className="mx-1 h-6 w-px shrink-0 bg-line" />
        <button className={btn(false)} title="بزرگ‌نمایی" onClick={() => { const c = canvasRef.current!; zoomAt(c.clientWidth / 2, c.clientHeight / 2, 1.25); }}><ZoomIn className="h-[18px] w-[18px]" /></button>
        <button className={btn(false)} title="کوچک‌نمایی" onClick={() => { const c = canvasRef.current!; zoomAt(c.clientWidth / 2, c.clientHeight / 2, 0.8); }}><ZoomOut className="h-[18px] w-[18px]" /></button>
        <button className="h-9 shrink-0 rounded-lg px-2 text-xs text-mute hover:bg-panel2" onClick={fit} title="بازنشانی نما">{toFa(zoomLabel)}٪</button>
        {isTeacher && (
          <>
            <span className="mx-1 h-6 w-px shrink-0 bg-line" />
            <button
              className={btn(!lockedForStudents)}
              title={lockedForStudents ? 'تخته قفل است (فقط معلم) — کلیک برای آزاد کردن' : 'تخته برای همه آزاد است — کلیک برای قفل'}
              onClick={() => engine.updateCls({ wbMode: lockedForStudents ? 'all' : 'teacher', wbWriters: [] })}
            >
              {lockedForStudents ? <Lock className="h-[18px] w-[18px]" /> : <Unlock className="h-[18px] w-[18px]" />}
            </button>
            <select
              className="h-9 shrink-0 rounded-lg border border-line bg-panel2 px-1.5 text-xs"
              value={page.bg}
              onChange={(e) => {
                const bg = e.target.value as WbBg;
                engine.wbSend({ op: 'page-bg', id: page.id, bg });
                if (bg === 'dark' && color === '#111827') setColor(defaultInk('dark'));
                if (bg !== 'dark' && color === '#ffffff') setColor(defaultInk('white'));
              }}
              aria-label="پس‌زمینه"
            >
              {BGS.map((b) => <option key={b.k} value={b.k}>{b.label}</option>)}
            </select>
            <button className={btn(false)} title="پاک کردن صفحه" onClick={() => engine.wbSend({ op: 'clear', page: page.id })}><Trash2 className="h-[18px] w-[18px]" /></button>
          </>
        )}
      </div>

      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 overflow-hidden rounded-2xl border border-line"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && f.type.startsWith('image/')) void insertImage(f);
        }}
      >
        <canvas
          ref={canvasRef}
          className={cn('absolute inset-0 h-full w-full touch-none', tool === 'pan' ? 'cursor-grab' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair')}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        />
        {!allowed && (
          <div className="pointer-events-none absolute start-3 top-3 flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-xs text-white">
            <Lock className="h-3 w-3" /> تخته فقط برای معلم
          </div>
        )}
        {text && (
          <textarea
            autoFocus
            dir="auto"
            placeholder="متن را بنویسید…"
            className="absolute z-10 min-h-12 w-60 resize rounded-lg border-2 border-brand bg-white/90 p-2 text-right text-black outline-none"
            style={{ left: Math.max(4, text.sx - 240), top: text.sy, color: color === '#ffffff' ? '#111' : color, fontSize: Math.max(14, (sw * 6 + 8) * viewRef.current.z) }}
            onBlur={(e) => commitText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setText(null);
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.target as HTMLTextAreaElement).blur();
            }}
          />
        )}
      </div>

      <div className="glass flex items-center gap-2 overflow-x-auto rounded-2xl border border-line p-1.5">
        <span className="shrink-0 px-2 text-xs text-mute">صفحه {toFa(idx + 1)} از {toFa(wb.pages.length)}</span>
        {wb.pages.map((p, i) => (
          <button
            key={p.id}
            disabled={!isTeacher}
            onClick={() => engine.wbSend({ op: 'page-go', id: p.id })}
            className={cn('h-9 w-9 shrink-0 rounded-lg border text-sm transition', p.id === page.id ? 'border-brand bg-brand/20 text-brand' : 'border-line text-mute', isTeacher && 'hover:border-brand')}
          >
            {toFa(i + 1)}
          </button>
        ))}
        {isTeacher && (
          <>
            <Btn size="sm" variant="soft" onClick={addPage}><Plus className="h-4 w-4" /> صفحه جدید</Btn>
            <Btn size="sm" variant="ghost" title="انتقال به قبل" disabled={idx === 0} onClick={() => engine.wbSend({ op: 'page-move', id: page.id, dir: -1 })}><ChevronRight className="h-4 w-4" /></Btn>
            <Btn size="sm" variant="ghost" title="انتقال به بعد" disabled={idx === wb.pages.length - 1} onClick={() => engine.wbSend({ op: 'page-move', id: page.id, dir: 1 })}><ChevronLeft className="h-4 w-4" /></Btn>
            <Btn size="sm" variant="ghost" disabled={wb.pages.length <= 1} onClick={() => engine.wbSend({ op: 'page-del', id: page.id })}><Trash2 className="h-4 w-4 text-rose-400" /> حذف صفحه</Btn>
          </>
        )}
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void insertImage(f); e.target.value = ''; }} />
    </div>
  );
}
