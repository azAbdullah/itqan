import { useEffect, useRef, useState } from 'preact/hooks';
import { surahsOn } from '../../domain/quran';
import { Button, Dialog, Note, useApp } from '../components';
import { num } from '../lib/format';
import {
  afterPlay, audioSeconds, keepListenRate, keepOutput, keepRepeats, MAX_REPEATS, pageAudio, savedListenRate, savedOutput, savedRepeats,
} from '../lib/recitation';
import { RATES } from '../lib/recordings';

const clock = (s: number) => (Number.isFinite(s) ? `${num(Math.floor(s / 60))}:${num(Math.floor(s % 60)).padStart(2, '٠')}` : '٠:٠٠');
/** Choosing the output works only where the browser allows it (computers); on phones the system picks it. */
const canPickOutput = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

/** «الاستماع إلى القارئ»: today's pages from the device, each repeated, then the step is marked. */
export function ListenSheet({ pages, onDone, onClose }: { pages: number[]; onDone: () => void; onClose: () => void }) {
  const { store } = useApp(), kv = store.deps.local;
  const ref = useRef<HTMLAudioElement>(null);
  const [at, setAt] = useState({ page: 0, round: 1 });
  const [url, setUrl] = useState<string | null | 'missing'>(null);
  const [playing, setPlaying] = useState(false), [auto, setAuto] = useState(false);
  const [pos, setPos] = useState(0), [length, setLength] = useState(0);
  const [rate, setRate] = useState(() => savedListenRate(kv)), [repeats, setRepeats] = useState(() => savedRepeats(kv));
  const [output, setOutput] = useState(() => savedOutput(kv)), [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const page = pages[at.page]!;

  useEffect(() => {
    let made: string | null = null;
    setUrl(null);
    void pageAudio(page).then((b) => { made = b ? URL.createObjectURL(b) : null; setLength(b ? audioSeconds(b.size) : 0); setUrl(made ?? 'missing'); }, () => setUrl('missing'));
    return () => { if (made) URL.revokeObjectURL(made); };
  }, [page]);
  useEffect(() => { const a = ref.current; if (a) { a.preservesPitch = true; a.playbackRate = rate; } }, [rate, url]);
  useEffect(() => {
    if (!canPickOutput) return;
    const find = () => void navigator.mediaDevices?.enumerateDevices?.().then((all) => setOutputs(all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== '')), () => setOutputs([]));
    find();
    navigator.mediaDevices?.addEventListener?.('devicechange', find);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', find);
  }, []);
  useEffect(() => {
    const a = ref.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    // A device that is gone falls back to the default one.
    if (canPickOutput && a?.setSinkId) void a.setSinkId(output).catch(() => a.setSinkId!(''));
  }, [output, url]);

  const ended = () => {
    const next = afterPlay(at, pages.length, repeats);
    if (next === 'done') { setPlaying(false); setAuto(false); setAt({ page: at.page, round: 1 }); onDone(); return; }
    setAt(next);
    if (next.page === at.page) { ref.current!.currentTime = 0; void ref.current!.play(); } else setAuto(true);
  };
  const toggle = () => { const a = ref.current!; if (a.paused) void a.play(); else a.pause(); };
  const pickRate = (r: number) => { setRate(r); keepListenRate(kv, r); };
  const pickRepeats = (n: number) => { const v = Math.min(MAX_REPEATS, Math.max(1, n)); setRepeats(v); keepRepeats(kv, v); };
  const pickOutput = (id: string) => { setOutput(id); keepOutput(kv, id); };

  return (
    <Dialog sheet title={`الاستماع إلى القارئ، الوجه ${pages.map(num).join('، ')}`} onClose={onClose}>
      {pages.length > 1 && <div class="chips">{pages.map((p, i) => <button type="button" key={p} class="chip" aria-pressed={i === at.page} onClick={() => { setAuto(false); setAt({ page: i, round: 1 }); }}>صفحة {num(p)}</button>)}</div>}
      {url === 'missing' ? (
        <Note tone="plain"><p>صفحة {num(page)} ليست على جهازك. نزّل سورة {surahsOn(page)[0]} من <a href="#/recitations" onClick={onClose}>التلاوات</a>.</p></Note>
      ) : url && (
        <>
          <audio ref={ref} src={url} preload="auto" autoplay={auto}
            onPlay={(e) => { e.currentTarget.playbackRate = rate; setPlaying(true); }} onPause={() => setPlaying(false)} onEnded={ended}
            onTimeUpdate={(e) => setPos(Math.min(e.currentTarget.currentTime, length))} />
          <p class="hint">صفحة {num(page)}، المرة {num(at.round)} من {num(repeats)}</p>
          <input type="range" min={0} max={length || 0} step={1} value={pos} aria-label="موضع التلاوة"
            onInput={(e) => { ref.current!.currentTime = Number(e.currentTarget.value); }} />
          <p class="hint" dir="ltr">{clock(pos)} / {clock(length)}</p>
          <Button kind="main" onClick={toggle}>{playing ? 'إيقاف' : 'تشغيل'}</Button>
        </>
      )}
      <div class="mini">
        <button type="button" class="round" disabled={repeats <= 1} aria-label="أنقص التكرارات" onClick={() => pickRepeats(repeats - 1)}>−</button>
        <span class="mini-n">{num(repeats)} مرات</span>
        <button type="button" class="round" disabled={repeats >= MAX_REPEATS} aria-label="زد التكرارات" onClick={() => pickRepeats(repeats + 1)}>+</button>
      </div>
      <div class="segments" role="group" aria-label="سرعة الاستماع">
        {RATES.map((x) => <button type="button" key={x} aria-pressed={x === rate} onClick={() => pickRate(x)}>{num(x)}×</button>)}
      </div>
      {canPickOutput && outputs.length > 0 && (
        <label>مخرج الصوت{' '}
          <select value={outputs.some((o) => o.deviceId === output) ? output : ''} onChange={(e) => pickOutput(e.currentTarget.value)}>
            <option value="">الافتراضي</option>
            {outputs.map((o, i) => <option key={o.deviceId} value={o.deviceId}>{o.label || `مخرج ${num(i + 1)}`}</option>)}
          </select>
        </label>
      )}
      <Button onClick={onClose}>إغلاق</Button>
    </Dialog>
  );
}
