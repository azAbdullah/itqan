import type { Bounds } from './clock';
import type { Assignment } from './wird';

export type WirdKind = keyof Assignment;
export const WIRDS: WirdKind[] = ['repeat', 'rabt', 'review', 'hifz'];
export type Verdict = 'open' | 'grace' | 'done' | 'caught_up' | 'excused' | 'missed';

/** Server times only. Without completedAt the day is never complete. */
export interface Progress {
  doneAt: Partial<Record<WirdKind, number>>;
  excuseAt?: number;
  completedAt?: number;
}

export const required = (a: Assignment): WirdKind[] => WIRDS.filter((k) => a[k].length > 0);

const doneBy = (kinds: WirdKind[], p: Progress, t: number): boolean =>
  kinds.every((k) => p.doneAt[k] !== undefined && p.doneAt[k]! <= t);

/** What pressing complete at t would count as; null means it is not allowed. */
function outcome(a: Assignment, p: Progress, b: Bounds, t: number): 'done' | 'caught_up' | 'excused' | null {
  if (t < b.start || t >= b.dhuhr) return null;
  const kinds = required(a);
  if (doneBy(kinds, p, t)) return t < b.fajr ? 'done' : 'caught_up';
  const others = kinds.filter((k) => k !== 'hifz');
  return p.excuseAt !== undefined && p.excuseAt <= t && doneBy(others, p, p.excuseAt) ? 'excused' : null;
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

/** An excuse covers unfinished hifz only, once everything else is done. */
export function canExcuse(a: Assignment, p: Progress, b: Bounds, now: number): boolean {
  return isOpen(a, p, b, now) && a.hifz.length > 0 && p.doneAt.hifz === undefined &&
    p.excuseAt === undefined && doneBy(required(a).filter((k) => k !== 'hifz'), p, now);
}
