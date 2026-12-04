import { required, type WirdKind } from '../../domain/verdict';
import type { HifzKind, LogVerdict, Me, Today } from '../../shared/api';

export const WIRD_NAME: Record<WirdKind, string> = {
  repeat: 'تكرار الأمس', rabt: 'الربط', review: 'المراجعة', hifz: 'الحفظ',
};
export const WIRD_ORDER: WirdKind[] = ['repeat', 'rabt', 'review', 'hifz'];

export const VERDICT_NAME: Record<LogVerdict, string> = {
  done: 'إتمام', caught_up: 'استدراك', excused: 'إتمام بعذر', missed: 'تفريط', suspended: 'موقوف',
};
export const LATE_EXCUSE_NAME = 'بعذر + استدراك';
export const KIND_NAME: Record<HifzKind, string> = { new: 'حفظ جديد', weak: 'حفظ قديم ضعيف', strong: 'حفظ قديم قوي' };
/** «حفظ جديد» for one kind, or each page's kind in order when they differ. */
export const kindsText = (kinds: readonly HifzKind[]): string =>
  new Set(kinds).size <= 1 ? KIND_NAME[kinds[0] ?? 'new'] : kinds.map((k, i) => `${i + 1}: ${KIND_NAME[k]}`).join('، ');

/** A page on the mushaf map: today's wird first, then what is memorized. */
export type MapState = 'none' | 'hifz' | 'repeat' | 'rabt' | 'review' | 'memorized' | 'strong';
export const MAP_NAME: Record<MapState, string> = {
  hifz: 'حفظ اليوم', repeat: 'تكرار الأمس', rabt: 'ربط', review: 'مراجعة اليوم', memorized: 'محفوظ', strong: 'قديم قوي', none: 'غير محفوظ',
};
/** One state per page, from the server's half pages (0, 1, 2) and today's lists. */
export function mapStates(units: string, today: Pick<Today, 'hifz' | 'repeat' | 'rabt' | 'review'> | null): MapState[] {
  const pageOf = (u: number) => Math.ceil(u / 2);
  const mark = new Map<number, MapState>();
  if (today) {
    for (const i of today.review) if (!mark.has(pageOf(i.unit))) mark.set(pageOf(i.unit), 'review');
    for (const u of today.rabt) mark.set(pageOf(u), 'rabt');
    for (const u of today.repeat) mark.set(pageOf(u), 'repeat');
    for (const u of today.hifz) mark.set(pageOf(u), 'hifz');
  }
  return Array.from({ length: units.length / 2 }, (_, i) => {
    const a = units[i * 2], b = units[i * 2 + 1];
    return mark.get(i + 1) ?? (a === '2' || b === '2' ? 'strong' : a !== '0' || b !== '0' ? 'memorized' : 'none');
  });
}
/**
 * Days to the end at today's amount, slowed by the share of the last 30 closed days that recorded
 * new pages (excused and missed days add none). Null when nothing was memorized lately.
 */
export function forecastDays(leftUnits: number, dailyUnits: number, hifzDays30: number, days30: number): number | null {
  if (leftUnits <= 0) return 0;
  const pace = days30 > 0 ? hifzDays30 / days30 : 1;
  return pace > 0 ? Math.ceil(leftUnits / dailyUnits / pace) : null;
}

/** Grows with every miss: 0 is calm, 4 (no chance left) is red. */
export const missLevel = (chancesLeft: number): 0 | 1 | 2 | 3 | 4 =>
  (4 - Math.min(4, Math.max(0, chancesLeft))) as 0 | 1 | 2 | 3 | 4;

export type Tab = 'today' | 'log' | 'amount' | 'more';
export type Phase = 'loading' | 'signin' | 'error' | 'ready';
export type Screen =
  | { name: 'loading' | 'signin' | 'error' | 'setup' | 'today' | 'suspended' | 'awaiting' | 'revoked' | 'log' | 'settings' | 'admin' | 'amount' | 'excuses' | 'name' | 'stats' | 'guide' }
  | { name: 'day'; day: string };

export const tabOf = (s: Screen): Tab | null =>
  s.name === 'log' || s.name === 'day' ? 'log' : s.name === 'settings' || s.name === 'admin' ? 'more' : s.name === 'amount' ? 'amount'
    : s.name === 'today' || s.name === 'excuses' || s.name === 'stats' || s.name === 'suspended' || s.name === 'awaiting' ? 'today' : null;

export function screenFor(phase: Phase, me: Me | null, hash: string, guideSeen = true): Screen {
  if (phase !== 'ready') return { name: phase };
  if (!me) return { name: 'loading' };
  // Nothing opens before the user writes a name; Google's is never taken.
  if (me.name === '' && me.state !== 'revoked') return { name: 'name' };
  // A new account reads how it works once, after its name and before the setup.
  if ((me.state === 'setup' && !guideSeen) || hash === '#/guide') return { name: 'guide' };
  // Hiding it is not protection: the server refuses everyone else.
  if (hash === '#/admin' && me.isAdmin) return { name: 'admin' };
  // Setup and revoked accounts have nothing else to open.
  if (me.state === 'setup' || me.state === 'revoked') return { name: me.state };
  const day = /^#\/log\/(\d{4}-\d{2}-\d{2})$/.exec(hash)?.[1];
  if (day) return { name: 'day', day };
  if (hash === '#/log') return { name: 'log' };
  if (hash === '#/settings') return { name: 'settings' };
  if (me.state === 'active' && hash === '#/amount') return { name: 'amount' };
  if (me.state === 'active' && hash === '#/excuses') return { name: 'excuses' };
  if (hash === '#/stats') return { name: 'stats' };
  if (me.state === 'suspended') return { name: 'suspended' };
  if (me.state === 'awaiting_approval') return { name: 'awaiting' };
  return me.today ? { name: 'today' } : { name: 'error' };
}

export type TodayView =
  | { kind: 'closed'; verdict: 'done' | 'caught_up' | 'excused' }
  | { kind: 'missed' }
  | { kind: 'working'; grace: boolean; remaining: WirdKind[]; waitingForComplete: boolean };

/** `checked` is what is marked on this device and not sent yet. */
export function todayView(t: Today, checked: (k: WirdKind) => boolean = () => false): TodayView {
  if (t.verdict === 'done' || t.verdict === 'caught_up' || t.verdict === 'excused') return { kind: 'closed', verdict: t.verdict };
  if (t.verdict === 'missed') return { kind: 'missed' };
  const open = required(t).filter((k) => t.doneAt[k] === undefined);
  const remaining = open.filter((k) => !checked(k) && !(k === 'hifz' && t.excuseAt !== null));
  return { kind: 'working', grace: t.isGrace, remaining, waitingForComplete: t.canComplete || (remaining.length === 0 && open.some(checked)) };
}
