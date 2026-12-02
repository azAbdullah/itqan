import { useEffect, useState } from 'preact/hooks';
import type { Me } from '../../shared/api';
import { Button, Dialog, Field, Note, Title, useApp } from '../components';
import { checkConfig } from '../lib/setup';
import { userId } from '../lib/storage';
import { AmountField, DirectionFields, PlaceFields, toConfig, type Draft } from './ConfigFields';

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
      <AmountField {...props} /><DirectionFields {...props} /><PlaceFields {...props} />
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

function DeleteAccount({ me }: { me: Me }) {
  const { store, s } = useApp();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const match = typed.trim().toLowerCase() === userId(me);
  useEffect(() => { if (!open) setTyped(''); }, [open]);
  return (
    <section class="card">
      <h2>حذف الحساب</h2>
      <p>يحذف حسابك وسجلك من الخادم نهائيًا، ولا يمكن التراجع. صدّر بياناتك أولًا إن أردتها.</p>
      <Button kind="danger" disabled={!store.canWrite} onClick={() => setOpen(true)}>حذف الحساب…</Button>
      {open && (
        <Dialog title="حذف الحساب نهائيًا" onClose={() => setOpen(false)}>
          <p>للتأكيد اكتب بريدك: <bdi dir="ltr">{me.email}</bdi></p>
          <Field label="البريد">{(p) => <input {...p} type="email" dir="ltr" autocomplete="off" autocapitalize="none" spellcheck={false} value={typed} onInput={(e) => setTyped(e.currentTarget.value)} />}</Field>
          <div class="row">
            <Button kind="danger" busy={s.busy === 'delete'} disabled={!match || !store.canWrite} onClick={() => { setOpen(false); void store.write({ type: 'delete' }); }}>حذف نهائي</Button>
            <Button onClick={() => setOpen(false)}>رجوع</Button>
          </div>
        </Dialog>
      )}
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

export const AccountTools = ({ me }: { me: Me }) => <><Export /><SignOut /><DeleteAccount me={me} /></>;

export function Settings({ me }: { me: Me }) {
  return (
    <>
      <Title sub={<>{me.name} <bdi dir="ltr">{me.email}</bdi></>}>الإعدادات</Title>
      {me.state !== 'active' ? <Note tone="plain" icon="pause"><p>لا تُغيّر إعدادات البرنامج أثناء التوقيف.</p></Note>
        : me.config && <ConfigForm key={userId(me)} me={me} />}
      <AccountTools me={me} />
    </>
  );
}
