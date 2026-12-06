import { useEffect, useState } from 'preact/hooks';
import type { Link, Me, SentNote } from '../../shared/api';
import { Button, Field, Note, useApp } from '../components';
import { dateTime } from '../lib/format';
import { call } from '../lib/http';
import { sendSupervision, useSupervision } from '../lib/supervision';

const STATUS = (l: Link): string => (l.by === 'admin' ? 'بقرار المدير' : l.status === 'pending' ? 'بانتظار الموافقة' : 'يتابعك');

/** Settings: who follows me, inviting one by address, and whether they read my reasons. */
export function FollowersCard({ me }: { me: Me }) {
  const { store } = useApp();
  const { data, reload } = useSupervision(store);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError(await sendSupervision(store, me, path, body));
    setBusy(false);
    await reload();
  };
  if (!data) return null;
  return (
    <section class="card" aria-label="المتابعون">
      <h2>المتابعون</h2>
      {data.supervisors.length === 0 ? <p class="hint">لا يتابعك أحد.</p> : (
        <ul class="history">{data.supervisors.map((l) => (
          <li key={l.id}>{l.name || 'بلا اسم'}: {STATUS(l)}
            {l.by === 'student' && <> <Button disabled={busy} onClick={() => void act('/api/supervisors/cancel', { supervisorId: l.id })}>إلغاء</Button></>}
          </li>
        ))}</ul>
      )}
      <Field label="دعوة متابع ببريده">
        {(p) => <input {...p} type="email" dir="ltr" value={email} onInput={(e) => setEmail(e.currentTarget.value)} />}
      </Field>
      <Button kind="main" busy={busy} disabled={!email.trim()} onClick={() => void act('/api/supervisors/invite', { email: email.trim() }).then(() => setEmail(''))}>دعوة</Button>
      <label class="mark">
        <input type="checkbox" checked={data.shareReasons} disabled={busy} onChange={(e) => void act('/api/share-reasons', { share: e.currentTarget.checked })} />
        يرى متابعيّ أسباب أعذاري
      </label>
      {error && <Note tone="bad"><p>{error}</p></Note>}
    </section>
  );
}

/** Home: each unread note until «قرأت». */
export function NotesCard({ me }: { me: Me }) {
  const { store } = useApp();
  const { data, reload } = useSupervision(store);
  if (!data || data.notes.length === 0) return null;
  return (
    <>{data.notes.map((n) => (
      <Note key={n.id} tone="plain" icon="bell">
        <p class="prewrap">من {n.from || 'متابعك'}: {n.text}</p>
        <Button onClick={() => void sendSupervision(store, me, '/api/notes/read', { id: n.id }).then(reload)}>قرأت</Button>
      </Note>
    ))}</>
  );
}

/** «طلابي»: students who invited me and wait for my answer. */
export function Invitations({ me, onChange }: { me: Me; onChange: () => void }) {
  const { store } = useApp();
  const { data, reload } = useSupervision(store);
  if (!data || data.invitations.length === 0) return null;
  const answer = async (studentId: string, accept: boolean) => {
    await sendSupervision(store, me, '/api/supervision/answer', { studentId, accept });
    await reload();
    onChange();
  };
  return (
    <section class="card" aria-label="دعوات المتابعة">
      <h2>دعوات المتابعة</h2>
      <ul class="history">{data.invitations.map((l) => (
        <li key={l.id}>{l.name || 'بلا اسم'} يدعوك لمتابعته.{' '}
          <Button kind="main" onClick={() => void answer(l.id, true)}>قبول</Button>{' '}
          <Button onClick={() => void answer(l.id, false)}>رفض</Button>
        </li>
      ))}</ul>
    </section>
  );
}

/** A student's page: writing a note, and the notes sent before with whether they were read. */
export function NoteBox({ me, studentId }: { me: Me; studentId: string }) {
  const { store } = useApp();
  const [text, setText] = useState('');
  const [sent, setSent] = useState<SentNote[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/students/notes?id=${encodeURIComponent(studentId)}`;
  const load = async () => {
    const r = await call(store.deps.fetch, { method: 'GET', path });
    if (r.kind === 'ok') setSent((r.data as { notes: SentNote[] }).notes);
  };
  useEffect(() => { void load(); }, [path]);
  const send = async () => {
    setBusy(true);
    const e = await sendSupervision(store, me, '/api/notes', { studentId, text: text.trim() });
    setBusy(false);
    setError(e);
    if (!e) { setText(''); await load(); }
  };
  return (
    <section class="card" aria-label="الملاحظات">
      <h2>الملاحظات</h2>
      <Field label="ملاحظة للطالب" hint={`${text.trim().length} من 500`}>
        {(p) => <textarea {...p} maxLength={500} value={text} onInput={(e) => setText(e.currentTarget.value)} />}
      </Field>
      <Button kind="main" busy={busy} disabled={!text.trim()} onClick={() => void send()}>إرسال</Button>
      {error && <Note tone="bad"><p>{error}</p></Note>}
      {sent.length > 0 && <ul class="history">{sent.map((n) => (
        <li key={n.id}><span class="prewrap">{n.text}</span> <span class="hint">({dateTime(n.at)}، {n.readAt ? 'قُرئت' : 'لم تُقرأ'})</span></li>
      ))}</ul>}
    </section>
  );
}
