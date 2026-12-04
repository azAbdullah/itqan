import { useState } from 'preact/hooks';
import { Button, Field, Note, Title, useApp } from '../components';

/** Same limit as the server's NAME_MAX. */
export const NAME_MAX = 50;
const clean = (v: string) => v.replace(/\s+/g, ' ').trim();

/** The user's own name; nothing is taken from Google but the address. */
export function NameForm({ initial, onSaved }: { initial: string; onSaved?: () => void }) {
  const { store } = useApp();
  const [name, setName] = useState(initial);
  const value = clean(name), ok = value.length > 0 && value.length <= NAME_MAX && value !== initial;
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (ok && await store.write({ type: 'name', name: value })) onSaved?.();
    }}>
      <Field label="اسمك" hint="يظهر لك ولمدير البرنامج فقط. بعد كتابته أول مرة تقدر تغيّره مرتين في كل 30 يومًا.">{(p) => <input {...p} type="text" autoComplete="name" maxLength={NAME_MAX} value={name} onInput={(e) => setName(e.currentTarget.value)} />}</Field>
      <Button kind="main" type="submit" disabled={!store.canWrite || !ok}>حفظ الاسم</Button>
    </form>
  );
}

export function NameScreen() {
  return (
    <section class="card">
      <Title sub="مرة واحدة">اكتب اسمك</Title>
      <Note tone="plain"><p>لا نأخذ من حساب Google إلا بريدك. اكتب الاسم الذي تريد أن يظهر، وتقدر تغيّره من الإعدادات.</p></Note>
      <NameForm initial="" />
    </section>
  );
}
