import { useState } from 'preact/hooks';
import type { PriorRange } from '../../shared/api';
import { Button, Field, Note, Title, useApp } from '../components';
import { num } from '../lib/format';
import { checkConfig, countPages, covers, JUZ_START, juzRange, mergeRanges, removeRange, validPage } from '../lib/setup';
import { AmountField, DirectionFields, NumberInput, PlaceFields, toConfig, type Draft } from './ConfigFields';

const STEPS = ['مقدار الحفظ', 'الاتجاه والبداية', 'المحفوظ سابقًا', 'المدينة والمواقيت'];

function Prior({ prior, onChange }: { prior: PriorRange[]; onChange: (r: PriorRange[]) => void }) {
  const [from, setFrom] = useState<number | null>(null), [to, setTo] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [round, setRound] = useState(0);
  const add = () => {
    if (!validPage(from) || !validPage(to)) return setError('أدخل رقمي صفحتين من ١ إلى ٦٠٤.');
    if (from > to) return setError('صفحة البداية بعد صفحة النهاية.');
    setError(undefined);
    onChange(mergeRanges([...prior, { fromPage: from, toPage: to }]));
    setFrom(null); setTo(null); setRound(round + 1);
  };
  return (
    <>
      <p>ما حفظته قبل البرنامج يدخل المراجعة فقط. اترك هذه الخطوة فارغة إن لم يوجد.</p>
      <div class="row" key={round}>
        <Field label="من صفحة" error={error}>{(p) => <NumberInput p={p} value={from} onChange={setFrom} />}</Field>
        <Field label="إلى صفحة">{(p) => <NumberInput p={p} value={to} onChange={setTo} />}</Field>
      </div>
      <Button onClick={add}>إضافة النطاق</Button>
      <fieldset class="juz">
        <legend>أو اختر أجزاء كاملة</legend>
        {JUZ_START.map((_, i) => {
          const r = juzRange(i + 1), on = covers(prior, r);
          return <label key={i} class="mark"><input type="checkbox" checked={on}
            onChange={() => onChange(on ? removeRange(prior, r) : mergeRanges([...prior, r]))} /><span><span class="sr">الجزء </span>{num(i + 1)}</span></label>;
        })}
      </fieldset>
      <p aria-live="polite"><strong>المجموع: {num(countPages(prior))} صفحة</strong></p>
      <ul class="plain">
        {prior.map((r) => (
          <li key={r.fromPage} class="row between"><span>من {num(r.fromPage)} إلى {num(r.toPage)}</span>
            <Button onClick={() => onChange(removeRange(prior, r))} aria-label={`حذف النطاق من ${num(r.fromPage)} إلى ${num(r.toPage)}`}>حذف</Button></li>
        ))}
      </ul>
    </>
  );
}

export function Setup() {
  const { store, s } = useApp();
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState(false);
  const [value, setValue] = useState<Draft>({ dailyUnits: 2, direction: 'from_start', startPage: 1, cityId: '', method: 'UmmAlQura', fajrAdjust: 0, dhuhrAdjust: 0 });
  const [prior, setPrior] = useState<PriorRange[]>([]);
  const errors = checkConfig(toConfig(value));
  const stepOk = [true, !errors.startPage, true, !errors.cityId && !errors.fajrAdjust && !errors.dhuhrAdjust][step];
  const props = { value, errors: tried ? errors : {}, onChange: (p: Partial<Draft>) => setValue((v) => ({ ...v, ...p })) };
  const go = (n: number) => { setTried(false); setStep(n); };
  const next = () => {
    if (!stepOk) return setTried(true);
    if (step < 3) return go(step + 1);
    void store.write({ type: 'setup', config: toConfig(value), prior });
  };
  return (
    <>
      <Title key={step} sub={`الخطوة ${num(step + 1)} من ${num(4)}`}>{STEPS[step]}</Title>
      <progress value={step + 1} max={4} aria-label="تقدم الإعداد" />
      <div class="card">
        {step === 0 && <AmountField {...props} />}
        {step === 1 && <DirectionFields {...props} />}
        {step === 2 && <Prior prior={prior} onChange={setPrior} />}
        {step === 3 && <PlaceFields {...props} />}
      </div>
      {step === 3 && <Note tone="plain"><p>عند الحفظ يبدأ برنامجك على الخادم. يمكن تغيير الإعدادات لاحقًا، وتسري من يوم تالٍ.</p></Note>}
      <div class="row">
        <Button kind="main" busy={s.busy === 'setup'} disabled={step === 3 && !store.canWrite} onClick={next}>{step === 3 ? 'حفظ وبدء البرنامج' : 'التالي'}</Button>
        {step > 0 && <Button disabled={s.busy !== null} onClick={() => go(step - 1)}>السابق</Button>}
      </div>
      <Button disabled={s.busy !== null} onClick={() => void store.signOut()}>تسجيل الخروج</Button>
    </>
  );
}
