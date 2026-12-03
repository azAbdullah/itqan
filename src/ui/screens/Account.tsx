import type { Me } from '../../shared/api';
import { Button, Icon, Note, Title, useApp } from '../components';
import { dayName } from '../lib/format';
import { AccountTools } from './Settings';

const LOGIN_ERRORS: Record<string, string> = {
  not_invited: 'هذا الحساب غير مدعو إلى البرنامج. اطلب دعوة من المشرف.',
  rate_limited: 'محاولات كثيرة في وقت قصير. انتظر قليلًا ثم أعد المحاولة.',
};

export function SignIn() {
  const { store, s } = useApp();
  const code = new URLSearchParams(location.search).get('error');
  return (
    <>
      <Title sub="متابعة ورد الحفظ والمراجعة.">إتقان</Title>
      {code !== null && <Note tone="bad"><p>{Object.hasOwn(LOGIN_ERRORS, code) ? LOGIN_ERRORS[code] : 'لم يكتمل تسجيل الدخول. أعد المحاولة.'}</p></Note>}
      <div role="status">{s.notice && <Note tone={s.notice.tone}><p>{s.notice.text}</p></Note>}</div>
      <a class="btn b-main" href="/auth/login" onClick={() => store.forgetSaved()}>الدخول بحساب Google</a>
      <p class="center hint"><a href="/privacy">سياسة الخصوصية</a></p>
    </>
  );
}

export function Suspended({ me }: { me: Me }) {
  const { store, s } = useApp();
  const waiting = me.state === 'awaiting_approval';
  return (
    <>
      <Title sub={me.suspendedSince ? `منذ ${dayName(me.suspendedSince)}` : undefined}>الحساب موقوف</Title>
      <p>أيام التوقيف تُكتب «موقوف» ولا تُحسب تفريطًا، ووردك ينتظرك.</p>
      {me.misses.length > 0 && (
        <section class="card"><h2>أيام التفريط</h2><ul>{me.misses.map((d) => <li key={d}>{dayName(d)}</li>)}</ul></section>
      )}
      {waiting ? <Note tone="warn" icon="clock"><strong>تعهدك بانتظار موافقة المشرف.</strong><p>يُفتح حسابك بعد الموافقة.</p></Note>
        : me.pledge ? (
          <section class="card">
            <h2>التعهد</h2>
            <p class="prewrap pledge">{me.pledge.text}</p>
            <Button kind="main" busy={s.busy === 'pledge'} disabled={!store.canWrite} onClick={() => void store.write({ type: 'pledge', version: me.pledge!.version })}>أتعهد</Button>
            <p class="hint">يُسجّل التعهد على الخادم، ثم ينتظر موافقة المشرف.</p>
            <p class="hint">سجلك محفوظ وتكمل من مكانك. إن زاد التوقيف على أسبوع حتى يوم الفتح، يتوقف الحفظ الجديد أسبوعًا، أو أسبوعين إن أردت.</p>
          </section>
        ) : <Note tone="plain"><p>لم يُنشر نص التعهد بعد. راجع المشرف.</p></Note>}
      {waiting && <Button disabled={s.refreshing} onClick={() => void store.refresh()}>تحديث الحالة</Button>}
    </>
  );
}

export const Revoked = ({ me }: { me: Me }) => (
  <>
    <Title sub={<bdi dir="ltr">{me.email}</bdi>}>أُلغيت دعوتك</Title>
    <p>لا يمكن استعمال البرنامج بهذا الحساب. يبقى لك تصدير بياناتك.</p>
    <AccountTools />
  </>
);

export function Loading() {
  return <p class="center" role="status"><Icon name="clock" /> جارٍ الاتصال بالخادم…</p>;
}

export function Failed() {
  const { store, s } = useApp();
  return (
    <>
      <Title>تعذّر الاتصال بالخادم</Title>
      <p>{s.online ? 'لا توجد نسخة صالحة للعرض الآن.' : 'أنت بلا اتصال ولا توجد نسخة محفوظة على هذا الجهاز.'}</p>
      <Button kind="main" disabled={s.refreshing} onClick={() => void store.refresh()}>{s.refreshing ? 'جارٍ الاتصال…' : 'إعادة المحاولة'}</Button>
    </>
  );
}
