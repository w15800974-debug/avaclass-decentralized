import { saveFile } from './platform';

/** DOM elements registered by the UI so the recorder can composite the class view. */
export const stage: {
  main: HTMLVideoElement | HTMLCanvasElement | null;
  cam: HTMLVideoElement | null;
} = { main: null, cam: null };

function pickMime(): { mime: string; ext: string } {
  const list = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  for (const m of list) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return { mime: m, ext: m.includes('mp4') ? 'mp4' : 'webm' };
  }
  return { mime: '', ext: 'webm' };
}

function fit(ctx: CanvasRenderingContext2D, el: CanvasImageSource, sw: number, sh: number, x: number, y: number, w: number, h: number) {
  if (!sw || !sh) return;
  const r = Math.min(w / sw, h / sh);
  const dw = sw * r;
  const dh = sh * r;
  ctx.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

export class ClassRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private ext = 'webm';
  state: 'idle' | 'rec' | 'paused' = 'idle';

  start(audioTracks: MediaStreamTrack[]) {
    if (this.state !== 'idle') return;
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d')!;
    const draw = () => {
      ctx.fillStyle = '#0b1020';
      ctx.fillRect(0, 0, 1280, 720);
      const m = stage.main;
      if (m instanceof HTMLVideoElement && m.readyState >= 2) fit(ctx, m, m.videoWidth, m.videoHeight, 0, 0, 1280, 720);
      else if (m instanceof HTMLCanvasElement) fit(ctx, m, m.width, m.height, 0, 0, 1280, 720);
      const c = stage.cam;
      if (c && c !== m && c.readyState >= 2 && c.videoWidth) {
        ctx.save();
        ctx.fillStyle = '#000';
        ctx.fillRect(1280 - 340, 720 - 200, 330, 190);
        fit(ctx, c, c.videoWidth, c.videoHeight, 1280 - 340, 720 - 200, 330, 190);
        ctx.restore();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = '16px Vazirmatn Variable, sans-serif';
      ctx.fillText('AvaClass', 16, 704);
    };
    draw();
    this.timer = setInterval(draw, 40);
    const stream = canvas.captureStream(25);
    audioTracks.forEach((t) => stream.addTrack(t.clone()));
    const { mime, ext } = pickMime();
    this.ext = ext;
    this.chunks = [];
    this.rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2_500_000 } : undefined);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start(1000);
    this.state = 'rec';
  }
  pause() {
    if (this.state === 'rec') {
      this.rec?.pause();
      this.state = 'paused';
    }
  }
  resume() {
    if (this.state === 'paused') {
      this.rec?.resume();
      this.state = 'rec';
    }
  }
  async stopAndSave(code: string): Promise<string | null> {
    if (!this.rec || this.state === 'idle') return null;
    const rec = this.rec;
    const done = new Promise<void>((r) => (rec.onstop = () => r()));
    rec.stop();
    await done;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    rec.stream.getTracks().forEach((t) => t.stop());
    this.state = 'idle';
    const blob = new Blob(this.chunks, { type: this.ext === 'mp4' ? 'video/mp4' : 'video/webm' });
    this.chunks = [];
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const path = await saveFile(`AvaClass-${code}-${stamp}.${this.ext}`, blob);
    return path ?? 'downloads';
  }
}

export const recorder = new ClassRecorder();
