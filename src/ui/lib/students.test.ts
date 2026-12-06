import { describe, expect, it } from 'vitest';
import type { StudentDay } from '../../shared/api';
import { lastSeven, studentNow } from './students';

const day = (d: string, verdict: StudentDay['verdict'], over: Partial<StudentDay> = {}): StudentDay =>
  ({ day: d, verdict, completedAt: null, fajr: 1000, dhuhr: 2000, ...over });

describe('a student as a follower sees it', () => {
  it('open before fajr, in catch-up until dhuhr, or how it closed', () => {
    expect(studentNow([], 0)).toEqual({ kind: 'none' });
    expect(studentNow([day('2026-12-06', null)], 400)).toEqual({ kind: 'open', left: 600 });
    expect(studentNow([day('2026-12-06', null)], 1500)).toEqual({ kind: 'grace', until: 2000 });
    const closed = day('2026-12-06', 'done', { completedAt: 900 });
    expect(studentNow([closed], 5000)).toEqual({ kind: 'closed', day: closed });
  });
  it('the row of colours holds the last seven closed days, oldest first', () => {
    const days = Array.from({ length: 9 }, (_, i) => day(`2026-12-0${i + 1}`, i === 8 ? null : 'done'));
    expect(lastSeven(days).map((d) => d.day)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
  });
});
