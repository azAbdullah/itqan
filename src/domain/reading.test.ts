import { describe, expect, it } from 'vitest';
import { afterReading, coveredPages, quarterOf, QUARTER_COUNT, readingFor, requiredReading, wrapQuarter } from './reading';

const units = (...pages: number[]) => pages.flatMap((p) => [p * 2 - 1, p * 2]);

describe('the quarters', () => {
  it('are 240, from Al-Fatiha to An-Nas, each starting where the last ended', () => {
    expect(QUARTER_COUNT).toBe(240);
    expect(quarterOf(1)).toEqual({ fromSura: 1, fromAya: 1, toSura: 2, toAya: 25, fromPage: 1, toPage: 5 });
    expect(quarterOf(2)).toMatchObject({ fromSura: 2, fromAya: 26, toSura: 2, toAya: 43, fromPage: 5, toPage: 7 });
    expect(quarterOf(106)).toMatchObject({ fromSura: 15, fromAya: 49 }); // the mark is on «نبئ عبادي»
    expect(quarterOf(240)).toMatchObject({ toSura: 114, toAya: 6, toPage: 604 });
  });
  it('go back to the first after the last', () => {
    expect(wrapQuarter(241)).toBe(1);
    expect(wrapQuarter(240)).toBe(240);
  });
});

describe("the day's reading", () => {
  it('takes the quarters in order from the next one', () => {
    expect(readingFor(1, 2, new Set())).toEqual([{ quarter: 1 }, { quarter: 2 }]);
    expect(readingFor(240, 2, new Set())).toEqual([{ quarter: 240 }, { quarter: 1 }]);
  });

  it('leaves out a page wholly in rabt or review, and the rest still counts as a quarter', () => {
    const covered = coveredPages(units(6), []);
    expect(readingFor(2, 2, covered)).toEqual([{ quarter: 2, skip: [6] }, { quarter: 3 }]);
  });

  it('passes over a quarter whose pages are all covered, without counting it', () => {
    const covered = coveredPages(units(5), units(6, 7).map((unit) => ({ unit })));
    expect(readingFor(2, 2, covered)).toEqual([{ quarter: 3, skip: [7] }, { quarter: 4 }]);
  });

  it('keeps a page only half in rabt or review, or read only up to a surah', () => {
    expect([...coveredPages([11], [{ unit: 13 }, { unit: 14, segment: 'after' }, { unit: 15 }, { unit: 16 }])]).toEqual([8]);
  });

  it('after a reading excuse requires the minimum only, and the next day goes on after it', () => {
    const parts = readingFor(10, 4, new Set());
    expect(requiredReading(parts, null)).toHaveLength(4);
    expect(requiredReading(parts, 1)).toEqual([{ quarter: 10 }]);
    expect(afterReading(requiredReading(parts, 1), 0, 10)).toBe(11);
  });

  it('extra quarters move the next reading on', () => {
    expect(afterReading([{ quarter: 10 }, { quarter: 11 }], 2, 10)).toBe(14);
    expect(afterReading([{ quarter: 240 }], 1, 240)).toBe(2);
  });
});
