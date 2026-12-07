import { describe, expect, it } from 'vitest';
import { afterReading, coveredPages, readingFor, readingPages, requiredReading, wrapPage } from './reading';

const units = (...pages: number[]) => pages.flatMap((p) => [p * 2 - 1, p * 2]);

describe("the day's reading, in pages", () => {
  it('takes the pages in order from the next one, and back to the first after the last', () => {
    expect(readingFor(1, 3, new Set())).toEqual([1, 2, 3]);
    expect(readingFor(603, 3, new Set())).toEqual([603, 604, 1]);
    expect(wrapPage(605)).toBe(1);
  });

  it('passes over a page wholly in rabt or review, and takes the next one instead', () => {
    expect(readingFor(5, 4, coveredPages([], units(6).map((unit) => ({ unit }))))).toEqual([5, 7, 8, 9]);
    expect(readingFor(5, 2, coveredPages(units(5, 6), []))).toEqual([7, 8]);
  });

  it('reads a page only half in rabt or review, or read only up to a surah', () => {
    expect([...coveredPages([11], [{ unit: 13 }, { unit: 14, segment: 'after' }, { unit: 15 }, { unit: 16 }])]).toEqual([8]);
  });

  it('after a reading excuse requires the minimum only, and the next day goes on after it', () => {
    const pages = readingFor(10, 4, new Set());
    expect(requiredReading(pages, null)).toHaveLength(4);
    expect(requiredReading(pages, 1)).toEqual([10]);
    expect(afterReading(requiredReading(pages, 1), 0, 10)).toBe(11);
  });

  it('extra pages move the next reading on', () => {
    expect(afterReading([10, 11], 2, 10)).toBe(14);
    expect(afterReading([604], 1, 604)).toBe(2);
  });

  it('leaves out a reading kept in quarters by the first version', () => {
    expect(readingPages([{ quarter: 1 }])).toBeUndefined();
    expect(readingPages([1, 2])).toEqual([1, 2]);
  });
});
