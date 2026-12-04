import { useState } from 'preact/hooks';
import { Button, Note, Title, useApp } from '../components';
import { num } from '../lib/format';
import { checkConfig } from '../lib/setup';
import { AmountField, PlaceFields, toConfig, type Draft } from './ConfigFields';

const STEPS = ['مقدار الحفظ', 'المدينة والمواقيت'];


export function Setup() {
  const { store, s } = useApp();
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState(false);
  const [value, setValue] = useState<Draft>({ dailyUnits: 2, cityId: '', method: 'UmmAlQura', fajrAdjust: 0, dhuhrAdjust: 0 });
  const errors = checkConfig(toConfig(value));
  const stepOk = [true, !errors.cityId && !errors.fajrAdjust && !errors.dhuhrAdjust][step];
  const props = { value, errors: tried ? errors : {}, onChange: (p: Partial<Draft>) => setValue((v) => ({ ...v, ...p })) };
  const go = (n: number) => { setTried(false); setStep(n); };
  const next = () => {
    if (!stepOk) return setTried(true);
    if (step < 1) return go(step + 1);
    // Everyone starts from nothing memorized; the start (a surah or a juz) is chosen in the settings.
    void store.write({ type: 'setup', config: toConfig(value), prior: [] });
  };
  return (
    <>
      <Title key={step} sub={`الخطوة ${num(step + 1)} من ${num(2)}`}>{STEPS[step]}</Title>
      <progress value={step + 1} max={2} aria-label="تقدم الإعداد" />
      <div class="card">
        {step === 0 && <AmountField {...props} />}
        {step === 1 && <PlaceFields {...props} />}
      </div>
      {step === 1 && <Note tone="plain"><p>يبدأ برنامجك من أول المصحف بلا محفوظ سابق. تقدر تختار البداية سورةً أو جزءًا من الإعدادات بعد الحفظ.</p></Note>}
      <div class="row">
        <Button kind="main" busy={s.busy === 'setup'} disabled={step === 1 && !store.canWrite} onClick={next}>{step === 1 ? 'حفظ وبدء البرنامج' : 'التالي'}</Button>
        {step > 0 && <Button disabled={s.busy !== null} onClick={() => go(step - 1)}>السابق</Button>}
      </div>
      <Button disabled={s.busy !== null} onClick={() => void store.signOut()}>تسجيل الخروج</Button>
    </>
  );
}
