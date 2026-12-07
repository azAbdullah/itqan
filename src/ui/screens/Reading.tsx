import { useState } from 'preact/hooks';
import { MIN_READING, QUARTER_COUNT, quarterOf, type ReadingPart } from '../../domain/reading';
import { SURAHS } from '../../domain/quran';
import type { ReviewItem, Unit } from '../../domain/wird';
import type { Me } from '../../shared/api';
import { Button, Dialog, Field, useApp } from '../components';
import { num } from '../lib/format';

const pageOf = (u: Unit) => Math.ceil(u / 2);

/** «الربع ٢: البقرة ٢٦–٤٣، إلا صفحة ٦ (بالمراجعة)»: the pages left out say where they are read instead. */
export function partText(part: ReadingPart, rabt: readonly Unit[], review: readonly ReviewItem[]): string {
  const q = quarterOf(part.quarter), name = (s: number) => SURAHS[s - 1]!.name;
  const range = q.fromSura === q.toSura ? `${name(q.fromSura)} ${num(q.fromAya)}–${num(q.toAya)}`
    : `${name(q.fromSura)} ${num(q.fromAya)} – ${name(q.toSura)} ${num(q.toAya)}`;
  const inRabt = new Set(rabt.map(pageOf));
  const skip = (part.skip ?? []).map((p) => `صفحة ${num(p)} (${inRabt.has(p) && !review.some((i) => pageOf(i.unit) === p) ? 'بالربط' : 'بالمراجعة'})`);
  return `الربع ${num(part.quarter)}: ${range}${skip.length ? `، إلا ${skip.join('، ')}` : ''}`;
}

export interface ReadingDay {
  day: string; reading?: ReadingPart[]; rabt: Unit[]; review: ReviewItem[]; readingRequired?: number;
  readingExcuseReason?: string | null; readingExtra?: number; doneAt: { reading?: number };
}

/** The required quarters of the day, one line each. */
export const ReadingList = ({ t }: { t: ReadingDay }) => (
  <ul class="page-list">{(t.reading ?? []).slice(0, t.readingRequired ?? t.reading?.length).map((p) => <li key={p.quarter}>{partText(p, t.rabt, t.review)}</li>)}</ul>
);

/**
 * The reading of today: its quarters, «قرأت» with the quarters read beyond it (sent at once and kept; owner, Dec 7),
 * and the reading excuse with its reason.
 */
export function ReadingSheet({ t, canExcuse, onClose }: { t: ReadingDay; canExcuse: boolean; onClose: () => void }) {
  const { store, s } = useApp();
  const [extra, setExtra] = useState(0), [asking, setAsking] = useState(false), [reason, setReason] = useState('');
  const done = t.doneAt.reading !== undefined;
  const read = async () => { if (await store.write({ type: 'done', day: t.day, wird: 'reading', ...(extra ? { extra } : {}) })) onClose(); };
  return (
    <Dialog sheet title="القراءة" onClose={onClose}>
      {t.readingExcuseReason && <p>عذر القراءة: {t.readingExcuseReason}</p>}
      <ReadingList t={t} />
      {done ? <p class="hint">{t.readingExtra ? `سُجّلت القراءة، وزيادة ${num(t.readingExtra)} ربع.` : 'سُجّلت القراءة.'}</p> : (
        <>
          <div class="mini">
            <button type="button" class="round" disabled={extra <= 0} aria-label="أنقص الزيادة" onClick={() => setExtra(extra - 1)}>−</button>
            <span class="mini-n">زيادة {num(extra)} ربع</span>
            <button type="button" class="round" disabled={extra >= QUARTER_COUNT} aria-label="زد الزيادة" onClick={() => setExtra(extra + 1)}>+</button>
          </div>
          <p class="hint">تُرسل «قرأت» إلى الخادم فورًا، ولا تُلغى بعدها.</p>
          <Button kind="main" busy={s.busy === 'done'} disabled={!store.canWrite} onClick={() => void read()}>قرأت</Button>
          {canExcuse && <Button onClick={() => setAsking(true)}>عذر القراءة</Button>}
        </>
      )}
      {asking && (
        <Dialog title="عذر القراءة" onClose={() => setAsking(false)}>
          <p>يصير ورد اليوم الحد الأدنى فقط، ولا تنقص فرصة.</p>
          <Field label="السبب">{(p) => <textarea {...p} rows={2} maxLength={300} value={reason} onInput={(e) => setReason(e.currentTarget.value)} />}</Field>
          <div class="row">
            <Button kind="main" busy={s.busy === 'readingExcuse'} disabled={!store.canWrite || !reason.trim()}
              onClick={() => void store.write({ type: 'readingExcuse', day: t.day, reason: reason.trim() }).then((ok) => ok && setAsking(false))}>سجّل العذر</Button>
            <Button onClick={() => setAsking(false)}>رجوع</Button>
          </div>
        </Dialog>
      )}
      <Button onClick={onClose}>إغلاق</Button>
    </Dialog>
  );
}

/** Settings: the reading wird on or off, its normal amount (no upper limit but the mushaf) and the minimum. */
export function ReadingSettings({ me }: { me: Me }) {
  const { store, s } = useApp();
  const now = me.reading ?? { daily: 0, min: MIN_READING, next: 1 };
  const [on, setOn] = useState(now.daily > 0), [daily, setDaily] = useState(Math.max(1, now.daily)), [min, setMin] = useState(now.min);
  const valid = !on || (daily >= 1 && daily <= QUARTER_COUNT && min >= MIN_READING && min <= daily);
  const save = () => void store.write({ type: 'reading', daily: on ? daily : 0, min: on ? min : now.min });
  const number = (v: string) => (/^\d+$/.test(v) ? Number(v) : 0);
  return (
    <section class="card">
      <h2>ورد القراءة</h2>
      <label class="mark"><input type="checkbox" checked={on} onChange={() => setOn(!on)} /><span>أقرأ وردًا كل يوم</span></label>
      {on && (
        <>
          <Field label="الورد الطبيعي (أرباع)">{(p) => <input {...p} type="number" inputMode="numeric" min={1} max={QUARTER_COUNT} value={daily} onInput={(e) => setDaily(number(e.currentTarget.value))} />}</Field>
          <Field label="الحد الأدنى عند العذر (أرباع)">{(p) => <input {...p} type="number" inputMode="numeric" min={1} max={daily || 1} value={min} onInput={(e) => setMin(number(e.currentTarget.value))} />}</Field>
        </>
      )}
      <Button kind="main" busy={s.busy === 'reading'} disabled={!valid || !store.canWrite} onClick={save}>حفظ</Button>
    </section>
  );
}
