import { useEffect, useRef, useState } from 'preact/hooks';
import { focusName, focusPages, JUZ_START, SURAHS, surahsOn, type Focus } from '../../domain/quran';
import type { WirdKind } from '../../domain/verdict';
import type { ReviewItem } from '../../domain/wird';
import type { LogVerdict, Me, Today as TodayData } from '../../shared/api';
import { Button, Dialog, Icon, Note, Title, useApp, Verdict } from '../components';
import { boundaryDelay, deadline } from '../lib/clock';
import { addCount, draftKey, HIFZ_STEPS, loadDraft, markKey, stepKey, TARGET, toggleCheck, type Draft } from '../lib/drafts';
import { amount, asItems, dateTime, dayName, duration, formatRanges, groupPages, num, pageKey, pageLabel, time } from '../lib/format';
import { userId } from '../lib/storage';
import { todayView, WIRD_NAME, WIRD_ORDER } from '../lib/view';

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

function useDraft(me: Me, day: string) {
  const { store } = useApp();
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
  return {
    draft, saved,
    toggle: (key: string) => keep(toggleCheck(kv, user, day, key)),
    count: (key: string, by: 1 | -1) => keep(addCount(kv, user, day, key, by)),
  };
}
type DraftApi = ReturnType<typeof useDraft>;

function Counter({ wird, items, start, d, onClose }: { wird: WirdKind; items: ReviewItem[]; start: number; d: DraftApi; onClose: () => void }) {
  const pages = groupPages(items), target = TARGET[wird]!;
  const [at, setAt] = useState(start);
  const page = pages[at]!, key = markKey(wird, pageKey(page)), n = d.draft.counts[key] ?? 0;
  return (
    <Dialog sheet title={`${WIRD_NAME[wird]}، صفحة ${pageLabel(page)}`} onClose={onClose}>
      <p class="hint">عدّاد على جهازك للمساعدة فقط. لا يُسجّل الورد إلا بزر «تم».</p>
      <p class="count"><span class="big">{num(n)}</span> <span>من {num(target)}</span></p>
      <progress value={Math.min(n, target)} max={target} aria-label={`تكرار صفحة ${pageLabel(page)}`} />
      {n >= target && <p class="reached"><Icon name="check" /> بلغت العدد المطلوب لهذه الصفحة</p>}
      {pages.length > 1 && (
        <div class="row">
          <Button disabled={at === 0} onClick={() => setAt(at - 1)}>الصفحة السابقة</Button>
          <Button disabled={at === pages.length - 1} onClick={() => setAt(at + 1)}>الصفحة التالية</Button>
        </div>
      )}
      <div class="row">
        <Button disabled={n === 0} onClick={() => d.count(key, -1)}>تراجع عن آخر تكرار</Button>
        <Button onClick={onClose}>إغلاق</Button>
      </div>
      <button type="button" class="tap" onClick={() => d.count(key, 1)}>تكرار +١</button>
    </Dialog>
  );
}

function Wird({ wird, today, d, locked }: { wird: WirdKind; today: TodayData; d: DraftApi; locked: boolean }) {
  const { store, s } = useApp();
  const [counter, setCounter] = useState<number | null>(null);
  const items: ReviewItem[] = wird === 'review' ? today.review : asItems(today[wird]);
  const pages = groupPages(items), ranges = formatRanges(items);
  const doneAt = today.doneAt[wird], target = TARGET[wird];
  const excused = wird === 'hifz' && today.excuseAt !== null && doneAt === undefined;
  const marked = pages.filter((p) => d.draft.checks[markKey(wird, pageKey(p))]).length;
  const name = WIRD_NAME[wird];
  const stepsLeft = wird === 'hifz' ? HIFZ_STEPS.filter((x) => !d.draft.checks[stepKey(x.id)]).length : 0;

  if (items.length === 0) return <section class="card wird empty"><h2>{name}</h2><p>لا يوجد اليوم</p></section>;
  return (
    <section class={`card wird ${doneAt === undefined ? '' : 'is-done'}`} aria-labelledby={`w-${wird}`}>
      <div class="wird-head">
        <h2 id={`w-${wird}`}>{name}</h2>
        {doneAt !== undefined ? <span class="badge v-done"><Icon name="check" /> سُجّل {time(doneAt)}</span>
          : excused ? <span class="badge v-excused"><Icon name="shield" /> عذر مسجّل</span>
            : <span class="badge"><Icon name="dot" /> لم يُسجّل</span>}
      </div>
      <p class="pages"><span class="sr">{ranges.spoken}</span><span aria-hidden="true">{ranges.text}</span></p>
      {wird === 'hifz' && <p class="hint">{[...new Set(pages.flatMap((p) => surahsOn(p.page)))].join('، ')}{pages.some((p) => p.part !== 'full') && '. قف عند أقرب نهاية آية لوسط الصفحة.'}</p>}
      <p class="hint">{amount(items)}{target ? `، التكرار ${num(target)} لكل صفحة` : ''}</p>
      {!locked && doneAt === undefined && (
        <>
          {wird === 'hifz' && (
            <fieldset class="steps">
              <legend>خطوات الحفظ قبل التكرار</legend>
              <ul class="marks">
                {HIFZ_STEPS.map((x) => (
                  <li key={x.id}><label class="mark"><input type="checkbox" checked={!!d.draft.checks[stepKey(x.id)]} onChange={() => d.toggle(stepKey(x.id))} /><span>{x.label} <span class="hint">({x.hint})</span></span></label></li>
                ))}
              </ul>
            </fieldset>
          )}
          <details class="drafts" open={pages.length <= 4}>
            <summary>علاماتي على هذا الجهاز ({num(marked)} من {num(pages.length)})</summary>
            <p class="hint">مسودة للمساعدة فقط، ليست تسجيلًا.</p>
            <ul class="marks">
              {pages.map((p, i) => {
                const key = markKey(wird, pageKey(p)), n = d.draft.counts[key] ?? 0;
                return (
                  <li key={key}>
                    <label class="mark"><input type="checkbox" checked={!!d.draft.checks[key]} onChange={() => d.toggle(key)} /><span><span class="sr">{name}، صفحة </span>{pageLabel(p)}</span></label>
                    {target && <button type="button" class="btn b-plain" onClick={() => setCounter(i)} aria-label={`عدّاد تكرار صفحة ${pageLabel(p)}، ${num(n)} من ${num(target)}`}>
                      {num(n)} من {num(target)}{n >= target && <Icon name="check" />}</button>}
                  </li>
                );
              })}
            </ul>
          </details>
          <Button kind={excused ? 'plain' : 'main'} busy={s.busy === 'done' && s.busyWird === wird} disabled={!store.canWrite || stepsLeft > 0}
            onClick={() => void store.write({ type: 'done', day: today.day, wird })}>تم: {name}</Button>
          {stepsLeft > 0 && <p class="hint">علّم خطوات الحفظ أولًا، بقي {num(stepsLeft)}.</p>}
        </>
      )}
      {counter !== null && counter < pages.length && <Counter wird={wird} items={items} start={counter} d={d} onClose={() => setCounter(null)} />}
    </section>
  );
}

const focusValue = (f: Focus | null) => (f ? `${f.kind}:${f.number}` : '');
const shownName = (f: Focus | null) => (f ? focusName(f).replace(/\d+/, (n) => num(Number(n))) : 'ترتيب المصحف');

/** What is memorized next: page order, or a surah or juz kept until it is finished. */
function FocusCard({ me }: { me: Me }) {
  const { store, s } = useApp();
  const [choice, setChoice] = useState('');
  const [asking, setAsking] = useState(false);
  const f = me.focus;
  const [kind, n] = choice.split(':');
  const chosen: Focus | null = choice === '' || choice === 'order' ? null : { kind: kind as Focus['kind'], number: Number(n) };
  const range = chosen && focusPages(chosen);
  const current = focusValue(f.next ? f.next.focus : f.current);
  return (
    <section class="card" aria-labelledby="focus-h">
      <h2 id="focus-h">ترتيب الحفظ</h2>
      <p><strong>{shownName(f.current)}</strong>{f.current && `، بقي ${f.leftPages === 0.5 ? 'نصف صفحة' : `${num(Math.ceil(f.leftPages))} صفحة`}`}</p>
      {f.next && <p>من ورد الحفظ التالي: <strong>{shownName(f.next.focus)}</strong></p>}
      {f.halfPage !== null && <p class="hint">أكمل صفحة {num(f.halfPage)} أولًا، ثم تستطيع الاختيار.</p>}
      {f.halfPage === null && !f.canChange && <p class="hint">بدأت حفظها، فالتزم بها حتى تنهيها. بعدها تختار غيرها أو يعود ترتيب المصحف.</p>}
      {f.canChange && (
        <>
          <label class="field"><span>اختيار سورة أو جزء</span>
            <select value={choice} disabled={!store.canWrite} onChange={(e) => setChoice(e.currentTarget.value)}>
              <option value="">اختر…</option>
              {current !== '' && <option value="order">ترتيب المصحف</option>}
              <optgroup label="السور">{SURAHS.map((x) => <option key={x.number} value={`surah:${x.number}`} disabled={current === `surah:${x.number}`}>{x.name}</option>)}</optgroup>
              <optgroup label="الأجزاء">{JUZ_START.map((_, i) => <option key={i} value={`juz:${i + 1}`} disabled={current === `juz:${i + 1}`}>الجزء {num(i + 1)}</option>)}</optgroup>
            </select>
          </label>
          <Button busy={s.busy === 'focus'} disabled={choice === '' || !store.canWrite} onClick={() => setAsking(true)}>اختيار</Button>
        </>
      )}
      {asking && (
        <Dialog title={`${shownName(chosen)}؟`} onClose={() => setAsking(false)}>
          {range && <p>الصفحات من {num(range.fromPage)} إلى {num(range.toPage)}، صفحات كاملة بكل ما فيها من السور، عدا ما حفظته.</p>}
          <p>{chosen ? 'يسري من ورد الحفظ التالي. تستطيع التغيير قبل حفظ أول جزء منها، وبعده تلتزم بها حتى تنهيها.' : 'يسري من ورد الحفظ التالي.'}</p>
          <div class="row">
            <Button kind="main" disabled={!store.canWrite} onClick={() => { setAsking(false); setChoice(''); void store.write({ type: 'focus', focus: chosen }); }}>تأكيد</Button>
            <Button onClick={() => setAsking(false)}>رجوع</Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

const RESULT: Record<LogVerdict, string> = {
  done: 'أُتمّ اليوم في وقته.', caught_up: 'استُدرك اليوم قبل الظهر.', excused: 'أُغلق اليوم بعذر، ويُرحّل الحفظ.',
  missed: 'حُسب هذا اليوم تفريطًا.', suspended: 'حُسب هذا اليوم ضمن أيام التوقيف.',
};

function Result({ day, verdict, nextFajr }: { day: string; verdict: LogVerdict | null; nextFajr: number | null }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <section class="card result" tabIndex={-1} ref={ref} aria-label="نتيجة اليوم">
      {verdict ? <><Verdict verdict={verdict} /><p class="lead">{RESULT[verdict]}</p></>
        : <p class="lead">أُغلق هذا اليوم. تعذّرت قراءة حكمه الآن، وتجده في السجل.</p>}
      <p>{dayName(day)}</p>
      {nextFajr !== null && <p>فجر اليوم التالي: {dateTime(nextFajr)}</p>}
    </section>
  );
}

function Complete({ today, remaining }: { today: TodayData; remaining: WirdKind[] }) {
  const { store, s } = useApp();
  const [asking, setAsking] = useState(false);
  const ready = today.canComplete, allDone = remaining.length === 0;
  return (
    <>
      {today.canExcuse && (
        <section class="card">
          <h2>عذر عن الحفظ</h2>
          <p>أنجزت كل الأوراد عدا الحفظ. العذر للحفظ وحده، ولا يُغلق اليوم: يبقى أن تضغط «إتمام» قبل الظهر.</p>
          <Button busy={s.busy === 'excuse'} disabled={!store.canWrite} onClick={() => setAsking(true)}>عذر</Button>
        </section>
      )}
      {asking && (
        <Dialog title="تسجيل عذر عن الحفظ؟" onClose={() => setAsking(false)}>
          <p>يُسجّل العذر في سجلك ولا يُحذف، ويُرحّل الحفظ غير المنجز.</p>
          <p><strong>بعد العذر يجب أن تضغط «إتمام» قبل الظهر، وإلا حُسب اليوم تفريطًا.</strong></p>
          <div class="row">
            <Button kind="main" disabled={!store.canWrite || !today.canExcuse} onClick={() => { setAsking(false); void store.write({ type: 'excuse', day: today.day }); }}>نعم، سجّل العذر</Button>
            <Button onClick={() => setAsking(false)}>رجوع</Button>
          </div>
        </Dialog>
      )}
      <section class={`card complete ${ready ? 'ready' : ''}`} aria-labelledby="complete-h">
        {ready ? (
          <>
            <h2 id="complete-h"><Icon name="warn" /> {allDone ? 'انتهت أورادك، ولم تضغط «إتمام» بعد' : 'العذر مسجّل، ولم تضغط «إتمام» بعد'}</h2>
            <p>لا يُحسب اليوم إلا بالضغط على «إتمام». {today.isGrace || !allDone ? 'من لم يضغط حتى الظهر حُسب يومه تفريطًا.' : 'الضغط بعد الفجر يُحسب استدراكًا، ومن لم يضغط حتى الظهر حُسب يومه تفريطًا.'}</p>
          </>
        ) : (
          <>
            <h2 id="complete-h">إتمام اليوم</h2>
            <p>{allDone ? 'الإتمام غير متاح الآن حسب الخادم.' : `بقي: ${remaining.map((k) => WIRD_NAME[k]).join('، ')}.`} زر منفصل لا بد منه لإغلاق اليوم.</p>
          </>
        )}
        <Button kind="main" busy={s.busy === 'complete'} disabled={!ready || !store.canWrite}
          onClick={() => void store.write({ type: 'complete', day: today.day })}>إتمام</Button>
      </section>
    </>
  );
}

export function Today({ me, today }: { me: Me; today: TodayData }) {
  const { s } = useApp();
  const d = useDraft(me, today.day);
  const v = todayView(today);
  const grace = v.kind === 'working' && v.grace;
  const earlier = s.result && s.result.day !== today.day ? s.result : null;
  return (
    <div class={grace ? 'grace' : ''}>
      <Title sub={dayName(today.day)}>{grace ? 'استدراك يوم أمس' : 'ورد اليوم'}</Title>
      {earlier && <Result {...earlier} nextFajr={today.fajr} />}
      {grace && (
        <Note tone="warn" icon="redo">
          <strong>هذه صفحة استدراك ليوم لم يكتمل قبل الفجر.</strong>
          <p>أكمل الناقص ثم اضغط «إتمام» قبل الظهر. يظهر ورد اليوم الجديد بعد ذلك، بمهلته المعتادة.</p>
        </Note>
      )}
      {today.isRepeat && v.kind === 'working' && <Note tone="plain" icon="redo"><p>هذه إعادة لورد يوم فُرّط فيه. الحفظ الذي أُنجز لا يُطلب من جديد.</p></Note>}
      {v.kind === 'closed' && <Result day={today.day} verdict={v.verdict} nextFajr={today.fajr} />}
      {v.kind === 'missed' && <Result day={today.day} verdict="missed" nextFajr={null} />}
      {v.kind === 'closed' ? <Countdown label="ورد اليوم التالي يظهر بعد الفجر، بقي" at={today.fajr} />
        : v.kind === 'working' && <Countdown label={grace ? 'بقي على الظهر' : 'بقي على الفجر'} at={deadline(today)} />}
      {!d.saved && <Note tone="warn"><p>تعذّر حفظ العلامات على هذا الجهاز. قد تضيع عند إغلاق الصفحة.</p></Note>}
      {WIRD_ORDER.map((w) => <Wird key={w} wird={w} today={today} d={d} locked={v.kind !== 'working'} />)}
      {me.focus && <FocusCard me={me} />}
      {v.kind === 'working' && <Complete today={today} remaining={v.remaining} />}
      {v.kind === 'working' && v.waitingForComplete && (
        <a class="jump" href="#complete-h" onClick={(e) => {
          e.preventDefault();
          const button = document.querySelector<HTMLButtonElement>('.complete .btn');
          button?.scrollIntoView({ block: 'center' });
          button?.focus();
        }}><Icon name="warn" /> لم تضغط «إتمام» بعد. انتقل إلى الزر</a>
      )}
      <p class="foot">فرص هذا الشهر الباقية: {num(me.chancesLeft)}{me.misses.length > 0 && `، التفريطات: ${num(me.misses.length)}`}. المحفوظ: {num(me.memorizedUnits / 2)} صفحة.</p>
    </div>
  );
}
