import { useEffect, useState } from 'preact/hooks';
import type { Me, Supervision } from '../../shared/api';
import type { AppStore as Store } from '../store';
import { call, message } from './http';

/** GET /api/supervision, read when a screen opens and again after each change. */
export function useSupervision(store: Store): { data: Supervision | null; failed: boolean; reload: () => Promise<void> } {
  const [data, setData] = useState<Supervision | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = async () => {
    const r = await call(store.deps.fetch, { method: 'GET', path: '/api/supervision' });
    if (r.kind === 'ok') { setData(r.data as Supervision); setFailed(false); } else setFailed(true);
  };
  useEffect(() => { void reload(); }, [store]);
  return { data, failed, reload };
}

/** One write of supervision, with the session's CSRF token and a fresh idempotency key. Null when it worked. */
export async function sendSupervision(store: Store, me: Me, path: string, body: Record<string, unknown>): Promise<string | null> {
  const r = await call(store.deps.fetch, {
    method: 'POST', path, body, headers: { 'X-CSRF-Token': me.csrf, 'Idempotency-Key': crypto.randomUUID() },
  });
  if (r.kind === 'ok') return null;
  if (r.kind === 'refused') return message(r.code);
  return 'لم يصل رد الخادم. أعد المحاولة.';
}
