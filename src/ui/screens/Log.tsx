import { useEffect, useRef, useState } from 'preact/hooks';
import type { WirdKind } from '../../domain/verdict';
import type { LegacyRow, LogDay, LogVerdict } from '../../shared/api';
import { Button, Field, Note, Title, useApp, Verdict } from '../components';
import { amount, asItems, dateTime, dayName, formatRanges, groupPages, num, pageLabel, parseNum, time, timeIn } from '../lib/format';
import { ReadingList } from './Reading';
import { call } from '../lib/http';
import { appendDays, filterLog, parseLog } from '../lib/log';
import { validPage } from '../lib/setup';
import { kindsText, VERDICT_NAME, WIRD_NAME, WIRD_ORDER } from '../lib/view';

/** Lives in memory only, above both log screens, so opening a day keeps the list. */
export interface LogState {
  key: string;
  days: LogDay[]; next: string | null; started: boolean; loading: boolean; failed: boolean; error: string | null;
  more: () => Promise<void>; reload: () => Promise<void>;
}

/** `path` is the account's own log, or a student's for a follower (it ends with `?id=…`). */
export function useLog(user: string, version: string, path = '/api/log'): LogState {
  const { store } = useApp();
  const key = `${user}|${version}`;
  const empty = { key, days: [] as LogDay[], next: null as string | null, started: false, loading: false, failed: false };
  const [kept, setSt] = useState(empty);
  // Days loaded for another user or an earlier state are ignored, not reset by an effect:
  // a child's first load runs before its parent's effects.
  const st = kept.key === key ? kept : empty;
  const latest = useRef(key);
  latest.current = key;
  const run = useRef(0);
  const load = async (before: string | null, base: LogDay[]) => {
    const id = ++run.current;
    setSt({ ...empty, days: base, next: before, started: true, loading: true });
    const join = path.includes('?') ? '&' : '?';
    const reply = await call(store.deps.fetch, { method: 'GET', path: before ? `${path}${join}before=${encodeURIComponent(before)}` : path });
    if (id !== run.current || latest.current !== key) return;
    if (reply.kind === 'refused' && reply.code === 'unauthenticated') { void store.refresh(); return; }
    const page = reply.kind === 'ok' ? parseLog(reply.data) : null;
    // A repeated cursor would load the same page forever.
    if (page) setSt({ ...empty, days: appendDays(base, page.days), next: page.next === before ? null : page.next, started: true });
    else setSt((x) => ({ ...x, loading: false, failed: true }));
  };
  return {
    ...st, key, error: st.failed ? 'تعذّر تحميل السجل.' : null,
    more: () => load(st.next, st.days),
    reload: () => load(null, []),
  };
}

/** Days from the earlier program, shown as they were there, in the same list. */
function useLegacy(): LegacyRow[] {
  const { store, s } = useApp();
  const [rows, setRows] = useState<LegacyRow[]>([]);
  useEffect(() => {
    if (!s.online) return;
    let live = true;
    void call(store.deps.fetch, { method: 'GET', path: '/api/legacy' }).then((r) => {
      const list = r.kind === 'ok' ? (r.data as { rows?: LegacyRow[] } | null)?.rows : null;
      if (live && Array.isArray(list)) setRows(list);
    });
    return () => { live = false; };
  }, [s.online, store]);
  return rows;
}

const span = (p: [number, number] | null): string | null => (p ? (p[0] === p[1] ? num(p[0]) : `${num(p[0])}–${num(p[1])}`) : null);
const clock = (t: string): string => t.slice(0, 5).replace(/\d/g, (c) => num(Number(c)));
const inside = (p: [number, number] | null, page: number): boolean => p !== null && p[0] <= page && page <= p[1];
const legacyMatches = (r: LegacyRow, verdict: LogVerdict | 'all', page: number | null): boolean =>
  (verdict === 'all' || r.status === verdict) && (page === null || inside(r.hifz, page) || inside(r.rabt, page) || inside(r.review, page));

/** The four wirds of a day, always in the same places. */
function Cells({ hifz, repeat, rabt, review }: Record<'hifz' | 'repeat' | 'rabt' | 'review', string | null>) {
  return (
    <dl class="cells">
      {([['الحفظ', hifz], ['تكرار الأمس', repeat], ['الربط', rabt], ['المراجعة', review]] as const).map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{v ?? '—'}</dd></div>
      ))}
    </dl>
  );
}

function LegacyCard({ r }: { r: LegacyRow }) {
  return (
    <li class={`card day l-${r.status}`}>
      <div class="day-head"><span class="day-name">{dayName(r.day)}</span><Verdict verdict={r.status} /></div>
      {r.status !== 'missed' && <Cells hifz={span(r.hifz)} repeat={r.repeat === null ? null : r.repeat === 0 ? 'لا يوجد' : `${num(r.repeat)} مرات`} rabt={span(r.rabt)} review={span(r.review)} />}
      <span class="hint">{['مستورد', r.programDay && `اليوم ${num(r.programDay)}`, r.time && `الإتمام ${clock(r.time)}`, r.dateInferred && 'التاريخ مستنتج', r.status === 'done' && !r.detailsRead && 'الربط والمراجعة غير مسجلين'].filter(Boolean).join('، ')}</span>
    </li>
  );
}

/** «الحفظ ٨:١٠، تكرار الأمس ٨:٣٠…» from the times the phone reported, or null when there are none. */
function wirdTimes(d: LogDay, timeZone: string | null, whose: string): string | null {
  const parts = (['hifz', 'repeat', 'rabt', 'review'] as const).filter((k) => d.reportedAt?.[k] !== undefined)
    .map((k) => `${WIRD_NAME[k]} ${timeZone ? timeIn(d.reportedAt![k]!, timeZone) : time(d.reportedAt![k]!)}`);
  return parts.length ? `${parts.join('، ')} (${whose})` : null;
}

/** `open` false for a student's day seen by a follower: no detail screen, times in the student's city. */
export function DayCard({ d, open = true, timeZone = null }: { d: LogDay; open?: boolean; timeZone?: string | null }) {
  const times = wirdTimes(d, timeZone, open ? 'حسب جهازك' : 'حسب جهاز الطالب');
  const text = (u: number[]) => (u.length ? formatRanges(asItems(u)).text : null);
  const Box = open ? 'a' : 'div';
  return (
    <li>
      <Box class={`card day l-${d.verdict}`} href={open ? `#/log/${d.day}` : undefined}>
        <div class="day-head"><span class="day-name">{dayName(d.day)}</span><Verdict verdict={d.verdict} cancelled={d.cancelledMiss} late={d.lateExcuse} /></div>
        <Cells hifz={text(d.hifz)} repeat={text(d.repeat)} rabt={text(d.rabt)} review={d.review.length ? formatRanges(d.review).text : null} />
        {times && <span class="hint">{times}</span>}
        <span class="hint">{[d.completedAt !== null && `الإتمام ${time(d.completedAt)}`, d.excuseAt !== null && (d.excuseReason ? `العذر: ${d.excuseReason}` : 'عذر عن الحفظ'), d.hifzTarget === 30 && 'حفظ قديم ضعيف (٣٠)', d.hifzKinds && d.hifzKinds.some((k) => k !== 'new') && kindsText(d.hifzKinds), d.isRepeat && 'إعادة', open && 'اضغط للتفاصيل'].filter(Boolean).join('، ')}</span>
      </Box>
    </li>
  );
}

const FILTERS: (LogVerdict | 'all')[] = ['all', 'done', 'caught_up', 'excused', 'missed', 'suspended'];

function useFirstLoad(log: LogState) {
  const { s } = useApp();
  useEffect(() => { if (s.online && !log.started) void log.reload(); }, [s.online, log.started, log.key]);
  return s.online;
}

function Problem({ log, online }: { log: LogState; online: boolean }) {
  if (!online && !log.days.length) return <Note tone="warn" icon="offline"><p>السجل يحتاج إلى اتصال. لا يُحفظ على هذا الجهاز.</p></Note>;
  if (!log.error) return null;
  return <Note tone="bad"><p>{log.error}</p><Button disabled={!online} onClick={() => void (log.days.length ? log.more() : log.reload())}>إعادة المحاولة</Button></Note>;
}

export function Log({ log }: { log: LogState }) {
  const online = useFirstLoad(log);
  const [verdict, setVerdict] = useState<LogVerdict | 'all'>('all');
  const [text, setText] = useState('');
  const page = parseNum(text), bad = text.trim() !== '' && !validPage(page);
  const shown = bad ? [] : filterLog(log.days, verdict, page);
  const legacy = useLegacy();
  const old = bad || log.next ? [] : legacy.filter((r) => legacyMatches(r, verdict, page));
  const count = (f: LogVerdict | 'all') => (bad ? 0 : filterLog(log.days, f, page).length + (log.next ? 0 : legacy.filter((r) => legacyMatches(r, f, page)).length));
  const filtering = verdict !== 'all' || text.trim() !== '';
  return (
    <>
      <Title>السجل</Title>
      <div class="chips" role="group" aria-label="تصفية بالحكم">
        {FILTERS.map((f) => <button key={f} type="button" class="chip" aria-pressed={verdict === f} onClick={() => setVerdict(f)}>
          {f === 'all' ? 'الكل' : VERDICT_NAME[f]} <b>{num(count(f))}</b></button>)}
      </div>
      <Field label="بحث برقم الصفحة" error={bad ? 'أدخل رقم صفحة من ١ إلى ٦٠٤.' : undefined}>{(p) => (
        <input {...p} type="text" inputMode="numeric" autocomplete="off" value={text} onInput={(e) => setText(e.currentTarget.value)} />)}
      </Field>
      {log.next && <p class="hint">توجد أيام أقدم لم تُحمّل بعد، والأعداد للمحمّل فقط.</p>}
      <Problem log={log} online={online} />
      <ul class="days">
        {shown.map((d) => <DayCard key={d.day} d={d} />)}
        {old.map((r) => <LegacyCard key={r.day} r={r} />)}
      </ul>
      {log.started && !log.loading && !log.error && shown.length + old.length === 0 && !bad && <p class="center">{filtering ? 'لا نتائج في الأيام المحمّلة.' : 'لا أيام في السجل بعد.'}</p>}
      {log.loading && <p class="center" role="status">جارٍ تحميل السجل…</p>}
      {log.next && !log.error && <Button disabled={log.loading || !online} onClick={() => void log.more()}>{filtering ? 'تابع البحث في الأيام الأقدم' : 'عرض أيام أقدم'}</Button>}
    </>
  );
}

function WirdDetail({ d, wird }: { d: LogDay; wird: Exclude<WirdKind, 'reading'> }) {
  const items = wird === 'review' ? d.review : asItems(d[wird]);
  const at = d.doneAt[wird];
  return (
    <section class="card">
      <h2>{WIRD_NAME[wird]}</h2>
      {items.length === 0 ? <p>لا يوجد</p> : (
        <>
          <p>{amount(items)}. {at !== undefined ? `سجّله الخادم: ${dateTime(at)}` : 'لم يُسجّل.'}</p>
          <ul class="page-list">{groupPages(items).map((p) => <li key={`${p.page}${p.segment ?? ''}`}>{pageLabel(p)}</li>)}</ul>
        </>
      )}
    </section>
  );
}

export function DayDetail({ log, day }: { log: LogState; day: string }) {
  const online = useFirstLoad(log);
  const d = log.days.find((x) => x.day === day);
  return (
    <>
      <a class="btn b-plain" href="#/log">رجوع إلى السجل</a>
      <Title>{/^\d{4}-(0\d|1[0-2])-([0-2]\d|3[01])$/.test(day) && !Number.isNaN(Date.parse(day)) ? dayName(day) : 'يوم غير معروف'}</Title>
      <Problem log={log} online={online} />
      {log.loading && <p role="status">جارٍ التحميل…</p>}
      {!d && log.started && !log.loading && !log.error && (
        <><p>هذا اليوم ليس في الأيام المحمّلة.</p>{log.next && <Button onClick={() => void log.more()}>البحث في الأيام الأقدم</Button>}</>
      )}
      {d && (
        <>
          <section class="card">
            <Verdict verdict={d.verdict} cancelled={d.cancelledMiss} late={d.lateExcuse} />
            {d.isRepeat && <p>ورد معاد بعد تفريط.</p>}
            <p>{d.completedAt !== null ? `ضُغط «إتمام»: ${dateTime(d.completedAt)}` : 'لم يُضغط «إتمام».'}</p>
            {d.excuseAt !== null && <p>سُجّل عذر عن الحفظ: {dateTime(d.excuseAt)}{d.excuseReason && <>. السبب: {d.excuseReason}</>}</p>}
          </section>
          {WIRD_ORDER.map((w) => <WirdDetail key={w} d={d} wird={w} />)}
          {!!d.reading?.length && (
            <section class="card">
              <h2>القراءة</h2>
              {d.readingExcuseReason && <p>عذر القراءة: {d.readingExcuseReason}</p>}
              <ReadingList t={d} />
              <p>{d.doneAt.reading !== undefined ? `سجّله الخادم: ${dateTime(d.doneAt.reading)}` : 'لم يُسجّل.'}{d.readingExtra ? ` وزيادة ${num(d.readingExtra)} صفحة.` : ''}</p>
            </section>
          )}
        </>
      )}
    </>
  );
}
