import { useEffect, useState } from 'preact/hooks';
import { addDays, type Day } from '../../domain/dates';
import type { Excuse, ExcuseKind, Me } from '../../shared/api';
import { Button, Dialog, Field, Icon, Note, Title, useApp } from '../components';
import { dayName, num } from '../lib/format';
import { call } from '../lib/http';
import { useSupervision } from '../lib/supervision';

export const EXCUSE_NAME: Record<ExcuseKind, string> = { illness: 'مرض', travel: 'سفر', exams: 'اختبارات', other: 'أخرى' };
const KINDS = Object.keys(EXCUSE_NAME) as ExcuseKind[];

/** The first day an excuse may start on: the open day, or the one after a closed day. */
export const firstExcuseDay = (me: Me): Day | null =>
  !me.today ? null : me.today.verdict === 'open' || me.today.verdict === 'grace' ? me.today.day : addDays(me.today.day, 1);

function Form({ me, first, onClose }: { me: Me; first: Day; onClose: () => void }) {
  const { store, s } = useApp();
  const [kind, setKind] = useState<ExcuseKind | ''>('');
  const [from, setFrom] = useState(first), [to, setTo] = useState(first), [details, setDetails] = useState('');
  const ok = kind !== '' && from >= first && to >= from && details.trim() !== '';
  const days = ok ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : 0;
  void me;
  const shared = useSupervision(store).data?.shareReasons === true;
  return (
    <Dialog title="معلومات عذر التوقف" onClose={onClose} sheet>
      <Field label="سبب التوقف">{(p) => (
        <select {...p} value={kind} onChange={(e) => setKind(e.currentTarget.value as ExcuseKind)}>
          <option value="">اختر السبب</option>
          {KINDS.map((k) => <option key={k} value={k}>{EXCUSE_NAME[k]}</option>)}
        </select>)}
      </Field>
      <div class="row">
        <Field label="من اليوم">{(p) => <input {...p} type="date" min={first} value={from} onInput={(e) => { const v = e.currentTarget.value; setFrom(v); if (to < v) setTo(v); }} />}</Field>
        <Field label="إلى اليوم">{(p) => <input {...p} type="date" min={from} value={to} onInput={(e) => setTo(e.currentTarget.value)} />}</Field>
      </div>
      <Field label="تفاصيل سبب التوقف" hint={`تُحفظ في سجلك، ولا تظهر في لوحة الأدمن.${shared ? ' يراه متابعوك.' : ''}`}>{(p) => <textarea {...p} rows={2} maxLength={280} value={details} onInput={(e) => setDetails(e.currentTarget.value)} />}</Field>
      <Note tone="warn"><p>يُرفع ورد الحفظ وحده{days > 1 ? ` (${num(days)} أيام)` : ''}. تكرار الأمس والربط والمراجعة و«إتمام» تبقى مطلوبة كل يوم بمهلتها، ونقصها تفريط.</p></Note>
      <Button kind="main" busy={s.busy === 'excuses'} disabled={!ok || !store.canWrite}
        onClick={async () => { if (kind && await store.write({ type: 'excuses', from, to, kind, details: details.replace(/\s+/g, ' ').trim() })) onClose(); }}>حفظ</Button>
      {s.notice?.tone === 'bad' && <p class="error" role="alert">{s.notice.text}</p>}
    </Dialog>
  );
}

export function Excuses({ me }: { me: Me }) {
  const { store, s } = useApp();
  const [list, setList] = useState<Excuse[] | null>(null);
  const [failed, setFailed] = useState(false), [adding, setAdding] = useState(false), [ending, setEnding] = useState<Excuse | null>(null);
  const first = firstExcuseDay(me), now = JSON.stringify(me.excuses ?? []);
  useEffect(() => {
    let live = true;
    void (async () => {
      const reply = await call(store.deps.fetch, { method: 'GET', path: '/api/excuses' });
      if (!live) return;
      const data = reply.kind === 'ok' ? (reply.data as { excuses?: unknown }).excuses : null;
      if (Array.isArray(data)) { setList(data as Excuse[]); setFailed(false); } else setFailed(true);
    })();
    return () => { live = false; };
  }, [now, s.online]);
  const shown = list ?? me.excuses ?? [];
  const running = (e: Excuse) => e.endedAt === null && (me.excuses ?? []).some((x) => x.id === e.id) && first !== null && e.last >= first;
  return (
    <>
      <Title sub="العذر يرفع الحفظ وحده. الباقي مطلوب كل يوم.">أعذار وأيام التوقف</Title>
      <Button kind="main" disabled={!store.canWrite || first === null} onClick={() => setAdding(true)}><Icon name="plus" /> عذر جديد</Button>
      {failed && <Note tone="warn"><p>تعذّر تحميل الأعذار السابقة.</p></Note>}
      {shown.length === 0 && !failed && <p class="center hint">{list ? 'لا أعذار مسجلة هنا. أعذار الأيام السابقة لهذا التحديث في السجل.' : 'جارٍ التحميل…'}</p>}
      {shown.map((e) => (
        <section class="card" key={e.id}>
          <div class="excuse-head"><span class="disc sq"><Icon name="calendar" /></span><span><strong>{EXCUSE_NAME[e.kind] ?? e.kind}</strong><span class="gold">سبب التوقف</span></span></div>
          <dl class="cells">
            <div class="wide"><dt>تفاصيل</dt><dd>{e.details}</dd></div>
            <div><dt>من</dt><dd>{dayName(e.from)}</dd></div>
            <div><dt>إلى</dt><dd>{e.last < e.from ? 'أُلغي قبل أن يبدأ' : dayName(e.last)}{e.endedAt !== null && e.last >= e.from ? ' (أُنهي مبكرًا)' : ''}</dd></div>
          </dl>
          {running(e) && <Button disabled={!store.canWrite} busy={s.busy === 'endExcuse'} onClick={() => setEnding(e)}>إلغاء العذر</Button>}
        </section>
      ))}
      {adding && first && <Form me={me} first={first} onClose={() => setAdding(false)} />}
      {ending && (
        <Dialog title="إنهاء العذر؟" onClose={() => setEnding(null)}>
          <p>يعود ورد الحفظ من اليوم المفتوح نفسه وما بعده. الأيام التي أتممتها بعذر تبقى كما هي.</p>
          <div class="row">
            <Button kind="main" disabled={!store.canWrite} onClick={() => { const id = ending.id; setEnding(null); void store.write({ type: 'endExcuse', id }); }}>نعم، أنهِ</Button>
            <Button onClick={() => setEnding(null)}>رجوع</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
