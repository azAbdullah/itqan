import { useEffect, useState } from 'preact/hooks';
import { surahsOn } from '../../domain/quran';
import type { Me, PageHistory, Stats as StatsData, WeekStats } from '../../shared/api';
import { Button, Dialog, Note, Title, useApp } from '../components';
import { dayName, hijriDate, num } from '../lib/format';
import { call } from '../lib/http';
import { byMonths, byWeeks, forecastDays, KIND_NAME, mapStates, MAP_NAME, type MapState } from '../lib/view';

/** Whose numbers are shown: the account's own, or a student's for a follower. */
export interface Owner { dailyUnits: number; memorizedUnits: number; timeZone: string | null; hijriShift: -1 | 0 | 1; today: Me['today'] }
export const ownerOf = (me: Me): Owner => ({
  dailyUnits: me.config?.dailyUnits ?? 2, memorizedUnits: me.memorizedUnits, timeZone: me.timeZone, hijriShift: me.hijriShift ?? 0, today: me.today,
});

const WEEK_ROWS: [keyof WeekStats, string][] = [['done', 'إتمام'], ['caught_up', 'استدراك'], ['excused', 'بعذر'], ['missed', 'تفريط'], ['pages', 'صفحات محفوظة']];
const WIRD: Record<PageHistory['days'][number]['wird'], string> = { repeat: 'تكرار الأمس', rabt: 'ربط', review: 'مراجعة' };

/** `follower`: a follower reads a student's page, so the streak is «his», not «yours». */
function Week({ s, follower }: { s: StatsData; follower?: boolean }) {
  return (
    <section class="card" aria-label="آخر ٧ أيام">
      <h2>آخر ٧ أيام</h2>
      <table class="week">
        <thead><tr><th /><th>هذه</th><th>التي قبلها</th></tr></thead>
        <tbody>{WEEK_ROWS.map(([k, label]) => <tr key={k}><th>{label}</th><td>{num(s.week[k])}</td><td>{num(s.prevWeek[k])}</td></tr>)}</tbody>
      </table>
      <p>{follower ? 'سلسلته' : 'سلسلتك'} الحالية بلا تفريط: {num(s.streak.current)}، وأطولها: {num(s.streak.longest)} (بالأيام).</p>
    </section>
  );
}

const MONTH_KEY = 'itqan-month';

/** Weekly or monthly rows: the count of each verdict and a bar of the pages memorized. */
function Periods({ me, s }: { me: Owner; s: StatsData }) {
  const { store } = useApp();
  const [tab, setTab] = useState<'week' | 'month'>('week');
  const [cal, setCal] = useState<'hijri' | 'gregorian'>(() => {
    try { return store.deps.local.getItem(MONTH_KEY) === 'gregorian' ? 'gregorian' : 'hijri'; } catch { return 'hijri'; }
  });
  const pick = (c: 'hijri' | 'gregorian') => { setCal(c); try { store.deps.local.setItem(MONTH_KEY, c); } catch { /* kept for this visit */ } };
  const rows = tab === 'week' ? byWeeks(s.history, 12) : byMonths(s.history, cal, me.hijriShift ?? 0);
  const most = Math.max(1, ...rows.map((r) => r.pages));
  return (
    <section class="card" aria-label="إحصاءات أسبوعية وشهرية">
      <div class="segments" role="group" aria-label="الفترة">
        <button type="button" aria-pressed={tab === 'week'} onClick={() => setTab('week')}>أسبوعي</button>
        <button type="button" aria-pressed={tab === 'month'} onClick={() => setTab('month')}>شهري</button>
      </div>
      {tab === 'month' && <div class="segments" role="group" aria-label="التقويم">
        <button type="button" aria-pressed={cal === 'hijri'} onClick={() => pick('hijri')}>هجري</button>
        <button type="button" aria-pressed={cal === 'gregorian'} onClick={() => pick('gregorian')}>ميلادي</button>
      </div>}
      {rows.length === 0 ? <p>لا أيام مغلقة بعد.</p> : (
        <div class="scroll-x"><table class="week periods">
          <thead><tr><th>{tab === 'week' ? 'الأسبوع' : 'الشهر'}</th><th>إتمام</th><th>استدراك</th><th>بعذر</th><th>تفريط</th><th>صفحات</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.label}><th>{r.label}</th><td>{num(r.done)}</td><td>{num(r.caught_up)}</td><td>{num(r.excused)}</td><td>{num(r.missed)}</td>
              <td><progress class="bar" value={r.pages} max={most} aria-hidden="true" />{num(r.pages)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}

function Forecast({ me, s, follower }: { me: Owner; s: StatsData; follower?: boolean }) {
  const left = 1208 - me.memorizedUnits, daily = me.dailyUnits;
  const days = forecastDays(left, daily, s.hifzDays30, s.days30);
  const { s: app } = useApp();
  const zone = me.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const at = days === null ? null : Date.now() + app.offset + days * 86_400_000;
  return (
    <section class="card" aria-label="توقع الختمة">
      <h2>توقع الختمة</h2>
      {left === 0 ? <p>{follower ? 'ختم' : 'ختمت'} المصحف، ما شاء الله.</p> : at === null ? <p>لا يمكن التوقع قبل أن {follower ? 'يحفظ' : 'تحفظ'} في الأيام الأخيرة.</p> : <>
        <p class="lead">تقريبًا {new Intl.DateTimeFormat('ar', { timeZone: zone, month: 'long', year: 'numeric' }).format(at)} ({hijriDate(at, zone, me.hijriShift ?? 0)})</p>
        <p class="hint">باقٍ {num(left / 2)} صفحة، والمقدار {num(daily / 2)} صفحة، و{follower ? 'حفظ' : 'حفظت'} في {num(s.hifzDays30)} من آخر {num(s.days30)} يومًا، فالمتوقع نحو {num(days!)} يومًا. تقدير لا وعد.</p>
      </>}
    </section>
  );
}

function History({ page, path, onClose }: { page: number; path: (n: number) => string; onClose: () => void }) {
  const { store } = useApp();
  const [h, setH] = useState<PageHistory | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    void call(store.deps.fetch, { method: 'GET', path: path(page) }).then((r) => { if (live) setH(r.kind === 'ok' ? r.data as PageHistory : 'failed'); });
    return () => { live = false; };
  }, [page]);
  const counts = h && h !== 'failed' ? h.days.reduce((c, d) => ({ ...c, [d.wird]: (c[d.wird] ?? 0) + 1 }), {} as Record<string, number>) : {};
  return (
    <Dialog sheet title={`صفحة ${num(page)}`} onClose={onClose}>
      <p class="hint">{surahsOn(page).join('، ')}</p>
      {h === null ? <p role="status">جارٍ التحميل…</p> : h === 'failed' ? <Note tone="bad"><p>تعذّرت القراءة من الخادم.</p></Note> : <>
        <p>{h.memorized ? <>{h.on ? <>حُفظت {dayName(h.on)}{h.strong ? ` (${KIND_NAME.strong})` : ''}.</> : 'محفوظة من قبل البرنامج.'}</> : 'لم تُحفظ بعد.'}</p>
        {h.days.length > 0 && <p>تكرار الأمس {num(counts.repeat ?? 0)}، وربط {num(counts.rabt ?? 0)} يومًا، ومراجعة {num(counts.review ?? 0)} مرة (آخر ٤٠٠ يوم).</p>}
        <ul class="history">{h.days.slice(-30).reverse().map((d) => <li key={d.day}>{dayName(d.day)}: {WIRD[d.wird]}{d.verdict === 'missed' ? ' (تفريط)' : ''}</li>)}</ul>
      </>}
      <Button onClick={onClose}>إغلاق</Button>
    </Dialog>
  );
}

/**
 * Rows of the map as the owner asked: 1–21, 22–41, then 20 pages each, and 582–604 last.
 * Display only; the real juz starts (JUZ_START) still decide the surah and juz choice.
 */
export const MAP_JUZ = Array.from({ length: 30 }, (_, i) => [i === 0 ? 1 : 20 * i + 2, i === 29 ? 604 : 20 * i + 21] as const);

function MushafMap({ me, s, path }: { me: Owner; s: StatsData; path: (n: number) => string }) {
  const states = mapStates(s.units, me.today);
  const [open, setOpen] = useState<number | null>(null);
  const juz = MAP_JUZ;
  return (
    <section class="card" aria-label="خريطة المصحف">
      <h2>خريطة المصحف</h2>
      <ul class="legend">{(Object.keys(MAP_NAME) as MapState[]).map((k) => <li key={k}><span class={`sq m-${k}`} />{MAP_NAME[k]}</li>)}</ul>
      <div class="mushaf">{juz.map(([from, to], i) => (
        <div class="juz" key={i}><span class="juz-n">{num(i + 1)}</span>
          {Array.from({ length: to - from + 1 }, (_, j) => from + j).map((p) => (
            <button type="button" key={p} class={`sq m-${states[p - 1]}`} aria-label={`صفحة ${num(p)}: ${MAP_NAME[states[p - 1]!]}`} onClick={() => setOpen(p)} />
          ))}
        </div>
      ))}</div>
      {open !== null && <History page={open} path={path} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Every statistics card, read from `statsPath`; a page's history from `pagePath`. */
export function StatsCards({ owner, statsPath, pagePath, follower }: { owner: Owner; statsPath: string; pagePath: (n: number) => string; follower?: boolean }) {
  const { store } = useApp();
  const [s, setS] = useState<StatsData | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    void call(store.deps.fetch, { method: 'GET', path: statsPath }).then((r) => { if (live) setS(r.kind === 'ok' ? r.data as StatsData : 'failed'); });
    return () => { live = false; };
  }, [owner.memorizedUnits, statsPath]);
  return s === null ? <p class="center" role="status">جارٍ التحميل…</p> : s === 'failed' ? <Note tone="bad"><p>تعذّرت قراءة الإحصاءات من الخادم.</p></Note> : <>
    <Week s={s} follower={follower} />
    <Periods me={owner} s={s} />
    <Forecast me={owner} s={s} follower={follower} />
    <MushafMap me={owner} s={s} path={pagePath} />
  </>;
}

export function Stats({ me }: { me: Me }) {
  return (
    <>
      <Title sub={`المحفوظ ${num(me.memorizedUnits / 2)} من ${num(604)} صفحة`}>إحصائياتي</Title>
      <StatsCards owner={ownerOf(me)} statsPath="/api/stats" pagePath={(n) => `/api/page?n=${n}`} />
    </>
  );
}
