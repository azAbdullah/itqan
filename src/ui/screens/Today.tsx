import type * as preact from 'preact';
import { Export } from './Settings';
import { RecordSheet } from './Recorder';
import { TafsirSheet } from './Tafsir';
import { ListenSheet } from './Listen';
import { ReadingSheet } from './Reading';
import { useEffect, useRef, useState } from 'preact/hooks';
import { surahsOn } from '../../domain/quran';
import type { WirdKind } from '../../domain/verdict';
import type { ReviewItem } from '../../domain/wird';
import type { HifzKind, HifzOn, LogVerdict, Me, Today as TodayData } from '../../shared/api';
import { Button, Choices, Dialog, Icon, Note, Title, useApp, Verdict, type IconName } from '../components';
import { boundaryDelay, deadline } from '../lib/clock';
import { addCount, boxFlips, draftKey, HIFZ_STEPS, KIND_TARGET, keepHifzPages, kindKey, kindOf, kindsOf, loadDraft, markKey, MIN_SESSION, repeated, sessionKey, sessionNeeds, stepKey, TARGET, toggleCheck, twoSessions, TWO_SESSIONS, wirdKey, type Draft } from '../lib/drafts';
import { KIND_NAME, kindsText } from '../lib/view';
import { amount, asItems, cityDate, cityTime, dateTime, dayName, duration, formatRanges, groupPages, hijriDate, num, pageKey, pageLabel, time } from '../lib/format';
import { userId } from '../lib/storage';
import { missLevel, todayView, WIRD_NAME, WIRD_ORDER } from '../lib/view';
import { NotesCard } from './Followers';
import { leftText, shownName } from './FocusCard';

/** Asks the server at the boundary; this clock only decides when to ask. */
function Countdown({ label, at }: { label: string; at: number }) {
  const { store, s } = useApp();
  const [now, setNow] = useState(Date.now());
  const next = useRef({ at: 0, attempt: 0, time: 0 });
  useEffect(() => {
    const tick = () => {
      const local = Date.now();
      setNow(local);
      if (local + store.state.offset < at) return;
      const n = next.current;
      if (n.at !== at) next.current = { at, attempt: 0, time: 0 };
      if (local < next.current.time) return;
      next.current.time = local + boundaryDelay(next.current.attempt++);
      void store.refresh();
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [store, at]);
  const left = at - now - s.offset;
  return (
    <div class="countdown">
      <span>{label}</span>
      {left > 0
        ? <><span class="digits" role="timer" aria-live="off" dir="ltr">{duration(left)}</span><span class="hint">{dateTime(at)}</span></>
        : <span>انتهى الوقت حسب العدّاد. {s.live ? 'جارٍ سؤال الخادم…' : 'النتيجة عند الخادم بعد عودة الاتصال.'}</span>}
    </div>
  );
}

/** `hifz` is the day's new pages: marks of theirs outlive a missed day. */
function useDraft(me: Me, day: string, hifz: number[]) {
  const { store, s } = useApp();
  const user = userId(me), kv = store.deps.local;
  const [draft, setDraft] = useState<Draft>(() => loadDraft(kv, user, day));
  const [saved, setSaved] = useState(true);
  useEffect(() => {
    setDraft(loadDraft(kv, user, day));
    const other = (e: StorageEvent) => { if (e.key === null || e.key === draftKey(user, day)) setDraft(loadDraft(kv, user, day)); };
    addEventListener('storage', other);
    return () => removeEventListener('storage', other);
  }, [kv, user, day]);
  const keep = (r: { draft: Draft; saved: boolean }) => { setDraft(r.draft); setSaved(r.saved); };
  // A same-day change of the amount: marks of removed pages go, the rest stay.
  const sig = hifz.join(',');
  useEffect(() => {
    const d = keepHifzPages(kv, user, day, hifz, groupPages(asItems(hifz)).map(pageKey));
    if (d) setDraft(d);
  }, [kv, user, day, sig]);
  return {
    draft, saved,
    toggle: (key: string): Draft => { const r = toggleCheck(kv, user, day, key, hifz, Date.now() + s.offset); keep(r); return r.draft; },
    count: (key: string, by: 1 | -1): Draft => { const r = addCount(kv, user, day, key, by, hifz); keep(r); return r.draft; },
  };
}
type DraftApi = ReturnType<typeof useDraft>;

/** The pages of a wird, marked one by one, with a counter for yesterday's. */
function Marks({ wird, items, d, locked }: { wird: WirdKind; items: ReviewItem[]; d: DraftApi; locked: boolean }) {
  const pages = groupPages(items), target = TARGET[wird];
  const marked = pages.filter((p) => d.draft.checks[markKey(wird, pageKey(p))]).length;
  const all = (dr: Draft) => pages.every((p) => dr.checks[markKey(wird, pageKey(p))]);
  const mark = (key: string) => {
    const before = all(d.draft), next = d.toggle(key);
    if (boxFlips(before, all(next), !!next.checks[wirdKey(wird)])) d.toggle(wirdKey(wird));
  };
  return (
    <>
      <p class="hint">علاماتي: {num(marked)} من {num(pages.length)}. مسودة على جهازك للمساعدة.</p>
      <ul class="marks">
        {pages.map((p) => {
          const key = markKey(wird, pageKey(p)), n = d.draft.counts[key] ?? 0;
          return (
            <li key={key}>
              <label class="mark"><input type="checkbox" disabled={locked} checked={!!d.draft.checks[key]} onChange={() => mark(key)} /><span><span class="sr">{WIRD_NAME[wird]}، صفحة </span>{pageLabel(p)}</span></label>
              {target && <span class="mini">
                <button type="button" class="round" disabled={locked || n === 0} aria-label={`أنقص تكرار صفحة ${pageLabel(p)}`} onClick={() => d.count(key, -1)}>−</button>
                <span class="mini-n">{num(n)} من {num(target)}</span>
                <button type="button" class="round" disabled={locked} aria-label={`زد تكرار صفحة ${pageLabel(p)}`} onClick={() => d.count(key, 1)}>+</button>
              </span>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** New or old page, one session or two, and the counter. */
function HifzSheet({ today, d, locked }: { today: TodayData; d: DraftApi; locked: boolean }) {
  const pages = groupPages(asItems(today.hifz));
  // Pages in order: the next one opens when the one before it has reached its number.
  const open = pages.findIndex((p) => !repeated(d.draft, pageKey(p))), last = open < 0 ? pages.length - 1 : open;
  const [at, setAt] = useState(last), [session, setSession] = useState<1 | 2>(1);
  const page = pages[Math.min(at, last)]!, key = pageKey(page);
  const num_ = page.page, kind = kindOf(d.draft, num_);
  const target = KIND_TARGET[kind], two = twoSessions(d.draft, num_), n1 = d.draft.counts[sessionKey(key, 1)] ?? 0, n2 = d.draft.counts[sessionKey(key, 2)] ?? 0;
  const needs = sessionNeeds(target, two, n1), now = two ? session : 1;
  const n = now === 1 ? n1 : n2, need = now === 1 ? needs.first : needs.second;
  const set = (name: string, on: boolean) => { if (!!d.draft.checks[name] !== on) d.toggle(name); };
  const choose = (k: HifzKind) => { set(kindKey(num_, 'weak'), k === 'weak'); set(kindKey(num_, 'strong'), k === 'strong'); setSession(1); };
  const tap = (by: 1 | -1) => {
    const before = pages.every((p) => repeated(d.draft, pageKey(p))), next = d.count(sessionKey(key, now), by);
    // Reaching the number marks the box, as pressing it would; going back below it unmarks it.
    if (boxFlips(before, pages.every((p) => repeated(next, pageKey(p))), !!next.checks[wirdKey('hifz')])) d.toggle(wirdKey('hifz'));
  };
  return (
    <>
      {pages.length > 1 && <div class="chips">{pages.map((p, i) => <button type="button" key={pageKey(p)} class="chip" aria-pressed={i === at} disabled={i > last} title={i > last ? 'أكمل الصفحة السابقة أولًا' : undefined} onClick={() => setAt(i)}>صفحة {pageLabel(p)}{repeated(d.draft, pageKey(p)) && <Icon name="check" />}</button>)}</div>}
      <fieldset disabled={locked} class="two-choices">
        <Choices legend={`نوع الحفظ لصفحة ${pageLabel(page)}`} value={kind} onChange={choose}
          options={[{ value: 'new' as const, label: KIND_NAME.new, hint: '٤٠ تكرارًا' }, { value: 'weak' as const, label: KIND_NAME.weak, hint: '٣٠ تكرارًا' },
            { value: 'strong' as const, label: KIND_NAME.strong, hint: '٢٠ تكرارًا، جلسة واحدة' }]} />
        {kind !== 'strong' && <Choices legend="الجلسات" value={two ? 2 : 1} onChange={(v) => { set(TWO_SESSIONS, v === 2); setSession(1); }}
          options={[{ value: 1, label: 'جلسة واحدة' }, { value: 2, label: 'جلستان', hint: `كل جلسة ${num(MIN_SESSION)} على الأقل` }]} />}
      </fieldset>
      {two && <div class="segments" role="group" aria-label="الجلسة">
        <button type="button" aria-pressed={session === 1} onClick={() => setSession(1)}>الأولى: {num(n1)}</button>
        <button type="button" aria-pressed={session === 2} disabled={n1 < MIN_SESSION} onClick={() => setSession(2)}>الثانية: {num(n2)} من {num(needs.second)}</button>
      </div>}
      <button type="button" class="dial" disabled={locked} aria-label={`تكرار ${num(n)} من ${num(need)}، اضغط للزيادة`} onClick={() => tap(1)}><span class="big">{num(n)}</span><span class="gold">من {num(need)}{two && now === 1 ? ' على الأقل' : ''}</span></button>
      <div class="dial-keys">
        <button type="button" class="round big-round" disabled={locked} aria-label="زد تكرارًا" onClick={() => tap(1)}>+</button>
        <button type="button" class="round big-round" disabled={locked || n === 0} aria-label="تراجع عن تكرار" onClick={() => tap(-1)}>−</button>
      </div>
      {two && <p class="hint center-text">المجموع {num(n1 + n2)}، والمطلوب {num(needs.second + n1 < target ? target : Math.max(target, n1 + needs.second))}.</p>}
      {repeated(d.draft, key) && <p class="reached"><Icon name="check" /> بلغت العدد المطلوب لهذه الصفحة</p>}
    </>
  );
}

const STEP_ICON: Record<string, IconName> = { listen: 'headphones', tafsir: 'today', attempt: 'bookmark', record: 'mic' };
type PageWird = Exclude<WirdKind, 'reading'>;
const WIRD_ICON: Record<PageWird, IconName> = { hifz: 'repeat', repeat: 'redo', rabt: 'link', review: 'redo' };

/** A step of the plan: its number on the line, and a card with an icon, the text and a box. */
function Step({ n, icon, title, sub, on, box, disabled, onOpen, empty, badge }:
  { n?: number; icon: IconName; title: string; sub: preact.ComponentChildren; on: boolean; box?: () => void; disabled?: boolean; onOpen?: () => void; empty?: boolean; badge?: preact.ComponentChildren }) {
  const text = <><span class="disc"><Icon name={icon} /></span><span class="step-text"><strong>{title}</strong><span class={`gold ${onOpen ? 'under' : ''}`}>{sub}</span>{badge}</span></>;
  return (
    <li class={`step ${on ? 'is-done' : ''} ${empty ? 'empty' : ''} ${n === undefined ? 'no-n' : ''}`}>
      {n !== undefined && <span class="step-n" aria-hidden="true">{num(n)}</span>}
      <div class="step-body">
        {onOpen ? <button type="button" class="step-open" aria-haspopup="dialog" onClick={onOpen}>{text}</button>
          : box ? <span class="step-open" onClick={disabled ? undefined : box}>{text}</span> : <span class="step-open">{text}</span>}
        {box && <label class="box"><input type="checkbox" checked={on} disabled={!!disabled} aria-label={title} onChange={box} /></label>}
      </div>
    </li>
  );
}

/** The reading wird: its own card above the plan, without a number (owner, Dec 7); its sheet records it. */
function ReadingStep({ today, locked }: { today: TodayData; locked: boolean }) {
  const [open, setOpen] = useState(false);
  if (!today.reading?.length) return null;
  return (
    <>
      <Step icon="layers" title="القراءة" on={today.doneAt.reading !== undefined} onOpen={() => setOpen(true)}
        sub={`${num(today.readingRequired ?? today.reading.length)} صفحة`}
        badge={<>
          {today.readingExcuseReason && <span class="badge v-excused">بعذر القراءة</span>}
          {today.doneAt.reading !== undefined && <span class="hint">سُجّل {time(today.doneAt.reading)}</span>}
        </>} />
      {open && <ReadingSheet t={today} canExcuse={!locked && !!today.canReadingExcuse} onClose={() => setOpen(false)} />}
    </>
  );
}

function PlanList({ me, today, d, locked }: { me: Me; today: TodayData; d: DraftApi; locked: boolean }) {
  const [open, setOpen] = useState<PageWird | null>(null)  , [recording, setRecording] = useState(false), [tafsir, setTafsir] = useState(false), [listen, setListen] = useState(false);
  const pages = groupPages(asItems(today.hifz)), hasHifz = pages.length > 0;
  const hifzDone = today.doneAt.hifz !== undefined, excused = today.excuseAt !== null && !hifzDone;
  const itemsOf = (k: PageWird): ReviewItem[] => (k === 'review' ? today.review : asItems(today[k]));
  let n = 0;
  const wird = (k: PageWird, title: string) => {
    const items = itemsOf(k), doneAt = today.doneAt[k], ranges = formatRanges(items);
    if (!items.length) return <Step key={k} n={++n} icon={WIRD_ICON[k]} title={title} sub="لا يوجد اليوم" on={false} empty />;
    const on = doneAt !== undefined || !!d.draft.checks[wirdKey(k)];
    return <Step key={k} n={++n} icon={WIRD_ICON[k]} title={title} on={on} disabled={locked || doneAt !== undefined} box={() => d.toggle(wirdKey(k))} onOpen={() => setOpen(k)}
      sub={k === 'hifz' ? kindsText(kindsOf(d.draft, today.hifz)) : <><span class="sr">{ranges.spoken}</span><span aria-hidden="true">{k === 'repeat' ? `الوجه ${ranges.text}، ${num(TARGET.repeat!)} مرات` : `من الوجه (${ranges.text})`}</span></>}
      badge={doneAt !== undefined ? <span class="hint">سُجّل {time(doneAt)}</span> : undefined} />;
  };
  return (
    <>
      <h2 class="plan-head"><Icon name="log" /> خطة اليوم بالترتيب</h2>
      <ol class="steps">
        {hasHifz ? (
          <>
            <Step n={++n} icon="today" title="رقم الوجه" on={hifzDone} onOpen={() => setOpen('hifz')} sub={pages.map(pageLabel).join('، ')}
              badge={<>
                <span class="hint">{[...new Set(pages.flatMap((p) => surahsOn(p.page)))].join('، ')}، {kindsText(kindsOf(d.draft, today.hifz))}</span>
                {excused && <span class="badge v-excused">معذور اليوم، ويُرحّل</span>}
                {me.focus?.current && <span class="hint">ملتزم بحفظ {shownName(me.focus.current)}، بقي {leftText(me.focus.leftPages)}</span>}
                {pages.some((p) => p.part !== 'full') && <span class="hint">قف عند أقرب نهاية آية لوسط الصفحة.</span>}
              </>} />
            {HIFZ_STEPS.map((x) => <Step key={x.id} n={++n} icon={STEP_ICON[x.id]!} title={x.label} sub={x.hint} on={hifzDone || !!d.draft.checks[stepKey(x.id)]}
              disabled={locked || hifzDone} box={() => d.toggle(stepKey(x.id))} onOpen={x.id === 'record' ? () => setRecording(true) : x.id === 'tafsir' ? () => setTafsir(true) : x.id === 'listen' ? () => setListen(true) : undefined} />)}
            {wird('hifz', 'تكرار الوجه غيبًا')}
          </>
        ) : wird('hifz', 'الحفظ')}
        {wird('repeat', 'تكرار الأمس')}
        {wird('rabt', 'ربط حصة اليوم غيبًا')}
        {wird('review', 'مراجعة غيبًا')}
      </ol>
      {recording && <RecordSheet day={today.day} pages={[...new Set(today.hifz.map((u) => Math.ceil(u / 2)))]}
        onRecorded={() => { if (!d.draft.checks[stepKey('record')]) d.toggle(stepKey('record')); }} onClose={() => setRecording(false)} />}
      {listen && <ListenSheet pages={[...new Set(today.hifz.map((u) => Math.ceil(u / 2)))]} onClose={() => setListen(false)}
        onDone={() => { if (!hifzDone && !d.draft.checks[stepKey('listen')]) d.toggle(stepKey('listen')); }} />}
      {tafsir && <TafsirSheet pages={[...new Set(today.hifz.map((u) => Math.ceil(u / 2)))]} onClose={() => setTafsir(false)} />}
      {open && (
        <Dialog sheet title={open === 'hifz' ? `الحفظ، الوجه ${pages.map(pageLabel).join('، ')}` : `${WIRD_NAME[open]} (${amount(itemsOf(open))})`} onClose={() => setOpen(null)}>
          {open === 'hifz' ? <HifzSheet today={today} d={d} locked={locked || hifzDone} /> : <Marks wird={open} items={itemsOf(open)} d={d} locked={locked} />}
          <Button onClick={() => setOpen(null)}>إغلاق</Button>
        </Dialog>
      )}
    </>
  );
}

function Clock({ timeZone, offset }: { timeZone: string; offset: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const { h, m, s } = cityTime(now + offset, timeZone);
  const hand = (angle: number, length: number, cls: string) => <line class={cls} x1="50" y1="50" x2="50" y2={50 - length} transform={`rotate(${angle} 50 50)`} />;
  return (
    <svg class="clock" viewBox="0 0 100 100" role="img" aria-label={`الساعة ${num(h)}:${num(m).padStart(2, '٠')}`}>
      <circle class="face" cx="50" cy="50" r="48" />
      {Array.from({ length: 12 }, (_, i) => <text key={i} x={50 + 39 * Math.sin((i + 1) * Math.PI / 6)} y={50 - 39 * Math.cos((i + 1) * Math.PI / 6) + 3}>{i + 1}</text>)}
      {hand((h % 12) * 30 + m / 2, 21, 'hand-h')}{hand(m * 6 + s / 10, 30, 'hand-m')}{hand(s * 6, 33, 'hand-s')}
      <circle class="pin" cx="50" cy="50" r="3" />
    </svg>
  );
}

/** What is left of the day, in the upper card. */
function Left({ at, offset }: { at: number; offset: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <span dir="ltr" class="digits-s">{duration(at - now - offset)}</span>;
}

function Overview({ me, at, label }: { me: Me; at: number | null; label: string }) {
  const { s } = useApp();
  const zone = me.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, now = Date.now() + s.offset;
  return (
    <section class="card overview" aria-label="ملخص">
      <div class="inset when">
        <Clock timeZone={zone} offset={s.offset} />
        <div><span>{cityDate(now, zone)}</span><strong>{hijriDate(now, zone, me.hijriShift ?? 0)}</strong>
          {at !== null && <span class="gold">{label} <Left at={at} offset={s.offset} /></span>}</div>
      </div>
      <dl class="pair">
        <div class={`inset miss-${missLevel(me.chancesLeft)}`}><span class="disc"><Icon name="warn" /></span><div><dt>التفريط هذا الشهر</dt><dd>{num(me.misses.length)}</dd></div></div>
        <div class={`inset miss-${missLevel(me.chancesLeft)}`}><span class="disc"><Icon name="shield" /></span><div><dt>الفرص الباقية</dt><dd>{num(me.chancesLeft)}</dd></div></div>
      </dl>
      <hr />
      <div class="pair">
        <a class="pill" href="#/stats"><Icon name="chart" /> إحصائياتي</a>
        <a class="pill" href="#/excuses"><Icon name="info" /> أعذار التوقف</a>
      </div>
    </section>
  );
}

/** After a long suspension: it continues where it stopped, with hifz paused. */
function RestCard({ me }: { me: Me }) {
  const { store, s } = useApp();
  const rest = me.rest!;
  return (
    <Note tone="plain" icon="redo">
      <strong>الحفظ الجديد متوقف مؤقتًا، بقي {num(rest.daysLeft)} {rest.daysLeft === 1 ? 'يوم' : rest.daysLeft <= 10 && rest.daysLeft > 2 ? 'أيام' : 'يومًا'}.</strong>
      <p>لأن الحساب بقي موقوفًا أكثر من أسبوع. تكمل من مكانك بالربط والمراجعة، و«إتمام» مطلوب كل يوم. يعود الحفظ {dayName(rest.until)}.</p>
      {rest.canExtend && <Button busy={s.busy === 'rest'} disabled={!store.canWrite} onClick={() => void store.write({ type: 'rest' })}>اجعلها أسبوعين</Button>}
    </Note>
  );
}

const RESULT: Record<LogVerdict, string> = {
  done: 'أُتمّ اليوم في وقته.', caught_up: 'استُدرك اليوم قبل الظهر.', excused: 'أُغلق اليوم بعذر، ويُرحّل الحفظ.',
  missed: 'حُسب هذا اليوم تفريطًا.', suspended: 'حُسب هذا اليوم ضمن أيام التوقيف.',
};

function UndoButton({ day }: { day: string }) {
  const { store, s } = useApp();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button busy={s.busy === 'undo'} disabled={!store.canWrite} onClick={() => setAsking(true)}><Icon name="redo" /> إلغاء الإتمام</Button>
      {asking && (
        <Dialog title="إلغاء الإتمام؟" onClose={() => setAsking(false)}>
          <p>يرجع اليوم مفتوحًا كأنك لم تضغط، ويُلغى ما سُجّل من حفظه. علاماتك على هذا الجهاز تبقى.</p>
          <p><strong>يلزم الإتمام من جديد قبل الفجر، وبعده استدراك حتى الظهر، ثم تفريط.</strong></p>
          <div class="row">
            <Button kind="main" disabled={!store.canWrite} onClick={() => { setAsking(false); void store.write({ type: 'undo', day }); }}>نعم، ألغِ الإتمام</Button>
            <Button onClick={() => setAsking(false)}>رجوع</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** The excuse of the open day, whichever way it was taken. */
function ExcuseBar({ me, today }: { me: Me; today: TodayData }) {
  const { store, s } = useApp();
  const [asking, setAsking] = useState(false);
  const range = (me.excuses ?? []).find((e) => e.endedAt === null && e.from <= today.day && today.day <= e.last);
  return (
    <Note tone="plain" icon="shield">
      <strong>معذور عن الحفظ{range && range.last > today.day ? ` حتى ${dayName(range.last)}` : ' اليوم'}</strong>
      {today.excuseReason && <p>{today.excuseReason}</p>}
      <Button busy={s.busy === 'endExcuse'} disabled={!store.canWrite} onClick={() => setAsking(true)}>إلغاء العذر</Button>
      {asking && (
        <Dialog title="إلغاء العذر؟" onClose={() => setAsking(false)}>
          <p>يعود ورد الحفظ مطلوبًا من هذا اليوم نفسه وما بعده. الأيام التي أتممتها بعذر تبقى كما هي.</p>
          <div class="row">
            <Button kind="main" disabled={!store.canWrite} onClick={() => { setAsking(false); void store.write({ type: 'endExcuse', id: range?.id ?? 'today' }); }}>نعم، ألغِ العذر</Button>
            <Button onClick={() => setAsking(false)}>رجوع</Button>
          </div>
        </Dialog>
      )}
    </Note>
  );
}

function Result({ day, verdict, late, nextFajr }: { day: string; verdict: LogVerdict | null; late?: boolean; nextFajr: number | null }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <section class="card result" tabIndex={-1} ref={ref} aria-label="نتيجة اليوم">
      {verdict ? <><Verdict verdict={verdict} late={late} /><p class="lead">{late ? 'استُدرك اليوم بعذر قبل الظهر، ويُرحّل الحفظ.' : RESULT[verdict]}</p></>
        : <p class="lead">أُغلق هذا اليوم. تعذّرت قراءة حكمه الآن، وتجده في السجل.</p>}
      <p>{dayName(day)}</p>
      {nextFajr !== null && <p>فجر اليوم التالي: {dateTime(nextFajr)}</p>}
    </section>
  );
}

function Complete({ today, remaining, stepsLeft, ready, d }: { today: TodayData; remaining: WirdKind[]; stepsLeft: number; ready: boolean; d: DraftApi }) {
  const { store, s } = useApp();
  const busy = s.busy === 'finish';
  const hifz = today.hifz.length > 0 && today.doneAt.hifz === undefined && !!d.draft.checks[wirdKey('hifz')];
  const left = [stepsLeft > 0 && `خطوات الحفظ (${num(stepsLeft)})`, ...remaining.map((k) => WIRD_NAME[k])].filter(Boolean).join('، ');
  const [asking, setAsking] = useState(false);
  const finish = (hifzOn?: HifzOn) => {
    setAsking(false);
    // Only the wirds still marked «تم» on this device, of the day's own lists.
    const times = Object.fromEntries(WIRD_ORDER.filter((k) => d.draft.at?.[k] !== undefined && d.draft.checks[wirdKey(k)] && today[k].length)
      .map((k) => [k, d.draft.at![k]!]));
    void store.write({ type: 'finish', day: today.day, hifz, target: hifz ? kindsOf(d.draft, today.hifz) : null, ...(hifzOn ? { hifzOn } : {}), times });
  };
  // Catching up with hifz: ask when it was memorized, which decides the day of its repeat.
  const catchingUp = today.isGrace || Date.now() + s.offset >= today.fajr;
  return (
    <section class={`complete ${ready ? 'ready' : ''}`} aria-label="إتمام اليوم">
      <Button kind="main" busy={busy} disabled={!ready || !store.canWrite}
        onClick={() => (hifz && catchingUp ? setAsking(true) : finish())}><Icon name="check" /> تأكيد إتمام البرنامج</Button>
      {asking && (
        <Dialog title="حفظت البارحة ولا اليوم؟" onClose={() => setAsking(false)}>
          <p>أنت تستدرك ورد {dayName(today.day)}. متى حفظت صفحات الحفظ؟</p>
          <ul>
            <li><strong>البارحة:</strong> حفظتها في يومها وتأخرت في غيرها، فتكرار الأمس لها <strong>اليوم</strong>.</li>
            <li><strong>اليوم:</strong> حفظتها الآن في الاستدراك، فتكرار الأمس لها <strong>غدًا</strong>.</li>
          </ul>
          <div class="row">
            <Button kind="main" disabled={!store.canWrite} onClick={() => finish('yesterday')}>حفظتها البارحة</Button>
            <Button kind="main" disabled={!store.canWrite} onClick={() => finish('today')}>حفظتها اليوم</Button>
          </div>
          <Button onClick={() => setAsking(false)}>رجوع</Button>
        </Dialog>
      )}
      <p class="hint center-text">{ready ? <strong>لم يُسجّل شيء بعد. {today.isGrace ? 'من لم يضغط حتى الظهر حُسب يومه تفريطًا.' : 'الضغط بعد الفجر استدراك، ومن لم يضغط حتى الظهر حُسب يومه تفريطًا.'}</strong>
        : left ? `بقي: ${left}.` : 'الإتمام غير متاح الآن حسب الخادم.'}</p>
    </section>
  );
}

/** From this many rabt pages a day, lowering the strong pages' period is suggested. */
const HEAVY_RABT = 80;

export function Today({ me, today }: { me: Me; today: TodayData }) {
  const { s } = useApp();
  const d = useDraft(me, today.day, today.hifz);
  const v = todayView(today, (k) => !!d.draft.checks[wirdKey(k)]);
  const working = v.kind === 'working', grace = working && v.grace;
  const hifzOpen = today.hifz.length > 0 && today.doneAt.hifz === undefined, hifzMarked = !!d.draft.checks[wirdKey('hifz')];
  // On an excused day the steps count only when its hifz is marked as done.
  const stepsLeft = hifzOpen && (today.excuseAt === null || hifzMarked) ? HIFZ_STEPS.filter((x) => !d.draft.checks[stepKey(x.id)]).length : 0;
  const ready = working && v.remaining.length === 0 && stepsLeft === 0;
  const earlier = s.result && s.result.day !== today.day ? s.result : null;
  return (
    <div class={grace ? 'grace' : ''}>
      <div class={grace ? '' : 'sr'}><Title sub={dayName(today.day)}>{grace ? 'استدراك يوم أمس' : 'ورد اليوم'}</Title></div>
      {earlier && <Result {...earlier} nextFajr={today.fajr} />}
      <NotesCard me={me} />
      {grace && (
        <Note tone="warn" icon="redo">
          <strong>هذه صفحة استدراك ليوم لم يكتمل قبل الفجر.</strong>
          <p>أكمل الناقص ثم اضغط «تأكيد إتمام البرنامج» قبل الظهر. يظهر ورد اليوم الجديد بعد ذلك، بمهلته المعتادة.</p>
        </Note>
      )}
      {today.isRepeat && working && <Note tone="plain" icon="redo"><p>هذه إعادة لورد يوم فُرّط فيه. ما علّمته من حفظه على هذا الجهاز بقي معلّمًا.</p></Note>}
      {v.kind === 'closed' && <Result day={today.day} verdict={v.verdict} nextFajr={today.fajr} />}
      {v.kind === 'closed' && today.canUndo && <div class="links"><UndoButton day={today.day} /></div>}
      {v.kind === 'missed' && <Result day={today.day} verdict="missed" nextFajr={null} />}
      <Overview me={me} at={working ? deadline(today) : v.kind === 'closed' ? today.fajr : null} label={v.kind === 'closed' ? 'الورد التالي بعد' : grace ? 'المتبقي حتى الظهر' : 'الوقت المتبقي'} />
      {v.kind === 'closed' && <Countdown label="ورد اليوم التالي يظهر بعد الفجر، بقي" at={today.fajr} />}
      {!d.saved && <Note tone="warn"><p>تعذّر حفظ العلامات على هذا الجهاز. قد تضيع عند إغلاق الصفحة.</p></Note>}
      {me.rest && <RestCard me={me} />}
      {me.exportDue && <Export due />}
      {working && today.rabt.length / 2 >= HEAVY_RABT && (me.rabtDays !== 0 || (me.splitRabt && me.strongRabt !== 0)) && (
        <Note tone="warn" icon="info"><p>ربطك اليوم {num(Math.ceil(today.rabt.length / 2))} صفحة. تقدر تخفف مدة الربط من <a href="#/amount">تغيير المقدار</a>.</p></Note>
      )}
      {working && today.excuseAt !== null && today.doneAt.hifz === undefined && <ExcuseBar me={me} today={today} />}
      {!!today.reading?.length && <section class="card plan" aria-label="القراءة"><ol class="steps"><ReadingStep today={today} locked={!working} /></ol></section>}
      <section class="card plan" aria-label="خطة اليوم">
        <PlanList me={me} today={today} d={d} locked={!working} />
        {working && <Countdown label={grace ? 'الوقت المتبقي حتى الظهر' : 'الوقت المتبقي'} at={deadline(today)} />}
        {working && <Complete today={today} remaining={v.remaining} stepsLeft={stepsLeft} ready={ready} d={d} />}
      </section>
      {working && <p class="hint center-text">العلامات على هذا الجهاز وحده، ولا يصل الخادم شيء قبل «تأكيد إتمام البرنامج».</p>}
    </div>
  );
}
