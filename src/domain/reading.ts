import { QUARTERS } from './quarters';
import type { ReviewItem, Unit } from './wird';

/**
 * The reading wird, in quarters of a hizb, always from the first quarter and back to it after the last (owner, Dec 7).
 * A page wholly in the day's rabt or review is read there, so it is left out of the reading.
 */
export const QUARTER_COUNT = QUARTERS.length;
export const MIN_READING = 1;

/** One quarter of the day's reading; skip lists its pages left out because the day's rabt or review has them. */
export interface ReadingPart { quarter: number; skip?: number[] }

/** The quarter after q, back to the first after the last. */
export const wrapQuarter = (q: number): number => ((((q - 1) % QUARTER_COUNT) + QUARTER_COUNT) % QUARTER_COUNT) + 1;

export const quarterOf = (q: number) => {
  const [fromSura, fromAya, toSura, toAya, fromPage, toPage] = QUARTERS[q - 1]!;
  return { fromSura, fromAya, toSura, toAya, fromPage, toPage };
};

/** Pages whose two halves are both in the rabt or review; a review page read only up to or from a surah does not count. */
export function coveredPages(rabt: readonly Unit[], review: readonly ReviewItem[]): Set<number> {
  const units = new Set<Unit>([...rabt, ...review.filter((i) => !i.segment).map((i) => i.unit)]);
  const pages = new Set<number>();
  for (const u of units) if (u % 2 === 1 && units.has(u + 1)) pages.add((u + 1) / 2);
  return pages;
}

/**
 * The day's reading from quarter `next`: `count` quarters, each without its covered pages. A quarter whose pages
 * are all covered is passed over and not counted; one with some left counts as a whole quarter.
 */
export function readingFor(next: number, count: number, covered: ReadonlySet<number>): ReadingPart[] {
  const parts: ReadingPart[] = [];
  for (let i = 0; i < QUARTER_COUNT && parts.length < count; i++) {
    const quarter = wrapQuarter(next + i), { fromPage, toPage } = quarterOf(quarter);
    const skip: number[] = [];
    for (let p = fromPage; p <= toPage; p++) if (covered.has(p)) skip.push(p);
    if (skip.length === toPage - fromPage + 1) continue;
    parts.push(skip.length ? { quarter, skip } : { quarter });
  }
  return parts;
}

/** How many of the day's quarters are required: all of them, or the minimum after a reading excuse. */
export const requiredReading = (parts: readonly ReadingPart[], min: number | null): ReadingPart[] =>
  min === null ? [...parts] : parts.slice(0, Math.max(MIN_READING, min));

/** The quarter the next reading starts from, once the required quarters and any extra ones are read. */
export function afterReading(read: readonly ReadingPart[], extra: number, next: number): number {
  const last = read[read.length - 1];
  return wrapQuarter((last ? last.quarter + 1 : next) + extra);
}
