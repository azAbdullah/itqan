import type { Day } from './dates';

export const MONTHLY_CHANCES = 4;
export const CHANCES_AFTER_PLEDGE = 2;

export type StandingEvent =
  | { type: 'missed'; day: Day }
  | { type: 'reopened'; day: Day }
  | { type: 'suspended'; day: Day };

export interface Standing { suspendedSince: Day | null; misses: Day[]; chancesLeft: number }

/**
 * Cancelled misses must be left out. A miss counts in the Hijri month of its own day.
 * Reopening starts a new count with two chances until that Hijri month ends.
 */
export function standing(events: StandingEvent[], today: Day, monthOf: (day: Day) => string): Standing {
  const rank = { reopened: 0, missed: 1, suspended: 2 };
  const sorted = [...events].sort((a, b) =>
    a.day < b.day ? -1 : a.day > b.day ? 1 : rank[a.type] - rank[b.type]);
  let month = '', limit = MONTHLY_CHANCES, misses: Day[] = [], suspendedSince: Day | null = null;
  const enter = (day: Day) => {
    const m = monthOf(day);
    if (m !== month) { month = m; limit = MONTHLY_CHANCES; misses = []; }
  };
  for (const e of sorted) {
    if (e.type === 'reopened') {
      if (!suspendedSince) continue;
      enter(e.day);
      suspendedSince = null; misses = []; limit = CHANCES_AFTER_PLEDGE;
    } else if (!suspendedSince) {
      enter(e.day);
      if (e.type === 'missed') misses.push(e.day);
      if (e.type === 'suspended' || misses.length > limit) suspendedSince = e.day;
    }
  }
  if (!suspendedSince) enter(today);
  return { suspendedSince, misses, chancesLeft: suspendedSince ? 0 : limit - misses.length };
}
