import type { ClassState } from '../p2p/types';

export type WbBg = 'white' | 'grid' | 'lines' | 'dark';
export type WbTool =
  | 'pen'
  | 'hl'
  | 'eraser'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'laser'
  | 'pan';

export interface WbItem {
  id: string;
  by: string;
  type: 'pen' | 'hl' | 'eraser' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'image';
  color: string;
  sw: number;
  pts: number[];
  text?: string;
  size?: number;
  dir?: 'rtl' | 'ltr';
  w?: number;
  h?: number;
  src?: string;
}
export interface WbPage {
  id: string;
  bg: WbBg;
  items: WbItem[];
}
export interface WbState {
  pages: WbPage[];
  current: string;
}

export type WbOp =
  | { op: 'seg'; page: string; item: Omit<WbItem, 'pts'>; pts: number[] }
  | { op: 'put'; page: string; item: WbItem }
  | { op: 'del'; page: string; ids: string[] }
  | { op: 'clear'; page: string }
  | { op: 'page-add'; page: { id: string; bg: WbBg } }
  | { op: 'page-del'; id: string }
  | { op: 'page-bg'; id: string; bg: WbBg }
  | { op: 'page-go'; id: string }
  | { op: 'page-move'; id: string; dir: -1 | 1 };

function lastIdx(items: WbItem[], id: string): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].id === id) return i;
  return -1;
}

export const initialWb = (): WbState => ({ pages: [{ id: 'p1', bg: 'white', items: [] }], current: 'p1' });

export const isPageOp = (op: WbOp) =>
  op.op === 'page-add' || op.op === 'page-del' || op.op === 'page-bg' || op.op === 'page-go' || op.op === 'page-move' || op.op === 'clear';

export function canWrite(cls: ClassState, id: string): boolean {
  if (id === cls.teacherId) return true;
  if (cls.wbMode === 'all') return true;
  if (cls.wbMode === 'selected') return cls.wbWriters.includes(id);
  return false;
}

/** Pure reducer used identically by every participant -> deterministic convergence. */
export function applyWbOp(wb: WbState, op: WbOp, from: string, cls: ClassState): WbState {
  const teacher = from === cls.teacherId;
  const mapPage = (pid: string, fn: (p: WbPage) => WbPage): WbState => ({
    ...wb,
    pages: wb.pages.map((p) => (p.id === pid ? fn(p) : p)),
  });
  switch (op.op) {
    case 'seg': {
      if (!canWrite(cls, from)) return wb;
      return mapPage(op.page, (p) => {
        const idx = lastIdx(p.items, op.item.id);
        if (idx === -1) return { ...p, items: [...p.items, { ...op.item, pts: op.pts }] };
        const items = p.items.slice();
        items[idx] = { ...items[idx], pts: items[idx].pts.concat(op.pts) };
        return { ...p, items };
      });
    }
    case 'put': {
      if (!canWrite(cls, from)) return wb;
      return mapPage(op.page, (p) => {
        const idx = lastIdx(p.items, op.item.id);
        if (idx === -1) return { ...p, items: [...p.items, op.item] };
        const items = p.items.slice();
        items[idx] = op.item;
        return { ...p, items };
      });
    }
    case 'del':
      return mapPage(op.page, (p) => ({
        ...p,
        items: p.items.filter((i) => !op.ids.includes(i.id) || (!teacher && i.by !== from)),
      }));
    case 'clear':
      if (!teacher) return wb;
      return mapPage(op.page, (p) => ({ ...p, items: [] }));
    case 'page-add':
      if (!teacher || wb.pages.some((p) => p.id === op.page.id)) return wb;
      return { ...wb, pages: [...wb.pages, { ...op.page, items: [] }] };
    case 'page-del': {
      if (!teacher || wb.pages.length <= 1) return wb;
      const pages = wb.pages.filter((p) => p.id !== op.id);
      return { pages, current: wb.current === op.id ? pages[Math.max(0, wb.pages.findIndex((p) => p.id === op.id) - 1)].id : wb.current };
    }
    case 'page-bg':
      if (!teacher) return wb;
      return mapPage(op.id, (p) => ({ ...p, bg: op.bg }));
    case 'page-go':
      if (!teacher || !wb.pages.some((p) => p.id === op.id)) return wb;
      return { ...wb, current: op.id };
    case 'page-move': {
      if (!teacher) return wb;
      const i = wb.pages.findIndex((p) => p.id === op.id);
      const j = i + op.dir;
      if (i < 0 || j < 0 || j >= wb.pages.length) return wb;
      const pages = wb.pages.slice();
      [pages[i], pages[j]] = [pages[j], pages[i]];
      return { ...wb, pages };
    }
  }
  return wb;
}

export function mergeWb(local: WbState, remote: WbState): WbState {
  const pages = local.pages.map((lp) => {
    const rp = remote.pages.find((p) => p.id === lp.id);
    if (!rp) return lp;
    const have = new Set(lp.items.map((i) => i.id));
    const extra = rp.items.filter((i) => !have.has(i.id));
    return { ...lp, bg: rp.bg, items: extra.length ? [...extra, ...lp.items] : lp.items };
  });
  remote.pages.forEach((rp) => {
    if (!pages.some((p) => p.id === rp.id)) pages.push(rp);
  });
  // keep remote order
  const order = remote.pages.map((p) => p.id);
  const rank = (id: string) => (order.indexOf(id) === -1 ? 999 : order.indexOf(id));
  pages.sort((a, b) => rank(a.id) - rank(b.id));
  return { pages, current: remote.pages.some((p) => p.id === remote.current) ? remote.current : local.current };
}

/* ---------------- rendering ---------------- */
export interface View {
  x: number;
  y: number;
  z: number;
}

export function bgColor(bg: WbBg): string {
  return bg === 'dark' ? '#1c2b25' : '#ffffff';
}
export function defaultInk(bg: WbBg): string {
  return bg === 'dark' ? '#f8fafc' : '#111827';
}

export function drawBackground(ctx: CanvasRenderingContext2D, bg: WbBg, view: View, w: number, h: number) {
  ctx.save();
  ctx.fillStyle = bgColor(bg);
  ctx.fillRect(0, 0, w, h);
  if (bg === 'grid' || bg === 'lines') {
    const step = 40 * view.z;
    if (step > 6) {
      ctx.strokeStyle = bg === 'grid' ? '#dbe2ea' : '#bcd3f5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const ox = ((view.x % step) + step) % step;
      const oy = ((view.y % step) + step) % step;
      if (bg === 'grid') for (let x = ox; x < w; x += step) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
      for (let y = oy; y < h; y += step) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
      ctx.stroke();
    }
  } else if (bg === 'dark') {
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let i = 0; i < 6; i++) ctx.fillRect(0, (h / 6) * i, w, h / 12);
  }
  ctx.restore();
}

const imgCache = new Map<string, HTMLImageElement>();
let onImageLoad: (() => void) | null = null;
export function setImageLoadHandler(fn: (() => void) | null) {
  onImageLoad = fn;
}

function strokePath(ctx: CanvasRenderingContext2D, pts: number[]) {
  ctx.beginPath();
  if (pts.length === 2) {
    ctx.moveTo(pts[0], pts[1]);
    ctx.lineTo(pts[0] + 0.01, pts[1] + 0.01);
  } else {
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length - 2; i += 2) {
      const mx = (pts[i] + pts[i + 2]) / 2;
      const my = (pts[i + 1] + pts[i + 3]) / 2;
      ctx.quadraticCurveTo(pts[i], pts[i + 1], mx, my);
    }
    ctx.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
  }
  ctx.stroke();
}

export function drawItem(ctx: CanvasRenderingContext2D, it: WbItem) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = it.color;
  ctx.fillStyle = it.color;
  ctx.lineWidth = it.sw;
  const p = it.pts;
  switch (it.type) {
    case 'pen':
      if (p.length >= 2) strokePath(ctx, p);
      break;
    case 'hl':
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = it.sw * 4;
      ctx.lineCap = 'butt';
      if (p.length >= 2) strokePath(ctx, p);
      break;
    case 'eraser':
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = it.sw * 4;
      ctx.strokeStyle = '#000';
      if (p.length >= 2) strokePath(ctx, p);
      break;
    case 'line':
    case 'arrow': {
      if (p.length < 4) break;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[2], p[3]);
      ctx.stroke();
      if (it.type === 'arrow') {
        const ang = Math.atan2(p[3] - p[1], p[2] - p[0]);
        const len = 12 + it.sw * 2;
        ctx.beginPath();
        ctx.moveTo(p[2], p[3]);
        ctx.lineTo(p[2] - len * Math.cos(ang - Math.PI / 7), p[3] - len * Math.sin(ang - Math.PI / 7));
        ctx.moveTo(p[2], p[3]);
        ctx.lineTo(p[2] - len * Math.cos(ang + Math.PI / 7), p[3] - len * Math.sin(ang + Math.PI / 7));
        ctx.stroke();
      }
      break;
    }
    case 'rect':
      if (p.length >= 4) ctx.strokeRect(Math.min(p[0], p[2]), Math.min(p[1], p[3]), Math.abs(p[2] - p[0]), Math.abs(p[3] - p[1]));
      break;
    case 'ellipse':
      if (p.length >= 4) {
        ctx.beginPath();
        ctx.ellipse((p[0] + p[2]) / 2, (p[1] + p[3]) / 2, Math.abs(p[2] - p[0]) / 2 || 0.1, Math.abs(p[3] - p[1]) / 2 || 0.1, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    case 'text': {
      const size = it.size ?? 28;
      ctx.font = `600 ${size}px "Vazirmatn Variable", Vazirmatn, Tahoma, sans-serif`;
      ctx.textBaseline = 'top';
      (ctx as unknown as { direction: string }).direction = it.dir ?? 'rtl';
      ctx.textAlign = 'start';
      (it.text ?? '').split('\n').forEach((line, i) => ctx.fillText(line, p[0], p[1] + i * size * 1.6));
      break;
    }
    case 'image': {
      if (!it.src) break;
      let img = imgCache.get(it.id);
      if (!img) {
        img = new Image();
        img.onload = () => onImageLoad?.();
        img.src = it.src;
        imgCache.set(it.id, img);
      }
      if (img.complete && img.naturalWidth) ctx.drawImage(img, p[0], p[1], it.w ?? img.naturalWidth, it.h ?? img.naturalHeight);
      break;
    }
  }
  ctx.restore();
}

export function drawItems(ctx: CanvasRenderingContext2D, items: WbItem[]) {
  for (const it of items) drawItem(ctx, it);
}

/** Hit-test used by the "select/delete own item" feature of the eraser's click. */
export function itemBounds(it: WbItem): [number, number, number, number] {
  if (it.type === 'text') {
    const size = it.size ?? 28;
    const lines = (it.text ?? '').split('\n');
    const w = Math.max(...lines.map((l) => l.length)) * size * 0.55;
    return it.dir === 'ltr' ? [it.pts[0], it.pts[1], it.pts[0] + w, it.pts[1] + lines.length * size * 1.6] : [it.pts[0] - w, it.pts[1], it.pts[0], it.pts[1] + lines.length * size * 1.6];
  }
  if (it.type === 'image') return [it.pts[0], it.pts[1], it.pts[0] + (it.w ?? 0), it.pts[1] + (it.h ?? 0)];
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < it.pts.length; i += 2) {
    x1 = Math.min(x1, it.pts[i]); x2 = Math.max(x2, it.pts[i]);
    y1 = Math.min(y1, it.pts[i + 1]); y2 = Math.max(y2, it.pts[i + 1]);
  }
  const pad = it.sw + 4;
  return [x1 - pad, y1 - pad, x2 + pad, y2 + pad];
}
