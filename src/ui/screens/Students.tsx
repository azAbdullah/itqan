import { useEffect, useState } from 'preact/hooks';
import type { StudentSummary } from '../../shared/api';
import { Button, Note, Title, useApp, Verdict } from '../components';
import { duration, num, timeIn } from '../lib/format';
import { call } from '../lib/http';
import { lastSeven, studentNow } from '../lib/students';
import { VERDICT_NAME } from '../lib/view';
import { Invitations, NoteBox } from './Followers';
import { DayCard, useLog } from './Log';
import { StatsCards, type Owner } from './Stats';

/** The followed students, read once per visit to the screen. */
function useStudents(round = 0): StudentSummary[] | null | 'failed' {
  const { store } = useApp();
  const [list, setList] = useState<StudentSummary[] | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    void call(store.deps.fetch, { method: 'GET', path: '/api/students' }).then((r) => {
      if (live) setList(r.kind === 'ok' ? (r.data as { students: StudentSummary[] }).students : 'failed');
    });
    return () => { live = false; };
  }, [store, round]);
  return list;
}

/** «Not complete, 3:20 left until fajr», «In catch-up until dhuhr», or how the last day closed and when. */
function NowLine({ st }: { st: StudentSummary }) {
  const { s } = useApp();
  const now = studentNow(st.days, Date.now() + s.offset);
  const zone = st.timeZone ?? 'UTC';
  if (now.kind === 'none') return <p class="hint">لم يبدأ البرنامج بعد.</p>;
  if (now.kind === 'open') return <p>لم يكتمل، بقي {duration(now.left).slice(0, -3)} على الفجر.</p>;
  if (now.kind === 'grace') return <p>في الاستدراك حتى الظهر ({timeIn(now.until, zone)}).</p>;
  const d = now.day;
  return <p>{VERDICT_NAME[d.verdict!]}{d.completedAt !== null ? ` ${timeIn(d.completedAt, zone)}` : ''}.</p>;
}

/** Seven squares, oldest on the right, coloured by verdict. */
function Week({ st }: { st: StudentSummary }) {
  const days = lastSeven(st.days);
  return (
    <ul class="dots" aria-label="آخر ٧ أيام">
      {days.map((d) => <li key={d.day} class={`dot d-${d.verdict}`} title={`${d.day}: ${VERDICT_NAME[d.verdict!]}`} />)}
    </ul>
  );
}

function Card({ st }: { st: StudentSummary }) {
  return (
    <li>
      <a class="card student" href={`#/students/${st.id}`}>
        <div class="day-head"><strong>{st.name || 'بلا اسم'}</strong>{st.suspended && <Verdict verdict="suspended" />}</div>
        <NowLine st={st} />
        <Week st={st} />
        <span class="hint">الفرص الباقية هذا الشهر {num(st.chancesLeft)}، والسلسلة {num(st.streak)} يومًا.</span>
      </a>
    </li>
  );
}

export function Students() {
  const { s } = useApp();
  const [round, setRound] = useState(0);
  const list = useStudents(round);
  return (
    <>
      <Title sub="من يسمح لك بمتابعته">طلابي</Title>
      {s.me && <Invitations me={s.me} onChange={() => setRound((n) => n + 1)} />}
      {list === null ? <p class="center" role="status">جارٍ التحميل…</p>
        : list === 'failed' ? <Note tone="bad"><p>تعذّرت القراءة من الخادم.</p></Note>
        : list.length === 0 ? <Note tone="plain"><p>لا تتابع أحدًا بعد. حين يدعوك طالب تظهر دعوته هنا، أو يربطك المدير به.</p></Note>
        : <ul class="days">{list.map((st) => <Card key={st.id} st={st} />)}</ul>}
    </>
  );
}

function StudentLog({ id, timeZone }: { id: string; timeZone: string | null }) {
  const log = useLog(`student:${id}`, '', `/api/students/log?id=${encodeURIComponent(id)}`);
  useEffect(() => { if (!log.started) void log.more(); }, [log.started]);
  return (
    <section aria-label="السجل">
      <h2>السجل</h2>
      {log.error && <Note tone="bad"><p>{log.error}</p></Note>}
      <ul class="days">{log.days.map((d) => <DayCard key={d.day} d={d} open={false} timeZone={timeZone} />)}</ul>
      {log.loading ? <p class="center" role="status">جارٍ التحميل…</p> : log.next && <Button onClick={() => void log.more()}>أيام أقدم</Button>}
    </section>
  );
}

export function Student({ id }: { id: string }) {
  const { s } = useApp();
  const list = useStudents();
  if (list === null) return <p class="center" role="status">جارٍ التحميل…</p>;
  const st = list === 'failed' ? undefined : list.find((x) => x.id === id);
  // Not linked, ended, or never existed: the same answer, like the server's.
  if (!st) return <Note tone="bad"><p>لا تقدر تتابع هذا الحساب.</p></Note>;
  const owner: Owner = { dailyUnits: st.dailyUnits, memorizedUnits: st.memorizedUnits, timeZone: st.timeZone, hijriShift: s.me?.hijriShift ?? 0, today: null };
  const q = encodeURIComponent(id);
  return (
    <>
      <Title sub={`المحفوظ ${num(st.memorizedUnits / 2)} من ${num(604)} صفحة`}>{st.name || 'بلا اسم'}</Title>
      <section class="card" aria-label="الالتزام">
        <NowLine st={st} />
        <Week st={st} />
        <p>الفرص الباقية هذا الشهر {num(st.chancesLeft)}، والسلسلة {num(st.streak)} يومًا.</p>
      </section>
      <StatsCards follower owner={owner} statsPath={`/api/students/stats?id=${q}`} pagePath={(n) => `/api/students/page?id=${q}&n=${n}`} />
      {s.me && <NoteBox me={s.me} studentId={id} />}
      <StudentLog id={id} timeZone={st.timeZone} />
    </>
  );
}
