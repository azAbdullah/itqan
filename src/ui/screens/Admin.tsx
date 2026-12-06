import { useEffect, useState } from 'preact/hooks';
import type { AccountState, AdminOverview, AdminUser, Me, Role } from '../../shared/api';
import { Button, Dialog, Field, Note, Title, useApp, Verdict } from '../components';
import { dateTime, dayName, num } from '../lib/format';
import { call, message } from '../lib/http';

const STATE: Record<AccountState, string> = {
  setup: 'لم يبدأ', active: 'نشط', suspended: 'موقوف', awaiting_approval: 'تعهّد وينتظر موافقتك', revoked: 'دعوته ملغاة',
};
const ROLE: Record<Role, string> = { student: 'حافظ', supervisor: 'متابع فقط', both: 'الاثنين' };
const ACTION: Record<string, string> = {
  role: 'تغيير النوع', supervise_link: 'ربط متابع', supervise_unlink: 'فك متابع',
  invite_add: 'دعوة', invite_revoke: 'إلغاء دعوة', invite_restore: 'إعادة دعوة', suspend: 'توقيف', reopen: 'فتح حساب',
  cancel_miss: 'إلغاء تفريط', publish_announcement: 'إعلان', publish_pledge: 'نص التعهد', publish_hijri: 'تعديل الشهر الهجري',
};

interface Pending { title: string; path: string; body: Record<string, unknown>; done: string }

export function Admin({ me }: { me: Me }) {
  const { store, s } = useApp();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(''), [announcement, setAnnouncement] = useState(''), [pledge, setPledge] = useState('');
  // Kept for a retry of the same action, so it can never happen twice.
  const [key, setKey] = useState('');

  const load = async () => {
    const r = await call(store.deps.fetch, { method: 'GET', path: '/api/admin/overview' });
    if (r.kind === 'ok') setData(r.data as AdminOverview);
    else if (r.kind === 'refused' && r.code === 'unauthenticated') void store.refresh();
    else setNote({ tone: 'bad', text: 'تعذّر تحميل اللوحة.' });
  };
  useEffect(() => { if (s.online) void load(); }, [s.online]);

  const ask = (p: Pending) => { setReason(''); setKey(crypto.randomUUID()); setPending(p); };
  const send = async () => {
    if (!pending) return;
    setBusy(true);
    const r = await call(store.deps.fetch, {
      method: 'POST', path: pending.path, body: { ...pending.body, reason: reason.trim() },
      headers: { 'X-CSRF-Token': me.csrf, 'Idempotency-Key': key },
    });
    setBusy(false);
    if (r.kind === 'ok') {
      setPending(null);
      setNote({ tone: 'ok', text: pending.done });
      setEmail(''); setAnnouncement(''); setPledge('');
      await load();
    } else if (r.kind === 'refused') {
      setPending(null);
      setNote({ tone: 'bad', text: r.code === 'conflict' ? 'لم يُنفّذ: الحالة تغيّرت أو الأمر منفّذ من قبل.' : message(r.code) });
      await load();
    } else setNote({ tone: 'bad', text: 'لم يصل رد الخادم. اضغط «تأكيد» مرة أخرى، ولن يتكرر التنفيذ.' });
  };
  const onUser = (u: AdminUser, action: 'suspend' | 'reopen') => ask({
    title: `${action === 'suspend' ? 'توقيف' : 'فتح'} حساب ${u.name || u.email}؟`, path: '/api/admin/user', body: { userId: u.id, action },
    done: action === 'suspend' ? 'أُوقف الحساب.' : 'فُتح الحساب، وله فرصتان حتى نهاية الشهر الهجري.',
  });
  const off = !store.canWrite;

  if (!data) return <><Title>لوحة الأدمن</Title>{note ? <Note tone={note.tone}><p>{note.text}</p><Button onClick={() => void load()}>إعادة المحاولة</Button></Note> : <p role="status">جارٍ التحميل…</p>}</>;
  const waiting = data.users.filter((u) => u.state === 'awaiting_approval').length;
  return (
    <>
      <Title sub={`${num(data.users.length)} حساب${waiting ? `، ${num(waiting)} ينتظر موافقتك` : ''}`}>لوحة الأدمن</Title>
      <div role="status">{note && !pending && <Note tone={note.tone}><p>{note.text}</p></Note>}</div>
      <Button disabled={!s.online} onClick={() => void load()}>تحديث</Button>
      <ul class="days">
        {data.users.map((u) => (
          <li key={u.id} class="card">
            <h2>{u.name || u.email}{u.isAdmin && ' (أنت)'}</h2>
            <p class="hint"><bdi dir="ltr">{u.email}</bdi></p>
            <p><strong>{STATE[u.state]}</strong>{u.suspendedSince && ` منذ ${dayName(u.suspendedSince)}`}</p>
            {u.lastDay && u.lastVerdict && <p>{dayName(u.lastDay)} <Verdict verdict={u.lastVerdict} /></p>}
            <p class="hint">المحفوظ {num(Math.floor(u.memorizedPages))} صفحة، الفرص الباقية {num(u.chancesLeft)}، آخر نشاط {u.lastActivity ? dateTime(u.lastActivity) : 'لا يوجد'}.</p>
            {u.misses.length > 0 && (
              <ul class="plain">
                {u.misses.map((d) => (
                  <li key={d} class="row between"><span>تفريط {dayName(d)}</span>
                    <Button disabled={off} onClick={() => ask({ title: `إلغاء تفريط ${dayName(d)}؟`, path: '/api/admin/cancel', body: { userId: u.id, day: d }, done: 'أُلغي التفريط، وبقي أصله في السجل.' })}>إلغاء بعذر</Button></li>
                ))}
              </ul>
            )}
            <Field label="النوع">{(p) => (
              <select {...p} value={u.role} disabled={off} onChange={(e) => {
                const role = e.currentTarget.value as Role;
                e.currentTarget.value = u.role;
                ask({ title: `جعل ${u.name || u.email} «${ROLE[role]}»؟`, path: '/api/admin/role', body: { userId: u.id, role }, done: 'تغيّر النوع.' });
              }}>
                {(Object.keys(ROLE) as Role[]).filter((r) => r !== 'supervisor' || u.role === 'supervisor').map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
              </select>)}
            </Field>
            {u.role !== 'supervisor' && <>
              {u.supervisors.length > 0 && <ul class="plain">{u.supervisors.map((l) => (
                <li key={l.id} class="row between"><span>يتابعه {l.name || 'بلا اسم'} <span class="hint">{l.by === 'admin' ? 'بقرارك' : l.status === 'pending' ? 'دعوة لم تُقبل' : 'بدعوة منه'}</span></span>
                  <Button disabled={off} onClick={() => ask({ title: `فك متابعة ${l.name || 'المتابع'} لـ ${u.name || u.email}؟`, path: '/api/admin/supervise', body: { studentId: u.id, supervisorId: l.id, action: 'unlink' }, done: 'انتهت المتابعة.' })}>فك</Button></li>
              ))}</ul>}
              <Field label="ربط متابع">{(p) => (
                <select {...p} value="" disabled={off} onChange={(e) => {
                  const sup = data.users.find((x) => x.id === e.currentTarget.value);
                  e.currentTarget.value = '';
                  if (sup) ask({ title: `ربط ${sup.name || sup.email} متابعًا لـ ${u.name || u.email}؟`, path: '/api/admin/supervise', body: { studentId: u.id, supervisorId: sup.id, action: 'link' }, done: 'رُبط المتابع.' });
                }}>
                  <option value="">اختر متابعًا</option>
                  {data.users.filter((x) => x.role !== 'student' && x.id !== u.id && !u.supervisors.some((l) => l.id === x.id && l.status === 'active'))
                    .map((x) => <option key={x.id} value={x.id}>{x.name || x.email}</option>)}
                </select>)}
              </Field>
            </>}
            <div class="row">
              {(u.state === 'suspended' || u.state === 'awaiting_approval') && <Button kind="main" disabled={off} onClick={() => onUser(u, 'reopen')}>{u.state === 'awaiting_approval' ? 'موافقة وفتح' : 'فتح دون تعهد'}</Button>}
              {u.state === 'active' && <Button kind="danger" disabled={off} onClick={() => onUser(u, 'suspend')}>توقيف</Button>}
            </div>
          </li>
        ))}
      </ul>
      <section class="card">
        <h2>الدعوات</h2>
        <Field label="بريد Google">{(p) => <input {...p} type="email" dir="ltr" autocomplete="off" value={email} onInput={(e) => setEmail(e.currentTarget.value)} />}</Field>
        <Button disabled={off || !email.includes('@')} onClick={() => ask({ title: `دعوة ${email.trim()}؟`, path: '/api/admin/invite', body: { email: email.trim(), action: 'add' }, done: 'أُضيفت الدعوة.' })}>إضافة دعوة</Button>
        <ul class="plain">
          {data.invites.map((i) => (
            <li key={i.email} class="row between"><span><bdi dir="ltr">{i.email}</bdi> <span class="hint">{i.revoked ? 'ملغاة' : i.used ? 'مستعملة' : 'لم تُستعمل'}</span></span>
              <Button disabled={off} onClick={() => ask({ title: `${i.revoked ? 'إعادة' : 'إلغاء'} دعوة ${i.email}؟`, path: '/api/admin/invite', body: { email: i.email, action: i.revoked ? 'restore' : 'revoke' }, done: i.revoked ? 'أُعيدت الدعوة.' : 'أُلغيت الدعوة وجلساتها.' })}>{i.revoked ? 'إعادة' : 'إلغاء'}</Button></li>
          ))}
        </ul>
      </section>
      <section class="card">
        <h2>إعلان للجميع</h2>
        {data.announcement && <p>الحالي: {data.announcement}</p>}
        <Field label="نص الإعلان">{(p) => <textarea {...p} rows={3} maxLength={1000} value={announcement} onInput={(e) => setAnnouncement(e.currentTarget.value)} />}</Field>
        <div class="row">
          <Button disabled={off || !announcement.trim()} onClick={() => ask({ title: 'نشر الإعلان؟', path: '/api/admin/publish', body: { kind: 'announcement', value: announcement.trim() }, done: 'نُشر الإعلان.' })}>نشر</Button>
          {data.announcement && <Button disabled={off} onClick={() => ask({ title: 'إنهاء الإعلان الحالي؟', path: '/api/admin/publish', body: { kind: 'announcement', value: null }, done: 'انتهى الإعلان.' })}>إنهاء الحالي</Button>}
        </div>
      </section>
      <section class="card">
        <h2>نص التعهد (نسخة {num(data.pledge.version)})</h2>
        <p>{data.pledge.text}</p>
        <Field label="نص جديد">{(p) => <textarea {...p} rows={3} maxLength={1000} value={pledge} onInput={(e) => setPledge(e.currentTarget.value)} />}</Field>
        <Button disabled={off || !pledge.trim()} onClick={() => ask({ title: 'اعتماد نص التعهد الجديد؟', path: '/api/admin/publish', body: { kind: 'pledge', value: pledge.trim() }, done: 'اعتُمد النص الجديد.' })}>اعتماد</Button>
      </section>
      <section class="card">
        <h2>بداية الشهر الهجري</h2>
        <p class="hint">يوم التصحيح على تقويم أم القرى، ويؤثر في عدّ التفريطات للجميع.</p>
        <Field label="التصحيح">{(p) => (
          <select {...p} value={String(data.hijriShift)} disabled={off} onChange={(e) => {
            const value = Number(e.currentTarget.value);
            e.currentTarget.value = String(data.hijriShift);
            ask({ title: 'تغيير تصحيح الشهر الهجري؟', path: '/api/admin/publish', body: { kind: 'hijri', value }, done: 'حُفظ التصحيح.' });
          }}>
            <option value="-1">تأخير يوم</option><option value="0">بلا تصحيح</option><option value="1">تقديم يوم</option>
          </select>)}
        </Field>
      </section>
      <details class="card">
        <summary>سجل الأوامر ({num(data.actions.length)})</summary>
        <ul class="plain">{data.actions.map((a, i) => <li key={i}>{dateTime(a.at)}: {ACTION[a.action] ?? a.action}{a.target && <> <bdi dir="ltr">{a.target}</bdi></>}. {a.reason}</li>)}</ul>
      </details>
      {pending && (
        <Dialog title={pending.title} onClose={() => { if (!busy) setPending(null); }}>
          {note?.tone === 'bad' && <Note tone="bad"><p>{note.text}</p></Note>}
          <Field label="السبب (يُحفظ في سجل الأوامر)">{(p) => <input {...p} type="text" maxLength={300} value={reason} onInput={(e) => { setReason(e.currentTarget.value); setKey(crypto.randomUUID()); }} />}</Field>
          <div class="row">
            <Button kind="main" busy={busy} disabled={off || !reason.trim()} onClick={() => void send()}>تأكيد</Button>
            <Button disabled={busy} onClick={() => setPending(null)}>رجوع</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
