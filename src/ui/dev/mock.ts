/**
 * Development only: main.tsx imports this behind import.meta.env.DEV.
 * ?mock=<name> with a name from STATES; add &net=slow, &net=lost (writes land but the reply
 * is lost), &net=down (writes fail) or &net=offline. It does not apply the real rules.
 */
import { addDays } from '../../domain/dates';
import { canComplete, canExcuse, judge, type Progress } from '../../domain/verdict';
import { pageOf, tahzib } from '../../domain/wird';
import type { LogDay, LogVerdict, Me, Today } from '../../shared/api';
import type { Fetch } from '../lib/http';
import { ME_KEY } from '../lib/storage';

export const STATES = ['signin', 'setup', 'open', 'partial', 'excuse', 'excused', 'ready', 'done', 'grace', 'grace_ready', 'repeat', 'empty',
  'tahzib', 'suspended', 'nopledge', 'awaiting', 'revoked', 'boundary', 'announcement'] as const;

const HOUR = 3_600_000;
const span = (from: number, to: number) => Array.from({ length: (to - from + 1) * 2 }, (_, i) => from * 2 - 1 + i);

export function mockFromUrl(search: string): { fetch: Fetch; isOnline: () => boolean } | null {
  const q = new URLSearchParams(search);
  const state = q.get('mock');
  if (!state) return null;
  const net = q.get('net');
  const isDay = !['signin', 'setup', 'suspended', 'nopledge', 'awaiting', 'revoked'].includes(state);
  const day0 = new Date().toISOString().slice(0, 10);
  const grace = state.startsWith('grace');
  const base = Date.now();
  const bounds = (first: boolean) => {
    const inGrace = grace && first;
    const fajr = state === 'boundary' && first ? base + 8_000 : inGrace ? base - HOUR : base + 7 * HOUR;
    return { start: fajr - 24 * HOUR, fajr, dhuhr: fajr + 7 * HOUR };
  };
  let day = grace ? addDays(day0, -1) : day0;
  let b = bounds(true);
  let lists = { repeat: span(49, 50), rabt: span(20, 48), review: span(1, 3).map((unit) => ({ unit })), hifz: [101, 102] } as Pick<Today, 'repeat' | 'rabt' | 'review' | 'hifz'>;
  if (state === 'empty') lists = { repeat: [], rabt: [], review: [], hifz: [1] };
  if (state === 'tahzib') lists = { repeat: [], rabt: [], review: tahzib(0), hifz: [] };
  if (state === 'repeat') lists = { ...lists, hifz: [] };
  const p: Progress = { doneAt: {} };
  const mark = (...k: (keyof typeof lists)[]) => { for (const w of k) p.doneAt[w] = base - HOUR / 2; };
  if (state === 'partial' || state === 'grace') mark('repeat', 'rabt');
  if (state === 'excuse' || state === 'excused') mark('repeat', 'rabt', 'review');
  if (state === 'excused') p.excuseAt = base - HOUR / 4;
  if (['ready', 'done', 'grace_ready'].includes(state)) mark('repeat', 'rabt', 'review', 'hifz');
  if (state === 'done') p.completedAt = base - HOUR / 4;

  let account: Me['state'] = state === 'setup' ? 'setup' : state === 'revoked' ? 'revoked' : state === 'awaiting' ? 'awaiting_approval'
    : isDay ? 'active' : 'suspended';
  let signedIn = state !== 'signin';
  let config: Me['config'] = state === 'setup' ? null
    : { cityId: 'makkah', method: 'UmmAlQura', fajrAdjust: 0, dhuhrAdjust: 0, dailyUnits: 2 };
  let focus: Me['focus'] = { current: null, leftPages: 0, next: null, halfPage: null, canChange: true };
  const excuses: Me['excuses'] = [];
  const log: LogDay[] = Array.from({ length: 45 }, (_, i) => {
    const verdict = (['done', 'caught_up', 'excused', 'missed', 'suspended'] as LogVerdict[])[i % 5]!;
    const at = base - (i + 1) * 24 * HOUR;
    return {
      day: addDays(day, -1 - i), verdict, cancelledMiss: i === 3, isRepeat: i % 5 === 4,
      repeat: [100 - i, 101 - i], rabt: span(20, 40), review: i === 5 ? tahzib(1) : span(1, 4).map((unit) => ({ unit })), hifz: [102 - i, 103 - i],
      doneAt: verdict === 'missed' ? { repeat: at } : { repeat: at, rabt: at, review: at, ...(verdict === 'excused' ? {} : { hifz: at }) },
      excuseAt: verdict === 'excused' ? at : null, excuseReason: verdict === 'excused' ? 'سبب تجريبي' : null, completedAt: ['done', 'caught_up', 'excused'].includes(verdict) ? at : null, hifzTarget: verdict === 'done' ? 40 : null, lateExcuse: verdict === 'excused' && i % 2 === 0, hifzKinds: verdict === 'done' && i === 0 ? ['new', 'strong'] : null,
    };
  });

  const me = (): Me => {
    const now = Date.now();
    if (state === 'boundary' && now >= b.fajr && day === day0) { day = addDays(day0, -1); b = { ...b, dhuhr: now + HOUR }; }
    return {
      serverNow: now, csrf: 'mock', rabtDays: 30, strongRabt: 30, splitRabt: false, reviewDays: 6, exportDue: true, name: 'مستخدم تجريبي', email: 'mock@example.test', isAdmin: false, role: 'student', state: account, config,
      today: account !== 'active' ? null : {
        day, verdict: judge(lists, p, b, now), isGrace: now >= b.fajr, isRepeat: state === 'repeat', fajr: b.fajr, dhuhr: b.dhuhr, ...lists,
        doneAt: { ...p.doneAt }, excuseAt: p.excuseAt ?? null, excuseReason: p.excuseAt === undefined ? null : 'سفر: تجربة', canExcuse: canExcuse(lists, p, b, now),
        canComplete: p.completedAt === undefined && canComplete(lists, p, b, now), canUndo: p.completedAt !== undefined && now < b.fajr,
      },
      misses: account === 'active' && q.get('misses') ? Array.from({ length: Number(q.get('misses')) }, (_, i) => addDays(day0, -i - 2)) : account === 'active' || account === 'setup' ? [] : [1, 3, 5, 8, 9].map((n) => addDays(day0, -n)),
      chancesLeft: account === 'active' ? 4 - Number(q.get('misses') ?? 0) : 0, suspendedSince: account === 'suspended' || account === 'awaiting_approval' ? addDays(day0, -1) : null,
      pledge: account === 'suspended' && state !== 'nopledge' ? { version: 1, text: 'نص تعهد تجريبي.\nسطر ثانٍ من النص.' } : null,
      announcement: state === 'announcement' ? 'إعلان تجريبي <b>نص فقط</b>' : null, memorizedUnits: 100,
      focus, rest: null, excuses: excuses.filter((e) => e.endedAt === null), timeZone: 'Africa/Cairo', hijriShift: 0,
    };
  };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const refuse = (error: string, status: number) => json({ error }, status);

  const write = (path: string, body: Record<string, unknown>): Response => {
    const now = Date.now();
    switch (path) {
      case '/api/setup': config = body.config as Me['config']; account = 'active'; break;
      case '/api/config': config = body as unknown as Me['config']; break;
      case '/api/done': if (body.day !== day) return refuse('closed', 409); p.doneAt[body.wird as keyof typeof lists] = now; break;
      case '/api/excuse': if (!canExcuse(lists, p, b, now)) return refuse('excuse_not_allowed', 409); p.excuseAt = now; break;
      case '/api/excuses': {
        excuses.push({ id: String(excuses.length), from: body.from as string, to: body.to as string, last: body.to as string, kind: body.kind as 'travel', details: String(body.details), endedAt: null });
        if (body.from === day) p.excuseAt = now;
        break;
      }
      case '/api/excuses/end': { const e = excuses.find((x) => x.id === body.id); if (e) { e.endedAt = now; e.last = addDays(day, -1); } delete p.excuseAt; break; }
      case '/api/finish':
        for (const k of Object.keys(lists) as (keyof typeof lists)[]) if (lists[k].length && (k !== 'hifz' || body.hifz)) p.doneAt[k] ??= now;
      // falls through
      case '/api/complete': {
        if (!canComplete(lists, p, b, now)) return refuse('not_complete', 409);
        p.completedAt = now;
        const verdict = judge(lists, p, b, now);
        if (now >= b.fajr) {
          log.unshift({ day, verdict: verdict as LogVerdict, cancelledMiss: false, isRepeat: false, ...lists, doneAt: { ...p.doneAt }, excuseAt: p.excuseAt ?? null, excuseReason: null, completedAt: now, hifzTarget: 40, hifzKinds: null, lateExcuse: false });
          day = addDays(day, 1);
          b = bounds(false);
          p.doneAt = {}; delete p.completedAt; delete p.excuseAt;
          lists = { ...lists, hifz: [103, 104] };
        }
        break;
      }
      case '/api/undo': delete p.completedAt; p.doneAt = {}; break;
      case '/api/focus': focus = { ...focus, next: { focus: body.focus as NonNullable<Me['focus']['next']>['focus'] } }; break;
      case '/api/pledge': account = 'awaiting_approval'; break;
      case '/auth/logout': signedIn = false; return new Response(null, { status: 204 });
      default: return refuse('bad_request', 400);
    }
    return json(me());
  };

  const fetch: Fetch = async (url, init) => {
    await new Promise((r) => setTimeout(r, net === 'slow' ? 3000 : 250));
    const u = new URL(url, location.origin);
    if (!signedIn) return refuse('unauthenticated', 401);
    if (init.method !== 'GET') {
      if (net === 'down') throw new TypeError('mock network failure');
      const reply = write(u.pathname, JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
      if (net === 'lost') throw new TypeError('mock lost reply');
      return reply;
    }
    if (u.pathname === '/api/me') return json(me());
    if (u.pathname === '/api/cities') return json([{ id: 'makkah', name: 'مكة المكرمة', method: 'UmmAlQura' }, { id: 'cairo', name: 'القاهرة', method: 'Egyptian' }]);
    if (u.pathname === '/api/excuses') return json({ excuses: [...excuses].reverse() });
    if (u.pathname === '/api/export') return json({ mock: true });
    if (u.pathname === '/api/log') {
      const before = u.searchParams.get('before');
      const days = log.filter((d) => !before || d.day < before).slice(0, 30);
      const last = days.at(-1)?.day ?? null;
      return json({ days, next: last && log.some((d) => d.day < last) ? last : null });
    }
    return refuse('bad_request', 404);
  };
  if (net === 'offline') {
    try { localStorage.setItem(ME_KEY, JSON.stringify({ me: { ...me(), csrf: '' }, savedAt: base - 2 * HOUR, offset: 0 })); } catch { /* shown as error */ }
  }
  console.info('mock', state, net ?? '', 'states:', STATES.join(' '), 'first review page', pageOf(lists.review[0]?.unit ?? 1));
  return { fetch, isOnline: () => net !== 'offline' };
}
