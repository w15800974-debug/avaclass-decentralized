import { useEffect, useRef, useState } from 'react';
import {
  Camera, CameraOff, Circle, Columns2, Hand, Layers, Maximize2, Mic, MicOff, MonitorUp, MonitorX, Pause, Play, Settings2, Square, Volume2, VolumeX,
} from 'lucide-react';
import { useApp } from '../store';
import { engine } from '../p2p/engine';
import { media, QUALITY } from '../p2p/media';
import { stage, recorder } from '../lib/recorder';
import { Btn } from './ui';
import { cn } from '../utils/cn';
import type { LayoutKey, QualityKey } from '../p2p/types';

function Meter() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (ref.current) ref.current.style.width = `${Math.round(media.level() * 100)}%`;
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="h-2 w-20 overflow-hidden rounded-full bg-line" title="سطح صدای میکروفون">
      <div ref={ref} className="h-full w-0 bg-gradient-to-l from-rose-500 via-amber-400 to-emerald-400 transition-[width] duration-75" />
    </div>
  );
}

export default function Stage() {
  const cls = useApp((s) => s.cls);
  const me = useApp((s) => s.me);
  const peers = useApp((s) => s.peers);
  const session = useApp((s) => s.session);
  const recording = useApp((s) => s.recording);
  const teacherOnline = useApp((s) => s.teacherOnline);
  const toast = useApp((s) => s.toast);
  useApp((s) => s.mediaVersion);
  const isTeacher = session?.role === 'teacher';

  const screenRef = useRef<HTMLVideoElement>(null);
  const camRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [needAudioTap, setNeedAudioTap] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [devs, setDevs] = useState<{ cams: MediaDeviceInfo[]; mics: MediaDeviceInfo[] }>({ cams: [], mics: [] });
  const [camId, setCamId] = useState('');
  const [micId, setMicId] = useState('');
  const [busy, setBusy] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  const cam = engine.getStream('cam');
  const screen = engine.getStream('screen');
  const remoteAudio = engine.getStream('audio');

  // attach streams
  useEffect(() => {
    const attach = (el: HTMLVideoElement | null, st: MediaStream | null) => {
      if (!el) return;
      if (el.srcObject !== st) el.srcObject = st;
      if (st) void el.play().catch(() => undefined);
    };
    attach(camRef.current, cam);
    attach(screenRef.current, screen);
    const a = audioRef.current;
    if (a) {
      if (a.srcObject !== remoteAudio) a.srcObject = remoteAudio;
      if (remoteAudio) a.play().then(() => setNeedAudioTap(false)).catch(() => setNeedAudioTap(true));
    }
  });

  // register elements for the recorder
  useEffect(() => {
    const mainIsCam = !cls.screenOn || cls.layout === 'pip';
    stage.main = cls.screenOn || cls.camOn ? (mainIsCam && cls.camOn ? camRef.current : screenRef.current) : null;
    stage.cam = cls.camOn ? camRef.current : null;
    return () => {
      stage.main = null;
      stage.cam = null;
    };
  }, [cls.screenOn, cls.camOn, cls.layout]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted]);

  const loadDevices = async () => {
    setDevs(await media.listDevices());
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error && e.message ? `خطا: ${e.message}` : 'دسترسی به دستگاه ممکن نشد', 'err');
    } finally {
      setBusy('');
      void loadDevices();
    }
  };

  const toggleCam = () =>
    run('cam', async () => {
      if (media.camStream) media.stopCam();
      else await media.startCam(camId || undefined);
    });
  const toggleMic = () =>
    run('mic', async () => {
      if (!media.hasMic()) await media.startMic(micId || undefined);
      else media.setMicEnabled(!media.micEnabled);
    });
  const toggleScreen = () =>
    run('screen', async () => {
      if (media.screenStream) media.stopScreen();
      else await media.startScreen();
    });

  const startRec = () => {
    const tracks = isTeacher ? (media.dest?.stream.getAudioTracks() ?? []) : (engine.getStream('audio')?.getAudioTracks() ?? []);
    try {
      recorder.start(tracks);
      useApp.setState({ recording: 'rec' });
      toast('ضبط محلی کلاس شروع شد', 'ok');
    } catch {
      toast('ضبط در این دستگاه پشتیبانی نمی‌شود', 'err');
    }
  };
  const pauseRec = () => {
    if (recorder.state === 'rec') {
      recorder.pause();
      useApp.setState({ recording: 'paused' });
    } else {
      recorder.resume();
      useApp.setState({ recording: 'rec' });
    }
  };
  const stopRec = async () => {
    const path = await recorder.stopAndSave(session?.code ?? 'class');
    useApp.setState({ recording: 'idle' });
    toast(path && path !== 'downloads' ? `ضبط ذخیره شد: ${path}` : 'فایل ضبط ذخیره شد', 'ok');
  };

  const showScreen = cls.screenOn;
  const showCam = cls.camOn;
  const both = showScreen && showCam;
  const tileClass = (kind: 'screen' | 'cam') => {
    if (!(kind === 'screen' ? showScreen : showCam)) return 'hidden';
    if (!both) return 'absolute inset-0';
    if (cls.layout === 'grid') return kind === 'screen' ? 'absolute inset-y-0 start-0 w-1/2 p-1' : 'absolute inset-y-0 end-0 w-1/2 p-1';
    const mainKind = cls.layout === 'pip' ? 'cam' : 'screen';
    if (kind === mainKind) return 'absolute inset-0';
    return cn(
      'absolute z-10 aspect-video w-1/4 min-w-[120px] overflow-hidden rounded-xl shadow-2xl ring-2 ring-white/25',
      cls.layout === 'pip' ? 'bottom-3 end-3' : 'start-3 top-3',
    );
  };

  const speakers = cls.speakers.map((id) => peers[id]?.name ?? '…');
  const handUp = !!me && cls.hands.some((h) => h.id === me.id);
  const iAmSpeaker = !!me && cls.speakers.includes(me.id);
  const canShare = !!(navigator.mediaDevices as MediaDevices & { getDisplayMedia?: unknown }).getDisplayMedia;

  return (
    <div className="flex h-full min-h-[420px] flex-col gap-3 p-2 sm:p-3">
      <div ref={wrapRef} className="relative min-h-0 flex-1 overflow-hidden rounded-2xl border border-line bg-black">
        <div className={tileClass('screen')}>
          <video ref={screenRef} muted playsInline autoPlay className="h-full w-full rounded-lg bg-black object-contain" />
          <span className="absolute bottom-2 start-2 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-white">اشتراک صفحه</span>
        </div>
        <div className={tileClass('cam')}>
          <video ref={camRef} muted playsInline autoPlay className={cn('h-full w-full rounded-lg bg-neutral-950 object-contain', isTeacher && '[transform:scaleX(-1)]')} />
          <span className="absolute bottom-2 start-2 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-white">دوربین معلم</span>
        </div>

        {!showCam && !showScreen && (
          <div className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_center,rgba(99,102,241,0.18),transparent_60%)] p-6 text-center">
            <div className="max-w-sm space-y-3">
              <img src="favicon.png" alt="" className="mx-auto h-20 w-20 rounded-3xl opacity-90" />
              <h2 className="text-xl font-black text-white">{isTeacher ? 'کلاس آماده است' : teacherOnline ? 'منتظر شروع پخش توسط معلم' : 'در انتظار معلم'}</h2>
              <p className="text-sm leading-7 text-slate-300">
                {isTeacher ? 'دوربین، میکروفون یا اشتراک صفحه را از نوار پایین روشن کنید. کد کلاس را برای دانش‌آموزان بفرستید.' : 'به‌محض روشن شدن دوربین یا اشتراک صفحه، تصویر اینجا نمایش داده می‌شود. می‌توانید تخته و گفتگو را ببینید.'}
              </p>
            </div>
          </div>
        )}

        {speakers.length > 0 && (
          <div className="absolute start-3 top-3 z-20 flex flex-wrap gap-1.5">
            {speakers.map((n, i) => (
              <span key={i} className="flex items-center gap-1 rounded-full bg-emerald-600/90 px-2.5 py-1 text-xs text-white shadow">
                <Mic className="h-3 w-3" /> {n}
              </span>
            ))}
          </div>
        )}
        {recording !== 'idle' && (
          <span className="absolute end-3 top-3 z-20 flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-1 text-xs text-white">
            <Circle className={cn('h-2.5 w-2.5 fill-white', recording === 'rec' && 'animate-pulse')} />
            {recording === 'rec' ? 'در حال ضبط' : 'ضبط متوقف موقت'}
          </span>
        )}
        <button
          className="absolute bottom-3 end-3 z-20 hidden rounded-lg bg-black/50 p-1.5 text-white hover:bg-black/70 sm:block"
          onClick={() => void wrapRef.current?.requestFullscreen?.().catch(() => undefined)}
          title="تمام‌صفحه"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <audio ref={audioRef} autoPlay playsInline />
        {needAudioTap && !isTeacher && (
          <button
            className="absolute inset-x-0 bottom-14 z-30 mx-auto w-fit rounded-full bg-brand px-4 py-2 text-sm text-white shadow-xl"
            onClick={() => audioRef.current?.play().then(() => setNeedAudioTap(false))}
          >
            🔊 برای شنیدن صدا ضربه بزنید
          </button>
        )}
      </div>

      {/* controls */}
      <div className="glass flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-line p-2">
        {isTeacher ? (
          <>
            <Btn variant={media.hasMic() && media.micEnabled ? 'ok' : 'soft'} onClick={toggleMic} disabled={busy === 'mic'}>
              {media.hasMic() && media.micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              <span className="hidden sm:inline">{media.hasMic() ? (media.micEnabled ? 'میکروفون روشن' : 'میکروفون خاموش') : 'روشن کردن میکروفون'}</span>
            </Btn>
            <Meter />
            <Btn variant={cls.camOn ? 'ok' : 'soft'} onClick={toggleCam} disabled={busy === 'cam'}>
              {cls.camOn ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
              <span className="hidden sm:inline">دوربین</span>
            </Btn>
            {canShare && (
              <Btn variant={cls.screenOn ? 'ok' : 'soft'} onClick={toggleScreen} disabled={busy === 'screen'}>
                {cls.screenOn ? <MonitorX className="h-4 w-4" /> : <MonitorUp className="h-4 w-4" />}
                <span className="hidden sm:inline">{cls.screenOn ? 'توقف اشتراک' : 'اشتراک صفحه / پنجره'}</span>
              </Btn>
            )}
            <select
              className="h-10 rounded-xl border border-line bg-panel2 px-2 text-xs"
              value={cls.quality}
              onChange={(e) => engine.updateCls({ quality: e.target.value as QualityKey })}
              aria-label="کیفیت ارسال"
            >
              {(Object.keys(QUALITY) as QualityKey[]).map((q) => (
                <option key={q} value={q}>{QUALITY[q].label}</option>
              ))}
            </select>
            <div className="flex overflow-hidden rounded-xl border border-line">
              {([
                ['focus', 'تمرکز روی صفحه', Maximize2],
                ['pip', 'تصویر در تصویر', Layers],
                ['grid', 'شبکه‌ای', Columns2],
              ] as [LayoutKey, string, typeof Layers][]).map(([k, label, Icon]) => (
                <button key={k} title={label} onClick={() => engine.updateCls({ layout: k })} className={cn('grid h-10 w-10 place-items-center transition', cls.layout === k ? 'bg-brand text-white' : 'bg-panel2 text-mute hover:text-ink')}>
                  <Icon className="h-4 w-4" />
                </button>
              ))}
            </div>
            <Btn variant="ghost" size="icon" onClick={() => { setDevOpen(!devOpen); void loadDevices(); }} title="انتخاب دستگاه‌ها">
              <Settings2 className="h-4 w-4" />
            </Btn>
          </>
        ) : (
          <>
            <Btn variant={handUp ? 'primary' : 'soft'} onClick={() => engine.raiseHand(!handUp)} disabled={iAmSpeaker}>
              <Hand className="h-4 w-4" /> {handUp ? 'پایین آوردن دست' : 'بالا بردن دست'}
            </Btn>
            {iAmSpeaker && <span className="flex items-center gap-1 rounded-xl bg-emerald-600/20 px-3 py-2 text-xs text-emerald-400"><Mic className="h-4 w-4" /> میکروفون شما فعال است</span>}
            <Btn variant="ghost" size="icon" onClick={() => setMuted(!muted)}>{muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}</Btn>
            <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-24" aria-label="بلندی صدا" />
          </>
        )}
        <span className="mx-1 hidden h-6 w-px bg-line sm:block" />
        {recording === 'idle' ? (
          <Btn variant="soft" onClick={startRec} title="ضبط محلی کلاس"><Circle className="h-4 w-4 fill-rose-500 text-rose-500" /><span className="hidden sm:inline">ضبط</span></Btn>
        ) : (
          <>
            <Btn variant="soft" onClick={pauseRec}>{recording === 'rec' ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</Btn>
            <Btn variant="danger" onClick={stopRec}><Square className="h-4 w-4" /> ذخیره</Btn>
          </>
        )}
      </div>

      {isTeacher && devOpen && (
        <div className="slide-up grid gap-2 rounded-2xl border border-line bg-panel p-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs text-mute">دوربین
            <select className="h-10 w-full rounded-xl border border-line bg-panel2 px-2 text-sm text-ink" value={camId} onChange={(e) => { setCamId(e.target.value); if (media.camStream) void run('cam', () => media.startCam(e.target.value || undefined)); }}>
              <option value="">پیش‌فرض</option>
              {devs.cams.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'دوربین'}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs text-mute">میکروفون
            <select className="h-10 w-full rounded-xl border border-line bg-panel2 px-2 text-sm text-ink" value={micId} onChange={(e) => { setMicId(e.target.value); if (media.hasMic()) void run('mic', () => media.startMic(e.target.value || undefined)); }}>
              <option value="">پیش‌فرض</option>
              {devs.mics.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'میکروفون'}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
