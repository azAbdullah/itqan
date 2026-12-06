import type { StudentDay } from '../../shared/api';

/** Where a student's current day stands, as a follower sees it. */
export type StudentNow =
  | { kind: 'open'; left: number }
  | { kind: 'grace'; until: number }
  | { kind: 'closed'; day: StudentDay }
  | { kind: 'none' };

/** From the last recent day: still open before fajr, in its catch-up until dhuhr, or closed. */
export function studentNow(days: readonly StudentDay[], now: number): StudentNow {
  const last = days[days.length - 1];
  if (!last) return { kind: 'none' };
  if (last.verdict !== null || last.fajr === null || last.dhuhr === null) return { kind: 'closed', day: last };
  if (now < last.fajr) return { kind: 'open', left: last.fajr - now };
  // After dhuhr the server has closed it already; until the list is read again it still shows as catch-up.
  return { kind: 'grace', until: last.dhuhr };
}

/** The last seven closed days, oldest first, for the row of colours. */
export const lastSeven = (days: readonly StudentDay[]): StudentDay[] => days.filter((d) => d.verdict !== null).slice(-7);
