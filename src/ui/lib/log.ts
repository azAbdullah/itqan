import { pageOf } from '../../domain/wird';
import type { LogDay, LogVerdict } from '../../shared/api';

export const hasPage = (d: LogDay, page: number): boolean =>
  [...d.repeat, ...d.rabt, ...d.hifz].some((u) => pageOf(u) === page) || d.review.some((i) => pageOf(i.unit) === page);

export const filterLog = (days: LogDay[], verdict: LogVerdict | 'all', page: number | null): LogDay[] =>
  days.filter((d) => (verdict === 'all' || d.verdict === verdict) && (page === null || hasPage(d, page)));

export function parseLog(value: unknown): { days: LogDay[]; next: string | null } | null {
  const v = value as { days?: unknown; next?: unknown } | null;
  if (!v || !Array.isArray(v.days) || !(v.next === null || typeof v.next === 'string')) return null;
  return { days: v.days as LogDay[], next: v.next };
}

/** Pages of the log can overlap when a day closes between two requests. */
export function appendDays(have: LogDay[], more: LogDay[]): LogDay[] {
  const known = new Set(have.map((d) => d.day));
  return [...have, ...more.filter((d) => !known.has(d.day))];
}
