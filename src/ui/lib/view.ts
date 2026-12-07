import { required, type WirdKind } from '../../domain/verdict';
import { addDays } from '../../domain/dates';
import type { HifzKind, LogVerdict, Me, Stats, Today } from '../../shared/api';

export const WIRD_NAME: Record<WirdKind, string> = {
  repeat: 'تكرار الأمس', rabt: 'الربط', review: 'المراجعة', hifz: 'الحفظ', reading: 'القراءة',
};
/** The wirds given in half pages; the reading, in whole pages, is shown apart. */
export const WIRD_ORDER: Exclude<WirdKind, 'reading'>[] = ['repeat', 'rabt', 'review', 'hifz'];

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

/** One row of the weekly or monthly table. */
export interface Period { label: string; done: number; caught_up: number; excused: number; missed: number; pages: number }
const tally = (label: string, rows: Stats['history']): Period => {
  const p: Period = { label, done: 0, caught_up: 0, excused: 0, missed: 0, pages: 0 };
  for (const [, v, pages] of rows) {
    if (v === 'done' || v === 'caught_up' || v === 'excused' || v === 'missed') p[v]++;
    p.pages += pages;
  }
  return p;
};
/** Seven-day blocks ending with the last closed day, newest first, like the 7-day comparison. */
export function byWeeks(history: Stats['history'], count: number): Period[] {
  const last = history[history.length - 1]?.[0];
  if (!last) return [];
  const out: Period[] = [];
  for (let i = 0; i < count; i++) {
    const to = addDays(last, -7 * i), from = addDays(to, -6);
    const rows = history.filter(([d]) => d >= from && d <= to);
    if (!rows.length && history[0]![0] > to) break;
    out.push(tally(`${dayLabel(from)} – ${dayLabel(to)}`, rows));
  }
  return out;
}
const dayLabel = (d: string) => new Intl.DateTimeFormat('ar', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(`${d}T12:00:00Z`));
/** The month of a program day; Hijri is Umm al-Qura moved by the admin's shift, like the monthly misses. */
export function monthOf(day: string, kind: 'hijri' | 'gregorian', shift: number): { key: string; label: string } {
  const at = Date.parse(`${day}T12:00:00Z`) + (kind === 'hijri' ? shift * 86_400_000 : 0);
  const cal = kind === 'hijri' ? 'islamic-umalqura' : 'gregory';
  const key = new Intl.DateTimeFormat(`en-u-ca-${cal}-nu-latn`, { year: 'numeric', month: '2-digit', timeZone: 'UTC' }).format(at);
  const label = new Intl.DateTimeFormat(`ar-u-ca-${cal}-nu-arab`, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(at);
  return { key, label };
}
/** Every month of the record, newest first. */
export function byMonths(history: Stats['history'], kind: 'hijri' | 'gregorian', shift: number): Period[] {
  const groups = new Map<string, { label: string; rows: Stats['history'] }>();
  for (const row of history) {
    const m = monthOf(row[0], kind, shift);
    const g = groups.get(m.key) ?? { label: m.label, rows: [] };
    g.rows.push(row);
    groups.set(m.key, g);
  }
  return [...groups.values()].map((g) => tally(g.label, g.rows)).reverse();
}

/** Grows with every miss: 0 is calm, 4 (no chance left) is red. */
export const missLevel = (chancesLeft: number): 0 | 1 | 2 | 3 | 4 =>
  (4 - Math.min(4, Math.max(0, chancesLeft))) as 0 | 1 | 2 | 3 | 4;

export type Tab = 'today' | 'log' | 'amount' | 'students' | 'more';
export type Phase = 'loading' | 'signin' | 'error' | 'ready';
export type Screen =
  | { name: 'loading' | 'signin' | 'error' | 'setup' | 'today' | 'suspended' | 'awaiting' | 'revoked' | 'log' | 'settings' | 'admin' | 'amount' | 'excuses' | 'name' | 'stats' | 'guide' | 'recordings' | 'recitations' }
  | { name: 'day'; day: string }
  | { name: 'news' }
  | { name: 'role' }
  | { name: 'students' }
  | { name: 'student'; id: string };

export const tabOf = (s: Screen): Tab | null =>
  s.name === 'students' || s.name === 'student' ? 'students' : s.name === 'log' || s.name === 'day' ? 'log' : s.name === 'settings' || s.name === 'admin' || s.name === 'recordings' || s.name === 'recitations' ? 'more' : s.name === 'amount' ? 'amount'
    : s.name === 'today' || s.name === 'excuses' || s.name === 'stats' || s.name === 'suspended' || s.name === 'awaiting' ? 'today' : null;

export function screenFor(phase: Phase, me: Me | null, hash: string, guideSeen = true, newsSeen = true): Screen {
  if (phase !== 'ready') return { name: phase };
  if (!me) return { name: 'loading' };
  // Nothing opens before the user writes a name; Google's is never taken.
  if (me.name === '' && me.state !== 'revoked') return { name: 'name' };
  // Then, once, what the account is; an older server says nothing and is never asked.
  if (me.roleChosen === false && me.state !== 'revoked') return { name: 'role' };
  // A new account reads how it works once, after its name and before the setup; a follower only has no wird to read about.
  if ((me.state === 'setup' && !guideSeen && me.role !== 'supervisor') || hash === '#/guide') return { name: 'guide' };
  // The summary of an update, once per device, to an account that has a wird running.
  if (!newsSeen && me.role !== 'supervisor' && me.state !== 'setup' && me.state !== 'revoked') return { name: 'news' };
  // Hiding it is not protection: the server refuses everyone else.
  if (hash === '#/admin' && me.isAdmin) return { name: 'admin' };
  // Followers: the students' screens. A follower only has nothing else but the settings.
  if (me.role !== 'student' && me.state !== 'revoked') {
    const student = /^#\/students\/([\w-]{1,64})$/.exec(hash)?.[1];
    if (student) return { name: 'student', id: student };
    if (hash === '#/students' || (me.role === 'supervisor' && hash !== '#/settings' && hash !== '#/guide')) return { name: 'students' };
    if (me.role === 'supervisor') return { name: hash === '#/guide' ? 'guide' : 'settings' };
  }
  // Setup and revoked accounts have nothing else to open.
  if (me.state === 'setup' || me.state === 'revoked') return { name: me.state };
  const day = /^#\/log\/(\d{4}-\d{2}-\d{2})$/.exec(hash)?.[1];
  if (day) return { name: 'day', day };
  if (hash === '#/log') return { name: 'log' };
  if (hash === '#/settings') return { name: 'settings' };
  if (me.state === 'active' && hash === '#/amount') return { name: 'amount' };
  if (me.state === 'active' && hash === '#/excuses') return { name: 'excuses' };
  if (hash === '#/stats') return { name: 'stats' };
  if (hash === '#/recordings') return { name: 'recordings' };
  if (hash === '#/recitations') return { name: 'recitations' };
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
