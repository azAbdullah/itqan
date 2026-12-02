import { useEffect, useRef, useState } from 'preact/hooks';
import type { WirdKind } from '../../domain/verdict';
import type { LegacyRow, LogDay, LogVerdict } from '../../shared/api';
import { Button, Field, Note, Title, useApp, Verdict } from '../components';
import { amount, asItems, dateTime, dayName, formatRanges, groupPages, num, pageLabel, parseNum } from '../lib/format';
import { call } from '../lib/http';
import { appendDays, filterLog, parseLog } from '../lib/log';
import { validPage } from '../lib/setup';
import { VERDICT_NAME, WIRD_NAME, WIRD_ORDER } from '../lib/view';

/** Lives in memory only, above both log screens, so opening a day keeps the list. */
export interface LogState {
  key: string;
  days: LogDay[]; next: string | null; started: boolean; loading: boolean; failed: boolean; error: string | null;
  more: () => Promise<void>; reload: () => Promise<void>;
}

export function useLog(user: string, version: string): LogState {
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
    const reply = await call(store.deps.fetch, { method: 'GET', path: before ? `/api/log?before=${encodeURIComponent(before)}` : '/api/log' });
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

/** Days from the earlier program, shown as they were there. */
function Legacy() {
  const { store, s } = useApp();
  const [rows, setRows] = useState<LegacyRow[] | null>(null);
  useEffect(() => {
    if (!s.online) return;
    let live = true;
    void call(store.deps.fetch, { method: 'GET', path: '/api/legacy' }).then((r) => {
      const list = r.kind === 'ok' ? (r.data as { rows?: LegacyRow[] } | null)?.rows : null;
      if (live && Array.isArray(list)) setRows(list);
    });
    return () => { live = false; };
  }, [s.online, store]);
  if (!rows?.length) return null;
  const range = (p: [number, number] | null) => (p ? (p[0] === p[1] ? num(p[0]) : `${num(p[0])}–${num(p[1])}`) : null);
  const count = (x: LegacyRow['status']) => num(rows.filter((r) => r.status === x).length);
  return (
    <details class="card">
      <summary>سجل مستورد من برنامج سابق ({num(rows.length)} يومًا)</summary>
      <p class="hint">إتمام {count('done')}، إتمام بعذر {count('excused')}، تفريط {count('missed')}. كما كانت هناك، ولا تُحتسب في التوقيف.</p>
      <ul class="days">
        {rows.map((r) => (
          <li key={r.day} class="card day">
            <span class="day-name">{dayName(r.day)}</span>
            <Verdict verdict={r.status} />
            <span class="hint">
              {[r.hifz && `الحفظ: ${range(r.hifz)}`, r.rabt && `الربط: ${range(r.rabt)}`, r.review && `المراجعة: ${range(r.review)}`,
                r.time && `الوقت المسجّل: ${r.time.replace(/\d/g, (c) => num(Number(c)))}`, r.dateInferred && 'التاريخ مستنتج'].filter(Boolean).join('، ')}
            </span>
          </li>
        ))}
      </ul>
    </details>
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
  const filtering = verdict !== 'all' || text.trim() !== '';
  return (
    <>
      <Title>السجل</Title>
      <div class="card">
        <Field label="الحكم">{(p) => (
          <select {...p} value={verdict} onChange={(e) => setVerdict(e.currentTarget.value as LogVerdict | 'all')}>
            {FILTERS.map((f) => <option key={f} value={f}>{f === 'all' ? 'كل الأيام' : VERDICT_NAME[f]}</option>)}
          </select>)}
        </Field>
        <Field label="بحث برقم الصفحة" error={bad ? 'أدخل رقم صفحة من ١ إلى ٦٠٤.' : undefined}>{(p) => (
          <input {...p} type="text" inputMode="numeric" autocomplete="off" value={text} onInput={(e) => setText(e.currentTarget.value)} />)}
        </Field>
        {log.started && <p class="hint">{filtering ? `النتائج ${num(shown.length)} من ` : ''}{num(log.days.length)} يومًا محمّلًا{log.next ? '. توجد أيام أقدم لم تُحمّل بعد.' : '.'}</p>}
      </div>
      <Problem log={log} online={online} />
      <ul class="days">
        {shown.map((d) => (
          <li key={d.day}>
            <a class="card day" href={`#/log/${d.day}`}>
              <span class="day-name">{dayName(d.day)}</span>
              <Verdict verdict={d.verdict} cancelled={d.cancelledMiss} />
              <span class="hint">الحفظ: {d.hifz.length ? formatRanges(asItems(d.hifz)).text : 'لا يوجد'}{d.isRepeat ? '، إعادة' : ''}</span>
            </a>
          </li>
        ))}
      </ul>
      {log.started && !log.loading && !log.error && shown.length === 0 && !bad && <p class="center">{filtering ? 'لا نتائج في الأيام المحمّلة.' : 'لا أيام في السجل بعد.'}</p>}
      {log.loading && <p class="center" role="status">جارٍ تحميل السجل…</p>}
      {log.next && !log.error && <Button disabled={log.loading || !online} onClick={() => void log.more()}>{filtering ? 'تابع البحث في الأيام الأقدم' : 'عرض أيام أقدم'}</Button>}
      <Legacy />
    </>
  );
}

function WirdDetail({ d, wird }: { d: LogDay; wird: WirdKind }) {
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
            <Verdict verdict={d.verdict} cancelled={d.cancelledMiss} />
            {d.isRepeat && <p>ورد معاد بعد تفريط.</p>}
            <p>{d.completedAt !== null ? `ضُغط «إتمام»: ${dateTime(d.completedAt)}` : 'لم يُضغط «إتمام».'}</p>
            {d.excuseAt !== null && <p>سُجّل عذر عن الحفظ: {dateTime(d.excuseAt)}</p>}
          </section>
          {WIRD_ORDER.map((w) => <WirdDetail key={w} d={d} wird={w} />)}
        </>
      )}
    </>
  );
}
