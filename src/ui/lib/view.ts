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

/** Grows with every miss: 0 is calm, 4 (no chance left) is red. */
export const missLevel = (chancesLeft: number): 0 | 1 | 2 | 3 | 4 =>
  (4 - Math.min(4, Math.max(0, chancesLeft))) as 0 | 1 | 2 | 3 | 4;

export type Tab = 'today' | 'log' | 'amount' | 'more';
export type Phase = 'loading' | 'signin' | 'error' | 'ready';
export type Screen =
  | { name: 'loading' | 'signin' | 'error' | 'setup' | 'today' | 'suspended' | 'awaiting' | 'revoked' | 'log' | 'settings' | 'admin' | 'amount' | 'excuses' | 'name' }
  | { name: 'day'; day: string };

export const tabOf = (s: Screen): Tab | null =>
  s.name === 'log' || s.name === 'day' ? 'log' : s.name === 'settings' || s.name === 'admin' ? 'more' : s.name === 'amount' ? 'amount'
    : s.name === 'today' || s.name === 'excuses' || s.name === 'suspended' || s.name === 'awaiting' ? 'today' : null;

export function screenFor(phase: Phase, me: Me | null, hash: string): Screen {
  if (phase !== 'ready') return { name: phase };
  if (!me) return { name: 'loading' };
  // Nothing opens before the user writes a name; Google's is never taken.
  if (me.name === '' && me.state !== 'revoked') return { name: 'name' };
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
