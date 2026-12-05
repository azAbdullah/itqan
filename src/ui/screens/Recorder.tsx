import { useEffect, useRef, useState } from 'preact/hooks';
import { Button, Dialog, Note, Title, useApp } from '../components';
import { dayName, num, time } from '../lib/format';
import {
  allRecordings, audioConstraints, byDay, clearRecordings, clockText, info, keepMic, keepNoise, keepRate, RATES, recordingsOf,
  recordType, removeRecording, saveRecording, savedMic, savedNoise, savedRate, sizeText, type Recording, type RecordingInfo,
} from '../lib/recordings';

const length = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${num(s)} ث` : `${num(Math.floor(s / 60))} د ${num(s % 60)} ث`;
};

/** Plays one recording at the chosen speed, without changing the voice's pitch. */
function Player({ r, rate }: { r: Recording; rate: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [url] = useState(() => URL.createObjectURL(r.blob));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  useEffect(() => { if (ref.current) { ref.current.preservesPitch = true; ref.current.playbackRate = rate; } }, [rate]);
  return <audio ref={ref} controls preload="metadata" src={url} onPlay={(e) => { e.currentTarget.playbackRate = rate; }} />;
}

/** Record, listen at 1× to 2×, and delete; one page of today's hifz at a time. Nothing leaves the device. */
export function RecordSheet({ day, pages, onRecorded, onClose }: { day: string; pages: number[]; onRecorded: () => void; onClose: () => void }) {
  const { store } = useApp();
  const [page, setPage] = useState(pages[0]!);
  const [list, setList] = useState<Recording[]>([]);
  const [rate, setRate] = useState(() => savedRate(store.deps.local));
  const [state, setState] = useState<'idle' | 'recording' | 'denied' | 'unsupported' | 'failed'>('idle');
  const rec = useRef<{ r: MediaRecorder; started: number; stream: MediaStream } | null>(null);
  const [noise, setNoise] = useState(() => savedNoise(store.deps.local));
  const [mic, setMic] = useState(() => savedMic(store.deps.local));
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [now, setNow] = useState(0);
  const load = () => void recordingsOf(day, page).then(setList, () => setState('failed'));
  useEffect(load, [day, page]);
  useEffect(() => () => { rec.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  // The microphones on this device, Bluetooth ones included; names show once the microphone was allowed.
  const findMics = () => void navigator.mediaDevices?.enumerateDevices?.().then((all) => setMics(all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== '')), () => setMics([]));
  useEffect(() => {
    findMics();
    navigator.mediaDevices?.addEventListener?.('devicechange', findMics);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', findMics);
  }, []);
  useEffect(() => {
    if (state !== 'recording') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state]);

  const start = async () => {
    const type = typeof MediaRecorder === 'undefined' ? null : recordType((t) => MediaRecorder.isTypeSupported(t));
    if (!type || !navigator.mediaDevices?.getUserMedia) { setState('unsupported'); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(mic, noise) }); } catch (e) {
      // The chosen microphone is gone (a headset taken off): fall back to the default one.
      if (!mic || (e as Error).name !== 'OverconstrainedError') { setState('denied'); return; }
      pickMic('');
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints('', noise) }); } catch { setState('denied'); return; }
    }
    findMics();
    const r = new MediaRecorder(stream, { mimeType: type }), chunks: Blob[] = [], started = Date.now();
    setNow(started);
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      rec.current = null;
      setState('idle');
      try {
        await saveRecording({ day, page, at: started, ms: Date.now() - started, type, blob: new Blob(chunks, { type }) });
        onRecorded();
        load();
      } catch { setState('failed'); }
    };
    rec.current = { r, started, stream };
    r.start();
    setState('recording');
  };
  const pick = (x: number) => { setRate(x); keepRate(store.deps.local, x); };
  const pickMic = (id: string) => { setMic(id); keepMic(store.deps.local, id); };
  const pickNoise = (on: boolean) => { setNoise(on); keepNoise(store.deps.local, on); };
  const recording = state === 'recording';

  return (
    <Dialog sheet title="تسجيل الحفظ" onClose={() => { rec.current?.r.stop(); onClose(); }}>
      {pages.length > 1 && <div class="chips">{pages.map((p) => <button type="button" key={p} class="chip" aria-pressed={p === page} disabled={state === 'recording'} onClick={() => setPage(p)}>صفحة {num(p)}</button>)}</div>}
      <p class="hint">التسجيلات على جهازك فقط ولا تُرسل، وتبقى حتى تحذفها.</p>
      {mics.length > 1 && (
        <label class="field">الميكروفون
          <select value={mics.some((m) => m.deviceId === mic) ? mic : ''} disabled={recording} onChange={(e) => pickMic(e.currentTarget.value)}>
            <option value="">الافتراضي</option>
            {mics.map((m, i) => <option key={m.deviceId} value={m.deviceId}>{m.label || `ميكروفون ${num(i + 1)}`}</option>)}
          </select>
        </label>
      )}
      <label class="mark"><input type="checkbox" checked={noise} disabled={recording} onChange={(e) => pickNoise(e.currentTarget.checked)} /><span>عزل الضوضاء</span></label>
      {recording
        ? <>
          <p class="lead center-text" role="timer" aria-live="off">{clockText(now - (rec.current?.started ?? now))}</p>
          <Button kind="danger" onClick={() => rec.current?.r.stop()}>أوقف التسجيل</Button>
        </>
        : <Button kind="main" onClick={() => void start()}>ابدأ تسجيل صفحة {num(page)}</Button>}
      {state === 'denied' && <Note tone="warn"><p>لم يُسمح باستعمال الميكروفون. اسمح له من إعدادات المتصفح ثم أعد المحاولة.</p></Note>}
      {state === 'unsupported' && <Note tone="warn"><p>هذا المتصفح لا يدعم التسجيل.</p></Note>}
      {state === 'failed' && <Note tone="bad"><p>تعذّر حفظ التسجيل على الجهاز.</p></Note>}
      <div class="segments" role="group" aria-label="سرعة الاستماع">
        {RATES.map((x) => <button type="button" key={x} aria-pressed={x === rate} onClick={() => pick(x)}>{num(x)}×</button>)}
      </div>
      <ol class="recordings">{list.map((r, i) => (
        <li key={r.id}>
          <span>محاولة {num(i + 1)}، {time(r.at)}، {length(r.ms)}</span>
          <Player r={r} rate={rate} />
          <button type="button" class="pill" onClick={() => void removeRecording(r.id).then(load)}>حذف</button>
        </li>
      ))}</ol>
      <Button onClick={() => { rec.current?.r.stop(); onClose(); }}>إغلاق</Button>
    </Dialog>
  );
}

/** More → My recordings: every day's recordings, their total size, and deleting them all. */
export function Recordings() {
  const [list, setList] = useState<RecordingInfo[] | null | 'failed'>(null);
  const [confirm, setConfirm] = useState(false);
  const load = () => void allRecordings().then((all) => setList(all.map(info)), () => setList('failed'));
  useEffect(load, []);
  const grouped = Array.isArray(list) ? byDay(list) : null;
  return (
    <>
      <Title sub={grouped ? `المساحة ${sizeText(grouped.bytes)}` : undefined}>تسجيلاتي</Title>
      {list === null ? <p role="status">جارٍ التحميل…</p> : list === 'failed' ? <Note tone="bad"><p>تعذّرت قراءة التسجيلات من الجهاز.</p></Note>
        : list.length === 0 ? <p>لا تسجيلات بعد. تجد «تسجيل الحفظ» في خطة اليوم.</p> : <>
          {grouped!.days.map(([d, rs]) => (
            <section class="card" key={d}><h2>{dayName(d)}</h2>
              <ul>{rs.map((r) => <li key={r.id}>صفحة {num(r.page)}، {time(r.at)}، {length(r.ms)}، {sizeText(r.size)}</li>)}</ul>
            </section>
          ))}
          <Button kind="danger" onClick={() => setConfirm(true)}>حذف كل التسجيلات</Button>
        </>}
      {confirm && (
        <Dialog title="حذف كل التسجيلات؟" onClose={() => setConfirm(false)}>
          <p>تُحذف من هذا الجهاز نهائيًا، ولا يمكن استرجاعها. سجلك في البرنامج لا يتأثر.</p>
          <Button kind="danger" onClick={() => void clearRecordings().then(() => { setConfirm(false); load(); })}>نعم، احذفها</Button>
          <Button onClick={() => setConfirm(false)}>إلغاء</Button>
        </Dialog>
      )}
    </>
  );
}
