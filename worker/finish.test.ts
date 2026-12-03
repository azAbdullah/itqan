import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { boundsOf } from '../src/domain/clock';
import { addDays } from '../src/domain/dates';
import type { Config } from '../src/shared/api';
import { placeOf } from './state';
import { CONFIG, World } from './testing/harness';

const D = '2026-12-02', place = placeOf(CONFIG as Config);
const bounds = (day: string) => boundsOf(day, place);
const after = (n: number) => addDays(D, n);
const FULL = { day: D, hifz: true, target: 40 };
async function started() {
  const w = new World(), u = await w.user('a');
  await u.setup(CONFIG, [{ fromPage: 100, toPage: 120 }]);
  return { w, u };
}
const row = (w: World, day = D) => w.sql('SELECT * FROM days WHERE day = ?', day)[0];
const travel = (from: string, to: string) => ({ from, to, kind: 'travel', details: 'إلى أهلي' });

describe('finish: one call records everything', () => {
  it.each([
    ['before fajr', bounds(D).fajr - 1, 'done', D],
    ['at fajr', bounds(D).fajr, 'caught_up', after(1)],
    ['just before dhuhr', bounds(D).dhuhr - 1, 'caught_up', after(1)],
  ])('%s', async (_n, at, verdict, memorizedOn) => {
    const { w, u } = await started();
    w.now = at;
    expect((await u.post('/api/finish', FULL)).status).toBe(200);
    expect(row(w)).toMatchObject({ verdict, completed_at: at, hifz_target: 40, done_at: JSON.stringify({ review: at, hifz: at }) });
    expect(w.sql('SELECT unit, on_day FROM memorized WHERE unit < 3')).toEqual([{ unit: 1, on_day: memorizedOn }, { unit: 2, on_day: memorizedOn }]);
  });

  it('at dhuhr is too late: a miss, and the server never knew about the hifz', async () => {
    const { w, u } = await started();
    w.now = bounds(D).dhuhr;
    expect((await u.post('/api/finish', FULL)).body).toEqual({ error: 'closed' });
    expect(row(w).verdict).toBe('missed');
    expect((await u.me()).today).toMatchObject({ isRepeat: true, hifz: [1, 2] });
  });

  it('memorizes into the next repeat and feeds the log', async () => {
    const { w, u } = await started();
    await u.post('/api/finish', { ...FULL, target: 30 });
    w.now = bounds(D).fajr;
    expect((await u.me()).today).toMatchObject({ day: after(1), repeat: [1, 2], hifz: [3, 4] });
    expect((await u.get('/api/log')).body.days[0]).toMatchObject({ verdict: 'done', hifzTarget: 30 });
  });

  it('the same key answers the same and records once', async () => {
    const { w, u } = await started();
    const key = randomUUID();
    const a = await u.post('/api/finish', FULL, { key }), b = await u.post('/api/finish', FULL, { key });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(b.body).toEqual(a.body);
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'completed'`)[0].n).toBe(1);
    expect((await u.post('/api/finish', FULL)).body).toEqual({ error: 'closed' });
  });

  it('without hifz it needs an excuse, and a refusal changes nothing', async () => {
    const { w, u } = await started();
    const before = JSON.stringify(row(w));
    expect((await u.post('/api/finish', { day: D, hifz: false, target: null })).body).toEqual({ error: 'not_complete' });
    for (const body of [{ ...FULL, target: null }, { ...FULL, target: 35 }, { ...FULL, hifz: 1 }, { day: D, hifz: false, target: 40 }]) {
      expect((await u.post('/api/finish', body)).body).toEqual({ error: 'bad_request' });
    }
    expect(JSON.stringify(row(w))).toBe(before);
    expect(w.sql('SELECT count(*) AS n FROM memorized WHERE unit < 3')[0].n).toBe(0);
  });

  it('finishes a day partly recorded by an older page', async () => {
    const { w, u } = await started();
    await u.post('/api/done', { day: D, wird: 'hifz' });
    expect((await u.post('/api/finish', FULL)).body).toEqual({ error: 'bad_request' });
    expect((await u.post('/api/finish', { day: D, hifz: false, target: null })).status).toBe(200);
    expect(row(w)).toMatchObject({ verdict: 'done', hifz_target: null });
  });
});

describe('excuses over a range', () => {
  it('lifts hifz only, on every day of it, and nothing after it', async () => {
    const { w, u } = await started();
    const r = await u.post('/api/excuses', travel(D, after(2)));
    expect(r.body.today).toMatchObject({ day: D, excuseAt: w.now, excuseReason: 'سفر: إلى أهلي', canExcuse: false });
    expect(r.body.excuses).toMatchObject([{ from: D, to: after(2), last: after(2) }]);
    for (let n = 0; n < 3; n++) {
      w.now = bounds(after(n)).start + 3_600_000 * (n === 0 ? 8 : 1);
      const t = (await u.me()).today!;
      expect(t).toMatchObject({ day: after(n), hifz: [1, 2], excuseReason: 'سفر: إلى أهلي' });
      expect(t.excuseAt).not.toBeNull();
      expect((await u.post('/api/finish', { day: after(n), hifz: false, target: null })).status).toBe(200);
      expect(row(w, after(n))).toMatchObject({ verdict: 'excused', excuse_reason: 'سفر: إلى أهلي' });
    }
    w.now = bounds(after(3)).start + 1;
    expect((await u.me()).today).toMatchObject({ day: after(3), hifz: [1, 2], excuseAt: null, excuseReason: null });
    expect((await u.get('/api/log')).body.days[0]).toMatchObject({ verdict: 'excused', excuseReason: 'سفر: إلى أهلي' });
    expect((await u.get('/api/export')).body.excuses).toMatchObject([{ kind: 'travel', details: 'إلى أهلي' }]);
  });

  it('hifz done during it is a full completion', async () => {
    const { w, u } = await started();
    await u.post('/api/excuses', travel(D, after(2)));
    await u.post('/api/finish', FULL);
    expect(row(w).verdict).toBe('done');
  });

  it('can start later, and the days before it are normal', async () => {
    const { w, u } = await started();
    await u.post('/api/excuses', travel(after(1), after(400)));
    expect((await u.me()).today!.excuseAt).toBeNull();
    await u.post('/api/finish', FULL);
    w.now = bounds(after(1)).start;
    expect((await u.me()).today).toMatchObject({ day: after(1), excuseAt: bounds(after(1)).start });
  });

  it('never reaches back, overlaps or ends before it starts', async () => {
    const { u, w } = await started();
    for (const body of [travel(after(-1), D), travel(after(2), after(1)), { ...travel(D, D), kind: 'x' }, { ...travel(D, D), details: ' ' },
      { ...travel(D, D), details: 'x'.repeat(281) }]) expect((await u.post('/api/excuses', body)).body).toEqual({ error: 'bad_request' });
    await u.post('/api/excuses', travel(after(2), after(4)));
    expect((await u.post('/api/excuses', travel(after(4), after(5)))).body).toEqual({ error: 'conflict' });
    expect(w.sql('SELECT count(*) AS n FROM excuses')[0].n).toBe(1);
  });

  it('missing the rest is a miss; the repeat stays excused while the range lasts', async () => {
    const { w, u } = await started();
    await u.post('/api/excuses', travel(D, after(1)));
    w.now = bounds(D).dhuhr;
    const t = (await u.me()).today!;
    expect(row(w).verdict).toBe('missed');
    expect(t).toMatchObject({ day: after(1), isRepeat: true, hifz: [1, 2], excuseAt: bounds(after(1)).start });
  });

  it('ending it keeps the open day and frees the rest, once', async () => {
    const { w, u } = await started();
    const id = (await u.post('/api/excuses', travel(D, after(5)))).body.excuses[0].id;
    const r = await u.post('/api/excuses/end', { id });
    expect(r.body.excuses).toMatchObject([{ last: D, to: after(5) }]);
    expect(r.body.today.excuseAt).not.toBeNull();
    expect((await u.post('/api/excuses/end', { id })).body).toEqual({ error: 'conflict' });
    await u.post('/api/finish', { day: D, hifz: false, target: null });
    w.now = bounds(after(1)).start;
    expect((await u.me()).today!.excuseAt).toBeNull();
    expect((await u.post('/api/excuses', travel(after(1), after(2)))).status).toBe(200);
  });

  it('ending one that has not started cancels all of it', async () => {
    const { u } = await started();
    const id = (await u.post('/api/excuses', travel(after(3), after(5)))).body.excuses[0].id;
    expect((await u.post('/api/excuses/end', { id })).body.excuses).toEqual([]);
    expect((await u.post('/api/excuses', travel(after(3), after(5)))).status).toBe(200);
  });

  it('one user cannot end or see the excuse of another', async () => {
    const { w, u } = await started();
    const id = (await u.post('/api/excuses', travel(D, after(5)))).body.excuses[0].id;
    const b = await w.user('b');
    await b.setup(CONFIG, []);
    expect((await b.post('/api/excuses/end', { id })).body).toEqual({ error: 'conflict' });
    expect((await b.get('/api/excuses')).body).toEqual({ excuses: [] });
    expect((await u.get('/api/excuses')).body.excuses).toHaveLength(1);
  });

  it('the cron opens an excused day with its reason', async () => {
    const { w, u } = await started();
    await u.post('/api/excuses', travel(D, after(3)));
    await u.post('/api/finish', { day: D, hifz: false, target: null });
    w.now = bounds(after(1)).start + 1;
    await w.cron();
    expect(row(w, after(1))).toMatchObject({ excuse_at: bounds(after(1)).start, excuse_reason: 'سفر: إلى أهلي', verdict: null });
  });

  it('days suspended inside it stay suspended, not excused', async () => {
    const { w, u } = await started();
    await u.post('/api/excuses', travel(D, after(9)));
    w.adminEvent(u.id, 'suspended', D);
    w.now = bounds(after(2)).start + 1;
    await u.me();
    expect(row(w, after(1))).toMatchObject({ verdict: 'suspended', excuse_at: null });
  });

  it('the old excuse in the request that opens the day keeps its reason', async () => {
    const { w, u } = await started();
    await u.post('/api/finish', FULL);
    w.now = bounds(after(1)).start + 1;
    expect((await u.post('/api/excuse', { day: after(1), reason: 'سفر' })).status).toBe(200);
    expect(row(w, after(1))).toMatchObject({ excuse_reason: 'سفر' });
  });

  it('an excuse row can only be ended', () => {
    const w = new World();
    w.sql(`INSERT INTO users (id, sub, email, name, created_at) VALUES ('x', 'x', 'x', 'x', 0)`);
    w.sql(`INSERT INTO excuses (id, user_id, from_day, to_day, last_day, kind, details, created_at) VALUES ('e', 'x', '${D}', '${D}', '${D}', 'other', 'x', 0)`);
    expect(() => w.sql(`UPDATE excuses SET details = 'y'`)).toThrow(/excuse_fixed/);
    expect(() => w.sql('DELETE FROM excuses')).toThrow(/append_only/);
  });
});
