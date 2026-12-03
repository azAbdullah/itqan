import { required, type WirdKind } from '../../domain/verdict';
import type { LogVerdict, Me, Today } from '../../shared/api';

export const WIRD_NAME: Record<WirdKind, string> = {
  repeat: 'تكرار الأمس', rabt: 'الربط', review: 'المراجعة', hifz: 'الحفظ',
};
export const WIRD_ORDER: WirdKind[] = ['repeat', 'rabt', 'review', 'hifz'];

export const VERDICT_NAME: Record<LogVerdict, string> = {
  done: 'إتمام', caught_up: 'استدراك', excused: 'إتمام بعذر', missed: 'تفريط', suspended: 'موقوف',
};

export type Tab = 'today' | 'log' | 'settings' | 'admin';
export type Phase = 'loading' | 'signin' | 'error' | 'ready';
export type Screen =
  | { name: 'loading' | 'signin' | 'error' | 'setup' | 'today' | 'suspended' | 'awaiting' | 'revoked' | 'log' | 'settings' | 'admin' }
  | { name: 'day'; day: string };

export const tabOf = (s: Screen): Tab | null =>
  s.name === 'log' || s.name === 'day' ? 'log' : s.name === 'settings' ? 'settings' : s.name === 'admin' ? 'admin'
    : s.name === 'today' || s.name === 'suspended' || s.name === 'awaiting' ? 'today' : null;

export function screenFor(phase: Phase, me: Me | null, hash: string): Screen {
  if (phase !== 'ready') return { name: phase };
  if (!me) return { name: 'loading' };
  // Hiding it is not protection: the server refuses everyone else.
  if (hash === '#/admin' && me.isAdmin) return { name: 'admin' };
  // Setup and revoked accounts have nothing else to open.
  if (me.state === 'setup' || me.state === 'revoked') return { name: me.state };
  const day = /^#\/log\/(\d{4}-\d{2}-\d{2})$/.exec(hash)?.[1];
  if (day) return { name: 'day', day };
  if (hash === '#/log') return { name: 'log' };
  if (hash === '#/settings') return { name: 'settings' };
  if (me.state === 'suspended') return { name: 'suspended' };
  if (me.state === 'awaiting_approval') return { name: 'awaiting' };
  return me.today ? { name: 'today' } : { name: 'error' };
}

export type TodayView =
  | { kind: 'closed'; verdict: 'done' | 'caught_up' | 'excused' }
  | { kind: 'missed' }
  | { kind: 'working'; grace: boolean; remaining: WirdKind[]; waitingForComplete: boolean };

export function todayView(t: Today): TodayView {
  if (t.verdict === 'done' || t.verdict === 'caught_up' || t.verdict === 'excused') return { kind: 'closed', verdict: t.verdict };
  if (t.verdict === 'missed') return { kind: 'missed' };
  const remaining = required(t).filter((k) => t.doneAt[k] === undefined && !(k === 'hifz' && t.excuseAt !== null));
  return { kind: 'working', grace: t.isGrace, remaining, waitingForComplete: t.canComplete };
}
