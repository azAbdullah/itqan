import { describe, expect, it } from 'vitest';
import { partText } from './Reading';

describe('a line of the reading', () => {
  it('names the quarter, its ayahs, and the pages read in rabt or review instead', () => {
    expect(partText({ quarter: 2 }, [], [])).toBe('الربع ٢: البقرة ٢٦–٤٣');
    expect(partText({ quarter: 2, skip: [6] }, [], [{ unit: 11 }, { unit: 12 }])).toBe('الربع ٢: البقرة ٢٦–٤٣، إلا صفحة ٦ (بالمراجعة)');
    expect(partText({ quarter: 2, skip: [6] }, [11, 12], [])).toBe('الربع ٢: البقرة ٢٦–٤٣، إلا صفحة ٦ (بالربط)');
    expect(partText({ quarter: 1 }, [], [])).toBe('الربع ١: الفاتحة ١ – البقرة ٢٥');
  });
});
