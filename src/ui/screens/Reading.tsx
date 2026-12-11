import { useState } from 'preact/hooks';
import { MAX_READING, MIN_READING, readingRuns } from '../../domain/reading';
import { surahsOn } from '../../domain/quran';
import { PAGES, type ReviewItem, type Unit } from '../../domain/wird';
import type { Me } from '../../shared/api';
import { Button, Dialog, Field, useApp } from '../components';
import { num } from '../lib/format';

const pageOf = (u: Unit) => Math.ceil(u / 2);

/** «من صفحة ٥ إلى ٩ (البقرة)، إلا صفحة ٦ (بالمراجعة)»: the pages passed over say where they are read instead. */
export function runText(run: { from: number; to: number }, pages: readonly number[], rabt: readonly Unit[], review: readonly ReviewItem[]): string {
  const all = Array.from({ length: run.to - run.from + 1 }, (_, i) => run.from + i);
  const suras = [...new Set(all.flatMap(surahsOn))].join('، ');
  const inReview = new Set(review.map((i) => pageOf(i.unit))), inRabt = new Set(rabt.map(pageOf));
  const skip = all.filter((p) => !pages.includes(p)).map((p) => `صفحة ${num(p)} (${inRabt.has(p) && !inReview.has(p) ? 'بالربط' : 'بالمراجعة'})`);
  const range = run.from === run.to ? `صفحة ${num(run.from)}` : `من صفحة ${num(run.from)} إلى ${num(run.to)}`;
  return `${range} (${suras})${skip.length ? `، إلا ${skip.join('، ')}` : ''}`;
}

export interface ReadingDay {
  day: string; reading?: number[]; rabt: Unit[]; review: ReviewItem[]; readingRequired?: number;
  readingExcuseReason?: string | null; readingExtra?: number; doneAt: { reading?: number };
}

/** The required pages of the day, one line for each run of them. */
export function ReadingList({ t }: { t: ReadingDay }) {
  const pages = (t.reading ?? []).slice(0, t.readingRequired ?? t.reading?.length);
  return <ul class="page-list">{readingRuns(pages).map((r) => <li key={r.from}>{runText(r, pages, t.rabt, t.review)}</li>)}</ul>;
}

/**
 * The reading of today: its pages, «قرأت» with the pages read beyond it (sent at once and kept; owner, Dec 7),
 * and the reading excuse with its reason.
 */
export function ReadingSheet({ t, canExcuse, onClose }: { t: ReadingDay; canExcuse: boolean; onClose: () => void }) {
  const { store, s } = useApp();
  const done = t.doneAt.reading !== undefined, saved = t.readingExtra ?? 0;
  const [extra, setExtra] = useState(saved), [asking, setAsking] = useState(false), [reason, setReason] = useState('');
  const read = async () => { if (await store.write({ type: 'done', day: t.day, wird: 'reading', ...(extra ? { extra } : {}) })) onClose(); };
  // After «قرأت» the extra only goes up, until the next day opens (owner, Dec 7).
  const more = async () => { if (await store.write({ type: 'readingExtra', day: t.day, extra })) onClose(); };
  return (
    <Dialog sheet title="القراءة" onClose={onClose}>
      {t.readingExcuseReason && <p>عذر القراءة: {t.readingExcuseReason}</p>}
      <ReadingList t={t} />
      {done && <p class="hint">{saved ? `سُجّلت القراءة، وزيادة ${num(saved)} صفحة.` : 'سُجّلت القراءة.'}</p>}
      <div class="mini">
        <button type="button" class="round" disabled={extra <= (done ? saved : 0)} aria-label="أنقص الزيادة" onClick={() => setExtra(extra - 1)}>−</button>
        <span class="mini-n">زيادة {num(extra)} صفحة</span>
        <button type="button" class="round" disabled={extra >= MAX_READING} aria-label="زد الزيادة" onClick={() => setExtra(extra + 1)}>+</button>
      </div>
      {done ? (
        <Button kind="main" busy={s.busy === 'readingExtra'} disabled={!store.canWrite || extra <= saved} onClick={() => void more()}>إتمام القراءة</Button>
      ) : (
        <>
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

/** Estimated days to finish one khatm at the chosen daily pages. */
export function khatmHint(daily: number): string {
  const days = Math.ceil(PAGES / daily);
  if (days === 1) return 'تختم المصحف كل يوم';
  if (days === 2) return 'تختم المصحف كل يومين';
  return `تختم المصحف كل ${num(days)} ${days <= 10 ? 'أيام' : 'يومًا'}`;
}

/** Settings: the reading wird on or off, its normal amount (up to the whole mushaf) and the minimum. */
export function ReadingSettings({ me }: { me: Me }) {
  const { store, s } = useApp();
  const now = me.reading ?? { daily: 0, min: MIN_READING, next: 1 };
  const [on, setOn] = useState(now.daily > 0), [daily, setDaily] = useState(Math.max(1, now.daily)), [min, setMin] = useState(now.min);
  const valid = !on || (daily >= 1 && daily <= MAX_READING && min >= MIN_READING && min <= daily);
  const save = () => void store.write({ type: 'reading', daily: on ? daily : 0, min: on ? min : now.min });
  const number = (v: string) => (/^\d+$/.test(v) ? Number(v) : 0);
  return (
    <section class="card">
      <h2>ورد القراءة</h2>
      <label class="mark"><input type="checkbox" checked={on} onChange={() => setOn(!on)} /><span>أقرأ وردًا كل يوم</span></label>
      {on && (
        <>
          <Field label="الورد الطبيعي (صفحات)" hint={daily >= 1 && daily <= MAX_READING ? khatmHint(daily) : undefined}>{(p) => <input {...p} type="number" inputMode="numeric" min={1} max={MAX_READING} value={daily} onInput={(e) => setDaily(number(e.currentTarget.value))} />}</Field>
          <Field label="الحد الأدنى عند العذر (صفحات)">{(p) => <input {...p} type="number" inputMode="numeric" min={1} max={daily || 1} value={min} onInput={(e) => setMin(number(e.currentTarget.value))} />}</Field>
        </>
      )}
      <Button kind="main" busy={s.busy === 'reading'} disabled={!valid || !store.canWrite} onClick={save}>حفظ</Button>
    </section>
  );
}
