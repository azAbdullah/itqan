import type { Bounds } from './clock';
import type { Assignment } from './wird';

export type WirdKind = keyof Assignment;
export const WIRDS: WirdKind[] = ['repeat', 'rabt', 'review', 'hifz', 'reading'];
export type Verdict = 'open' | 'grace' | 'done' | 'caught_up' | 'excused' | 'missed';

/** Server times only. Without completedAt the day is never complete. */
export interface Progress {
  doneAt: Partial<Record<WirdKind, number>>;
  excuseAt?: number;
  completedAt?: number;
}

export const required = (a: Assignment): WirdKind[] => WIRDS.filter((k) => (a[k]?.length ?? 0) > 0);

const doneBy = (kinds: WirdKind[], p: Progress, t: number): boolean =>
  kinds.every((k) => p.doneAt[k] !== undefined && p.doneAt[k]! <= t);

/** What pressing complete at t would count as; null means it is not allowed. */
function outcome(a: Assignment, p: Progress, b: Bounds, t: number): 'done' | 'caught_up' | 'excused' | null {
  if (t < b.start || t >= b.dhuhr) return null;
  const kinds = required(a);
  if (doneBy(kinds, p, t)) return t < b.fajr ? 'done' : 'caught_up';
  const others = kinds.filter((k) => k !== 'hifz');
  return p.excuseAt !== undefined && p.excuseAt <= t && doneBy(others, p, t) ? 'excused' : null;
}

/** The moment complete is pressed decides, not the moment the last wird was finished. */
export function judge(a: Assignment, p: Progress, b: Bounds, now: number): Verdict {
  if (p.completedAt !== undefined) {
    const result = outcome(a, p, b, p.completedAt);
    if (result) return result;
  }
  if (now < b.fajr) return 'open';
  return now < b.dhuhr ? 'grace' : 'missed';
}

const isOpen = (a: Assignment, p: Progress, b: Bounds, now: number): boolean =>
  now >= b.start && ['open', 'grace'].includes(judge(a, p, b, now));

export function canComplete(a: Assignment, p: Progress, b: Bounds, now: number): boolean {
  return isOpen(a, p, b, now) && outcome(a, p, b, now) !== null;
}

/** An excuse takes the unfinished hifz off the day, at any moment of it; the rest stays required. */
export function canExcuse(a: Assignment, p: Progress, b: Bounds, now: number): boolean {
  return isOpen(a, p, b, now) && a.hifz.length > 0 && p.doneAt.hifz === undefined &&
    p.excuseAt === undefined;
}

/**
 * The reading excuse brings today's reading down to the minimum; it is taken once, before the reading is marked,
 * and only when it leaves less to read (owner, Dec 7).
 */
export function canReadingExcuse(a: Assignment, p: Progress, b: Bounds, now: number, min: number): boolean {
  return isOpen(a, p, b, now) && (a.reading?.length ?? 0) > min && p.doneAt.reading === undefined;
}

/**
 * An excused day completed between its fajr and dhuhr: shown as «بعذر + استدراك».
 * Display only; the stored verdict stays 'excused'. Days imported without a time stay «إتمام بعذر».
 */
export const lateExcuse = (verdict: string | null, completedAt: number | null, fajr: number | null | undefined): boolean =>
  verdict === 'excused' && completedAt !== null && fajr !== null && fajr !== undefined && completedAt >= fajr;
