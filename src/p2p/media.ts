import type { QualityKey } from './types';

export const QUALITY: Record<QualityKey, { w: number; h: number; fps: number; bitrate: number; label: string }> = {
  '360': { w: 640, h: 360, fps: 15, bitrate: 450_000, label: 'کم‌مصرف ۳۶۰p' },
  '720': { w: 1280, h: 720, fps: 24, bitrate: 1_500_000, label: 'استاندارد ۷۲۰p' },
  '1080': { w: 1920, h: 1080, fps: 30, bitrate: 3_500_000, label: 'باکیفیت ۱۰۸۰p' },
};

interface StudentSrc {
  src: MediaStreamAudioSourceNode;
  gain: GainNode;
  el: HTMLAudioElement;
}

/**
 * LocalMedia: teacher-side studio. Camera, microphone, screen share and the Web Audio mixer
 * (teacher mic + screen audio + speaking students -> one mixed Opus track for the whole class).
 */
export class LocalMedia {
  ctx: AudioContext | null = null;
  dest: MediaStreamAudioDestinationNode | null = null;
  private micStream: MediaStream | null = null;
  private micSrc: MediaStreamAudioSourceNode | null = null;
  private micGain: GainNode | null = null;
  private screenSrc: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuf: Uint8Array<ArrayBuffer> | null = null;
  camStream: MediaStream | null = null;
  screenStream: MediaStream | null = null;
  micEnabled = true;
  private students = new Map<string, StudentSrc>();
  onChange: () => void = () => undefined;
  quality: QualityKey = '720';

  initAudio() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor();
    this.dest = this.ctx.createMediaStreamDestination();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyserBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    void this.ctx.resume();
  }

  getTrack(slot: 0 | 1 | 2): MediaStreamTrack | null {
    if (slot === 0) return this.dest?.stream.getAudioTracks()[0] ?? null;
    if (slot === 1) return this.camStream?.getVideoTracks()[0] ?? null;
    return this.screenStream?.getVideoTracks()[0] ?? null;
  }

  getStream(kind: 'cam' | 'screen'): MediaStream | null {
    return kind === 'cam' ? this.camStream : this.screenStream;
  }

  async listDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return {
        cams: all.filter((d) => d.kind === 'videoinput'),
        mics: all.filter((d) => d.kind === 'audioinput'),
      };
    } catch {
      return { cams: [], mics: [] };
    }
  }

  async startCam(deviceId?: string) {
    this.stopCam();
    const q = QUALITY[this.quality];
    this.camStream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: q.w },
        height: { ideal: q.h },
        frameRate: { ideal: q.fps },
      },
    });
    this.onChange();
  }
  stopCam() {
    this.camStream?.getTracks().forEach((t) => t.stop());
    this.camStream = null;
    this.onChange();
  }

  async startMic(deviceId?: string) {
    this.initAudio();
    this.stopMic();
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const ctx = this.ctx!;
    this.micSrc = ctx.createMediaStreamSource(this.micStream);
    this.micGain = ctx.createGain();
    this.micGain.gain.value = this.micEnabled ? 1 : 0;
    this.micSrc.connect(this.micGain);
    this.micGain.connect(this.dest!);
    this.micSrc.connect(this.analyser!);
    this.onChange();
  }
  stopMic() {
    this.micSrc?.disconnect();
    this.micGain?.disconnect();
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.micSrc = null;
    this.micGain = null;
  }
  hasMic() {
    return !!this.micStream;
  }
  setMicEnabled(on: boolean) {
    this.micEnabled = on;
    if (this.micGain) this.micGain.gain.value = on ? 1 : 0;
    this.onChange();
  }
  level(): number {
    if (!this.analyser || !this.analyserBuf || !this.micStream || !this.micEnabled) return 0;
    this.analyser.getByteTimeDomainData(this.analyserBuf);
    let peak = 0;
    for (let i = 0; i < this.analyserBuf.length; i++) peak = Math.max(peak, Math.abs(this.analyserBuf[i] - 128));
    return Math.min(1, peak / 64);
  }

  async startScreen() {
    this.initAudio();
    this.stopScreen();
    const q = QUALITY[this.quality];
    const md = navigator.mediaDevices as MediaDevices & {
      getDisplayMedia?: (c: unknown) => Promise<MediaStream>;
    };
    if (!md.getDisplayMedia) throw new Error('اشتراک صفحه در این دستگاه پشتیبانی نمی‌شود');
    this.screenStream = await md.getDisplayMedia({
      video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps } },
      audio: true,
    });
    const vt = this.screenStream.getVideoTracks()[0];
    vt.onended = () => this.stopScreen();
    if (this.screenStream.getAudioTracks().length && this.ctx && this.dest) {
      this.screenSrc = this.ctx.createMediaStreamSource(new MediaStream(this.screenStream.getAudioTracks()));
      this.screenSrc.connect(this.dest);
    }
    this.onChange();
  }
  stopScreen() {
    this.screenSrc?.disconnect();
    this.screenSrc = null;
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.screenStream = null;
    this.onChange();
  }

  /** Mixes a speaking student's voice into the class audio and lets the teacher hear them. */
  addStudent(id: string, stream: MediaStream) {
    this.initAudio();
    this.removeStudent(id);
    const ctx = this.ctx!;
    // Chrome only delivers remote WebRTC audio to WebAudio when the stream is attached to a media element
    const el = new Audio();
    el.muted = true;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    const src = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    gain.gain.value = 1;
    src.connect(gain);
    gain.connect(this.dest!); // to the class
    gain.connect(ctx.destination); // monitoring for the teacher
    this.students.set(id, { src, gain, el });
  }
  removeStudent(id: string) {
    const s = this.students.get(id);
    if (!s) return;
    s.src.disconnect();
    s.gain.disconnect();
    s.el.srcObject = null;
    this.students.delete(id);
  }

  async applyQuality(q: QualityKey) {
    this.quality = q;
    const spec = QUALITY[q];
    for (const s of [this.camStream, this.screenStream]) {
      const t = s?.getVideoTracks()[0];
      if (t) {
        try {
          await t.applyConstraints({ width: { ideal: spec.w }, height: { ideal: spec.h }, frameRate: { ideal: spec.fps } });
        } catch {
          /* device may not support */
        }
      }
    }
  }

  stopAll() {
    this.stopCam();
    this.stopScreen();
    this.stopMic();
    [...this.students.keys()].forEach((id) => this.removeStudent(id));
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.dest = null;
    this.analyser = null;
  }
}

export const media = new LocalMedia();
