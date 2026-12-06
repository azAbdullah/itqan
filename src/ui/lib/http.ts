import type { ErrorCode } from '../../shared/api';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** 'unclear' means the server may or may not have acted. */
export type Reply =
  | { kind: 'ok'; data: unknown }
  | { kind: 'refused'; code: ErrorCode }
  | { kind: 'unclear' };

const MESSAGES: Record<ErrorCode, string> = {
  unauthenticated: 'انتهت جلستك. سجّل الدخول من جديد.',
  not_invited: 'هذا الحساب غير مدعو إلى البرنامج.',
  forbidden: 'رفض الخادم هذا الطلب. إن تكرر ذلك فأعد تحميل الصفحة.',
  bad_request: 'بيانات الطلب غير صحيحة.',
  suspended: 'حسابك موقوف، فلا يُسجّل شيء الآن.',
  closed: 'أُغلق هذا اليوم ولا يقبل تسجيلًا جديدًا.',
  focus_locked: 'أكمل ما بدأته أولًا: لا تتغير السورة بعد بدء حفظها، ولا تُترك صفحة ناقصة.',
  excuse_not_allowed: 'العذر غير متاح الآن: سُجّل الحفظ أو سُجّل العذر من قبل.',
  not_complete: 'لم يكتمل المطلوب بعد، فلم يُسجّل الإتمام.',
  conflict: 'تغيّرت البيانات على الخادم. راجع الحالة المعروضة ثم أعد المحاولة.',
  rate_limited: 'طلبات كثيرة في وقت قصير. انتظر قليلًا ثم أعد المحاولة.',
  name_limit: 'غيّرت اسمك مرتين خلال 30 يومًا. تقدر تغيّره بعد مرور 30 يومًا على أقدم تغيير منهما.',
  amount_limit: 'غيّرت المقدار خمس مرات اليوم. تقدر تغيّره من جديد في يوم البرنامج التالي.',
  too_large: 'حجم البيانات أكبر من المسموح.',
  server: 'خطأ في الخادم. لم يُؤكَّد أي تسجيل.',
  not_found: 'لا يوجد متابع بهذا البريد، أو لم تعد المتابعة قائمة.',
  has_wird: 'لهذا الحساب ورد قائم، فاختر له «الاثنين» بدل «متابع فقط».',
  note_limit: 'أرسلت عشر ملاحظات اليوم. تقدر ترسل غيرها غدًا.',
};
export const message = (code: ErrorCode): string => MESSAGES[code];

export interface Call { method: string; path: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number }

export async function call(fetcher: Fetch, c: Call): Promise<Reply> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), c.timeoutMs ?? 15_000);
  try {
    const res = await fetcher(c.path, {
      method: c.method, credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal: abort.signal,
      headers: { Accept: 'application/json', ...(c.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...c.headers },
      ...(c.body === undefined ? {} : { body: JSON.stringify(c.body) }),
    });
    if (res.status === 204) return { kind: 'ok', data: null };
    if (res.ok) {
      // A network sign-in page answers 200 with HTML; that is not our server.
      if (!res.headers.get('content-type')?.includes('json')) return { kind: 'unclear' };
      return { kind: 'ok', data: await res.json() };
    }
    if (res.status === 401) return { kind: 'refused', code: 'unauthenticated' };
    if (res.status >= 400 && res.status < 500) {
      const body = await res.json().catch(() => null) as { error?: unknown } | null;
      const code = body?.error;
      if (typeof code === 'string' && Object.hasOwn(MESSAGES, code)) return { kind: 'refused', code: code as ErrorCode };
    }
    return { kind: 'unclear' };
  } catch {
    return { kind: 'unclear' };
  } finally {
    clearTimeout(timer);
  }
}
