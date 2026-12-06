import { useState } from 'preact/hooks';
import type { Me, Role } from '../../shared/api';
import { Button, Note, Title, useApp } from '../components';
import { sendSupervision } from '../lib/supervision';

const CHOICES: { role: Role; label: string; hint: string }[] = [
  { role: 'student', label: 'حافظ', hint: 'لك ورد يومي تحفظه وتراجعه.' },
  { role: 'supervisor', label: 'متابع', hint: 'تتابع التزام من يدعوك، بلا ورد لك.' },
  { role: 'both', label: 'الاثنين', hint: 'لك وردك، وتتابع غيرك أيضًا.' },
];

/** Once per account, after the name: what it is. An account with a wird picks between student and both. */
export function RoleChoice({ me }: { me: Me }) {
  const { store } = useApp();
  const [busy, setBusy] = useState<Role | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasWird = me.state !== 'setup';
  const pick = async (role: Role) => {
    setBusy(role);
    const e = await sendSupervision(store, me, '/api/role', { role });
    setError(e);
    if (!e) await store.refresh();
    setBusy(null);
  };
  return (
    <>
      <Title sub="مرة واحدة، ويغيّره المدير بعدها">شو بدك تكون؟</Title>
      {CHOICES.filter((c) => !hasWird || c.role !== 'supervisor').map((c) => (
        <section class="card" key={c.role}>
          <h2>{c.label}</h2>
          <p>{c.hint}</p>
          <Button kind="main" busy={busy === c.role} disabled={busy !== null} onClick={() => void pick(c.role)}>{c.label}</Button>
        </section>
      ))}
      {error && <Note tone="bad"><p>{error}</p></Note>}
    </>
  );
}
