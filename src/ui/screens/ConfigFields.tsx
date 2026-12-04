import { useEffect, useState } from 'preact/hooks';
import type { Method } from '../../domain/clock';
import type { Config, DailyUnits } from '../../shared/api';
import { Button, Choices, Field, Note, useApp } from '../components';
import { num, parseNum } from '../lib/format';
import { call } from '../lib/http';
import { METHOD_NAME, parseCities, type City, type ConfigErrors } from '../lib/setup';

export type Draft = Config;
export const toConfig = (d: Draft): Config => ({
  cityId: d.cityId, method: d.method, fajrAdjust: d.fajrAdjust, dhuhrAdjust: d.dhuhrAdjust,
  dailyUnits: d.dailyUnits,
});

interface Props { value: Draft; errors: ConfigErrors; onChange: (patch: Partial<Draft>) => void }

const AMOUNTS: { value: DailyUnits; label: string }[] = [
  { value: 1, label: 'نصف صفحة' }, { value: 2, label: 'صفحة' }, { value: 4, label: 'صفحتان' }, { value: 6, label: '٣ صفحات' },
  { value: 8, label: '٤ صفحات' }, { value: 10, label: '٥ صفحات' }, { value: 12, label: '٦ صفحات' },
];

export const AmountField = ({ value, onChange }: Props) => (
  <Choices legend="مقدار الحفظ اليومي" value={value.dailyUnits} onChange={(dailyUnits) => onChange({ dailyUnits })}
    options={AMOUNTS} />
);

export function NumberInput({ p, value, onChange }: { p: object; value: number | null; onChange: (n: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : num(value));
  // Follow changes from outside without rewriting what is being typed.
  useEffect(() => { if ((parseNum(text) ?? 0) !== value && value !== null) setText(num(value)); }, [value]);
  return <input {...p} type="text" inputMode="numeric" autocomplete="off" value={text}
    onInput={(e) => { setText(e.currentTarget.value); onChange(parseNum(e.currentTarget.value)); }} />;
}

const ADJUST = Array.from({ length: 61 }, (_, i) => i - 30);
const adjustLabel = (n: number) => n === 0 ? 'بلا تعديل' : n > 0 ? `تأخير ${num(n)} دقيقة` : `تقديم ${num(-n)} دقيقة`;

export function PlaceFields({ value, errors, onChange }: Props) {
  const { store, s } = useApp();
  const [cities, setCities] = useState<City[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const reply = await call(store.deps.fetch, { method: 'GET', path: '/api/cities' });
    const list = reply.kind === 'ok' ? parseCities(reply.data) : null;
    if (list) setCities(list); else setFailed(true);
  };
  useEffect(() => { if (s.online) void load(); }, [s.online]);
  const pick = (id: string) => {
    const city = cities?.find((c) => c.id === id);
    onChange(city ? { cityId: id, method: city.method } : { cityId: id });
  };
  return (
    <>
      <Field label="المدينة" error={errors.cityId} hint="تُحسب منها مواقيت الفجر والظهر على الخادم. تُغيّر المدينة مرة كل سبعة أيام.">{(p) => (
        <select {...p} value={value.cityId} disabled={!cities} onChange={(e) => pick(e.currentTarget.value)}>
          <option value="">{cities ? 'اختر مدينتك' : failed ? 'تعذّر التحميل' : 'جارٍ تحميل المدن…'}</option>
          {cities?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          {value.cityId && !cities?.some((c) => c.id === value.cityId) && <option value={value.cityId}>{value.cityId}</option>}
        </select>)}
      </Field>
      {failed && <Note tone="bad"><p>تعذّر تحميل قائمة المدن.</p><Button onClick={() => void load()} disabled={!s.online}>إعادة المحاولة</Button></Note>}
      <Field label="طريقة حساب المواقيت" hint="تُختار تلقائيًا مع المدينة ويمكن تغييرها.">{(p) => (
        <select {...p} value={value.method} onChange={(e) => onChange({ method: e.currentTarget.value as Method })}>
          {(Object.keys(METHOD_NAME) as Method[]).map((m) => <option key={m} value={m}>{METHOD_NAME[m]}</option>)}
        </select>)}
      </Field>
      {(['fajrAdjust', 'dhuhrAdjust'] as const).map((k) => (
        <Field key={k} label={k === 'fajrAdjust' ? 'تعديل الفجر' : 'تعديل الظهر'} error={errors[k]}>{(p) => (
          <select {...p} value={value[k]} onChange={(e) => onChange({ [k]: Number(e.currentTarget.value) })}>
            {ADJUST.map((n) => <option key={n} value={n}>{adjustLabel(n)}</option>)}
          </select>)}
        </Field>
      ))}
    </>
  );
}
