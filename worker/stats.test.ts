import { describe, expect, it } from 'vitest';
import { boundsOf } from '../src/domain/clock';
import { addDays } from '../src/domain/dates';
import type { Config, PageHistory, Stats } from '../src/shared/api';
import { placeOf } from './state';
import { streaks, weeks } from './stats';
import { CONFIG, World } from './testing/harness';

const D = '2026-12-02', place = placeOf(CONFIG as Config);
const bounds = (day: string) => boundsOf(day, place);

describe('stats, pure', () => {
  const rows = (verdicts: string[]) => verdicts.map((verdict, i) => ({ day: addDays('2026-11-01', i), verdict }));
  it('streaks: a miss or a suspended day breaks the run; excused days do not', () => {
    expect(streaks(rows(['done', 'excused', 'caught_up', 'missed', 'done', 'done']))).toEqual({ current: 2, longest: 3 });
    expect(streaks(rows(['done', 'suspended']))).toEqual({ current: 0, longest: 1 });
    expect(streaks([])).toEqual({ current: 0, longest: 0 });
  });
  it('weeks: the last seven closed days against the seven before', () => {
    const r = rows([...Array(7).fill('done'), 'missed', ...Array(5).fill('done'), 'caught_up']);
    const last = r[r.length - 1]!.day;
    const w = weeks(r, [last, last, addDays(last, -8), null], last);
    expect(w.week).toEqual({ done: 5, caught_up: 1, excused: 0, missed: 1, pages: 1 });
    expect(w.prevWeek).toEqual({ done: 7, caught_up: 0, excused: 0, missed: 0, pages: 0.5 });
  });
});

describe('stats and page history, through the API', () => {
  it('counts closed days and marks memorized pages; a page shows where it appeared', async () => {
    const w = new World(), u = await w.user('a');
    await u.setup(CONFIG, [{ fromPage: 100, toPage: 101 }]);
    expect((await u.finish()).status).toBe(200);
    w.now = bounds(addDays(D, 1)).start + 1;
    expect((await u.finish()).status).toBe(200);
    const s = (await u.get('/api/stats')).body as Stats;
    expect(s.week).toMatchObject({ done: 2, missed: 0, pages: 2 });
    expect(s.streak).toEqual({ current: 2, longest: 2 });
    expect(s.units).toHaveLength(1208);
    expect(s.units.slice(0, 4)).toBe('1111');
    expect(s.units.slice(198, 202)).toBe('1111'); // pages 100 and 101, known before the app
    expect(s.units[4]).toBe('0');
    const p = (await u.get('/api/page?n=1')).body as PageHistory;
    expect(p).toMatchObject({ page: 1, memorized: true, on: D, strong: false });
    expect(p.days).toEqual([{ day: addDays(D, 1), verdict: 'done', wird: 'repeat' }]);
    for (const n of ['0', '605', 'x', '1.5']) expect((await u.get(`/api/page?n=${n}`)).status).toBe(400);
  });
});

describe('a weekly copy of the record', () => {
  it('is due a week after the account starts or the last full download', async () => {
    const w = new World(), u = await w.user('a');
    await u.setup(CONFIG, []);
    expect((await u.me()).exportDue).toBe(false);
    w.now += 7 * 86_400_000;
    const again = await w.login('a');
    expect((await again.me()).exportDue).toBe(true);
    expect((await again.get('/api/export')).status).toBe(200);
    expect((await again.me()).exportDue).toBe(false);
  });
});

describe('starting from nothing', () => {
  it('a new account cannot bring pages memorized before; only the admin can', async () => {
    const w = new World(undefined, { TEST_PRIOR: undefined }), u = await w.user('a');
    expect((await u.post('/api/setup', { config: CONFIG, prior: [{ fromPage: 1, toPage: 604 }] })).body).toEqual({ error: 'bad_request' });
    expect((await u.post('/api/setup', { config: CONFIG, prior: [] })).status).toBe(200);
    const admin = await w.user('boss', 'admin-sub');
    expect((await admin.post('/api/setup', { config: CONFIG, prior: [{ fromPage: 1, toPage: 2 }] })).status).toBe(200);
  });
});
