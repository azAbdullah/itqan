import { describe, expect, it } from 'vitest';
import { readingRuns } from '../../domain/reading';
import { runText } from './Reading';

describe('a line of the reading', () => {
  it('gives each run of pages with its surahs, and the pages read in rabt or review instead', () => {
    const pages = [5, 7, 8, 9], [run] = readingRuns(pages);
    expect(runText(run!, pages, [], [{ unit: 11 }, { unit: 12 }])).toBe('من صفحة ٥ إلى ٩ (البقرة)، إلا صفحة ٦ (بالمراجعة)');
    expect(runText(run!, pages, [11, 12], [])).toBe('من صفحة ٥ إلى ٩ (البقرة)، إلا صفحة ٦ (بالربط)');
    expect(runText({ from: 1, to: 1 }, [1], [], [])).toBe('صفحة ١ (الفاتحة)');
  });
  it('splits where the reading goes back to the first page', () => {
    expect(readingRuns([603, 604, 1])).toEqual([{ from: 603, to: 604 }, { from: 1, to: 1 }]);
  });
});
