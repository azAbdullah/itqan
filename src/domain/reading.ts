import type { ReviewItem, Unit } from './wird';
import { PAGES } from './wird';

/**
 * The reading wird, in whole pages, always from the first page and back to it after the last (owner, Dec 7).
 * A page wholly in the day's rabt or review is read there, so the next page is taken instead.
 */
export const MIN_READING = 1;
export const MAX_READING = PAGES;

/** The page after p, back to the first after the last. */
export const wrapPage = (p: number): number => ((((p - 1) % PAGES) + PAGES) % PAGES) + 1;

/** Pages whose two halves are both in the rabt or review; a review page read only up to or from a surah does not count. */
export function coveredPages(rabt: readonly Unit[], review: readonly ReviewItem[]): Set<number> {
  const units = new Set<Unit>([...rabt, ...review.filter((i) => !i.segment).map((i) => i.unit)]);
  const pages = new Set<number>();
  for (const u of units) if (u % 2 === 1 && units.has(u + 1)) pages.add((u + 1) / 2);
  return pages;
}

/** The day's reading: `count` pages from page `next`, passing over the covered ones, which do not count. */
export function readingFor(next: number, count: number, covered: ReadonlySet<number>): number[] {
  const pages: number[] = [];
  for (let i = 0; i < PAGES && pages.length < count; i++) {
    const page = wrapPage(next + i);
    if (!covered.has(page)) pages.push(page);
  }
  return pages;
}

/** The pages the day requires: all of them, or the minimum after a reading excuse. */
export const requiredReading = (pages: readonly number[], min: number | null): number[] =>
  min === null ? [...pages] : pages.slice(0, Math.max(MIN_READING, min));

/** The page the next reading starts from, once the required pages and any extra ones are read. */
export function afterReading(read: readonly number[], extra: number, next: number): number {
  const last = read[read.length - 1];
  return wrapPage((last ? last + 1 : next) + extra);
}

/** A day's reading as stored; days of the first version, in quarters, have none. */
export const readingPages = (value: unknown): number[] | undefined =>
  Array.isArray(value) && value.every((p) => Number.isInteger(p)) ? value as number[] : undefined;

/** Runs of the reading, each from its first page to its last, split where it goes back to the first page. */
export function readingRuns(pages: readonly number[]): { from: number; to: number }[] {
  const runs: { from: number; to: number }[] = [];
  for (const p of pages) {
    const run = runs[runs.length - 1];
    if (run && p > run.to) run.to = p; else runs.push({ from: p, to: p });
  }
  return runs;
}
