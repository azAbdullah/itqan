import { useState } from 'preact/hooks';
import { STRONG_RABT, type Me, type ReviewDays, type StrongRabt } from '../../shared/api';
import { Button, Choices, Note, Title, useApp } from '../components';
import { num } from '../lib/format';
import { checkConfig } from '../lib/setup';
import { userId } from '../lib/storage';
import { FocusCard } from './FocusCard';
import { AmountField, PlaceFields, toConfig, type Draft } from './ConfigFields';
import { NameForm } from './Name';
import { ReadingSettings } from './Reading';
import { FollowersCard } from './Followers';

function ConfigForm({ me }: { me: Me }) {
  const { store, s } = useApp();
  // Keeps what was submitted: the server may answer with the config still in effect today.
  const [value, setValue] = useState<Draft>(me.config!);
  const [tried, setTried] = useState(false);
  const errors = checkConfig(toConfig(value));
  const props = { value, errors: tried ? errors : {}, onChange: (p: Partial<Draft>) => setValue((v) => ({ ...v, ...p })) };
  const save = () => {
    setTried(true);
    // The amount belongs to «تغيير المقدار»: the one in force is kept, never a stale copy from this form.
    if (Object.keys(errors).length === 0) void store.write({ type: 'config', config: { ...toConfig(value), dailyUnits: me.config!.dailyUnits } });
  };
  return (
    <section class="card">
      <h2>إعدادات البرنامج</h2>
      <p class="hint">أي تغيير يسري من يوم البرنامج التالي، ولا يغيّر مهلة اليوم المفتوح.</p>
      <p class="hint">مقدار الحفظ يُغيَّر من «تغيير المقدار».</p>
      <PlaceFields {...props} />
      <Button kind="main" busy={s.busy === 'config'} disabled={!store.canWrite} onClick={save}>حفظ الإعدادات</Button>
    </section>
  );
}

/** The whole record as a file; also the weekly copy the home screen suggests. */
export function Export({ due }: { due?: boolean }) {
  const { store, s } = useApp();
  const [state, setState] = useState<'idle' | 'busy' | 'ok' | 'failed'>('idle');
  const run = async () => {
    setState('busy');
    try {
      const res = await store.deps.fetch('/api/export', { method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'manual' });
      if (res.status === 401) { setState('failed'); void store.refresh(); return; }
      // Only our server's JSON is saved, never an error page under the export's name.
      if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error('export failed');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `hifz-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState('ok');
      // The server notes a finished download; the reminder goes away for a week.
      setTimeout(() => void store.refresh(), 1500);
    } catch {
      setState('failed');
    }
  };
  return (
    <section class={due ? 'card note n-warn' : 'card'}>
      <h2>{due ? 'احفظ نسخة من سجلك' : 'تصدير بياناتي'}</h2>
      <p>{due ? 'مرّ أسبوع على آخر نسخة. نزّل ملف سجلك واحفظه في مكان خاص، فهو نسختك إن حدث شيء للخادم.'
        : 'ملف JSON فيه كل ما يملكه حسابك على الخادم. احفظه في مكان خاص.'}</p>
      <Button disabled={!store.canWrite || state === 'busy'} onClick={() => void run()}>{state === 'busy' ? 'جارٍ التصدير…' : due ? 'نزّل النسخة' : 'تصدير'}</Button>
      <div role="status">
        {state === 'ok' && <p>بدأ تنزيل الملف.</p>}
        {state === 'failed' && <p class="error">تعذّر التصدير.{s.online ? '' : ' يلزم اتصال.'}</p>}
      </div>
    </section>
  );
}

function SignOut() {
  const { store, s } = useApp();
  const online = s.live && s.online;
  return (
    <section class="card">
      <h2>الخروج</h2>
      <p>{online ? 'ينهي الجلسة ويمسح النسخة المحفوظة والعلامات من هذا الجهاز.'
        : 'بلا اتصال تُمسح النسخة والعلامات من هذا الجهاز فقط، وتبقى جلستك على الخادم حتى تتصل وتسجّل الخروج.'}</p>
      <Button busy={s.busy === 'signout'} disabled={s.busy !== null} onClick={() => void store.signOut()}>{online ? 'تسجيل الخروج' : 'مسح بياناتي من هذا الجهاز'}</Button>
    </section>
  );
}

/** Days of a review cycle: 6 like Tikrar, or 7; from the next cycle. */
function ReviewDaysCard({ me }: { me: Me }) {
  const { store, s } = useApp();
  const [days, setDays] = useState<ReviewDays>(me.reviewDays);
  return (
    <section class="card" aria-label="أيام دورة المراجعة">
      <Choices legend="أيام دورة المراجعة" value={days} onChange={setDays}
        options={[{ value: 6 as const, label: '٦ أيام', hint: 'مثل تكرار (موصى به)' }, { value: 7 as const, label: '٧ أيام', hint: 'مراجعة أخف كل يوم' }]} />
      <p class="hint">يسري من الدورة القادمة: الدورة الجارية تكمل أجزاءها. بعد ختم المصحف تبقى المراجعة بالأحزاب السبعة.</p>
      <Button kind="main" busy={s.busy === 'reviewDays'} disabled={!store.canWrite || days === me.reviewDays} onClick={() => void store.write({ type: 'reviewDays', days })}>حفظ</Button>
    </section>
  );
}

/** How long old strong pages stay in rabt; 30 like every page unless the load is too heavy. */
export function StrongRabtCard({ me }: { me: Me }) {
  const { store, s } = useApp();
  const [days, setDays] = useState<StrongRabt>(me.strongRabt);
  return (
    <section class="card" id="strong-rabt" aria-label="مدة ربط الحفظ القديم القوي">
      <Choices legend="مدة ربط الحفظ القديم القوي" value={days} onChange={setDays}
        options={STRONG_RABT.map((n) => ({ value: n, label: n === 10 ? `${num(n)} أيام` : `${num(n)} يومًا`, hint: n === 30 ? 'مثل باقي الصفحات (موصى به)' : undefined }))} />
      <p class="hint">تسري على كل صفحات «القديم القوي»، ما حُفظ منها وما سيُحفظ. الصفحة التي تجاوزت المدة تنتقل إلى المراجعة مع بداية الدورة التالية. خففها إذا ثقل الربط.</p>
      <Button kind="main" busy={s.busy === 'strongRabt'} disabled={!store.canWrite || days === me.strongRabt} onClick={() => void store.write({ type: 'strongRabt', days })}>حفظ</Button>
    </section>
  );
}

/** The daily amount on a screen of its own; the rest of the settings is kept as it is. */
export function Amount({ me }: { me: Me }) {
  const { store, s } = useApp();
  const [value, setValue] = useState<Draft>(me.config!);
  const changed = value.dailyUnits !== me.config!.dailyUnits;
  return (
    <>
      <Title>تغيير المقدار</Title>
      <section class="card">
        <AmountField value={value} errors={{}} onChange={(p) => setValue((v) => ({ ...v, ...p }))} />
        <p class="hint">يتغير ورد حفظ اليوم فورًا إن لم تضغط «إتمام» ولم يكن على اليوم عذر، وإلا فمن يوم البرنامج التالي. خمس مرات في اليوم على الأكثر.</p>
        <Button kind="main" busy={s.busy === 'config'} disabled={!store.canWrite || !changed} onClick={() => void store.write({ type: 'config', config: toConfig(value) })}>تعديل</Button>
      </section>
      <ReviewDaysCard me={me} />
      <StrongRabtCard me={me} />
      <ReadingSettings key={JSON.stringify(me.reading)} me={me} />
    </>
  );
}

export const AccountTools = () => <><Export /><SignOut /></>;

export function Settings({ me }: { me: Me }) {
  return (
    <>
      <Title sub={<>{me.name} <bdi dir="ltr">{me.email}</bdi></>}>الإعدادات</Title>
      {me.role === 'supervisor' ? null : me.state !== 'active' ? <Note tone="plain" icon="pause"><p>لا تُغيّر إعدادات البرنامج أثناء التوقيف.</p></Note>
        : me.config && <>{me.focus && <FocusCard key={JSON.stringify([me.focus.current, me.focus.next])} me={me} />}<ConfigForm key={userId(me)} me={me} /></>}
      <section class="card" aria-label="الاسم"><h2>الاسم</h2><NameForm key={me.name} initial={me.name} /></section>
      {me.role !== 'supervisor' && <FollowersCard me={me} />}
      <AccountTools />
    </>
  );
}
