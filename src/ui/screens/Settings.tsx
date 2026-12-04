import { useState } from 'preact/hooks';
import type { Me } from '../../shared/api';
import { Button, Note, Title, useApp } from '../components';
import { checkConfig } from '../lib/setup';
import { userId } from '../lib/storage';
import { FocusCard } from './FocusCard';
import { AmountField, PlaceFields, toConfig, type Draft } from './ConfigFields';
import { NameForm } from './Name';

function ConfigForm({ me }: { me: Me }) {
  const { store, s } = useApp();
  // Keeps what was submitted: the server may answer with the config still in effect today.
  const [value, setValue] = useState<Draft>(me.config!);
  const [tried, setTried] = useState(false);
  const errors = checkConfig(toConfig(value));
  const props = { value, errors: tried ? errors : {}, onChange: (p: Partial<Draft>) => setValue((v) => ({ ...v, ...p })) };
  const save = () => {
    setTried(true);
    if (Object.keys(errors).length === 0) void store.write({ type: 'config', config: toConfig(value) });
  };
  return (
    <section class="card">
      <h2>إعدادات البرنامج</h2>
      <p class="hint">أي تغيير يسري من يوم البرنامج التالي، ولا يغيّر مهلة اليوم المفتوح.</p>
      <AmountField {...props} /><PlaceFields {...props} />
      <Button kind="main" busy={s.busy === 'config'} disabled={!store.canWrite} onClick={save}>حفظ الإعدادات</Button>
    </section>
  );
}

function Export() {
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
    } catch {
      setState('failed');
    }
  };
  return (
    <section class="card">
      <h2>تصدير بياناتي</h2>
      <p>ملف JSON فيه كل ما يملكه حسابك على الخادم. احفظه في مكان خاص.</p>
      <Button disabled={!store.canWrite || state === 'busy'} onClick={() => void run()}>{state === 'busy' ? 'جارٍ التصدير…' : 'تصدير'}</Button>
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
        <p class="hint">يتغير ورد حفظ اليوم فورًا إن لم تضغط «إتمام» ولم يكن على اليوم عذر، وإلا فمن يوم البرنامج التالي. ثلاث مرات في اليوم على الأكثر.</p>
        <Button kind="main" busy={s.busy === 'config'} disabled={!store.canWrite || !changed} onClick={() => void store.write({ type: 'config', config: toConfig(value) })}>تعديل</Button>
      </section>
    </>
  );
}

export const AccountTools = () => <><Export /><SignOut /></>;

export function Settings({ me }: { me: Me }) {
  return (
    <>
      <Title sub={<>{me.name} <bdi dir="ltr">{me.email}</bdi></>}>الإعدادات</Title>
      {me.state !== 'active' ? <Note tone="plain" icon="pause"><p>لا تُغيّر إعدادات البرنامج أثناء التوقيف.</p></Note>
        : me.config && <>{me.focus && <FocusCard key={JSON.stringify([me.focus.current, me.focus.next])} me={me} />}<ConfigForm key={userId(me)} me={me} /></>}
      <section class="card" aria-label="الاسم"><h2>الاسم</h2><NameForm key={me.name} initial={me.name} /></section>
      <AccountTools />
    </>
  );
}
