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

describe('a kind for each page', () => {
  it('records the kind of each page in order; strong pages are marked as such', async () => {
    const { w, u } = await started();
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 4 })).body.today.hifz).toEqual([1, 2, 3, 4]);
    for (const target of [['new'], ['new', 'strong', 'weak'], ['new', 'x'], []]) {
      expect((await u.post('/api/finish', { ...FULL, target })).body).toEqual({ error: 'bad_request' });
    }
    expect((await u.post('/api/finish', { ...FULL, target: ['new', 'strong'] })).status).toBe(200);
    expect(w.sql('SELECT unit, strong FROM memorized WHERE unit <= 4 ORDER BY unit').map((r) => r.strong)).toEqual([0, 0, 1, 1]);
    expect(row(w)).toMatchObject({ hifz_target: null, hifz_kinds: '["new","strong"]' });
    expect((await u.get('/api/log')).body.days[0]).toMatchObject({ hifzKinds: ['new', 'strong'], hifzTarget: null });
  });

  it('the rabt duration is 30 by default, supports 0 and 10..40, and can split or combine strong pages', async () => {
    const { w, u } = await started();
    expect((await u.me())).toMatchObject({ rabtDays: 30, strongRabt: 30, splitRabt: false });
    for (const days of [5, 12, 45, '15', null]) expect((await u.post('/api/strong-rabt', { days })).body).toEqual({ error: 'bad_request' });
    expect((await u.post('/api/strong-rabt', { days: 15 })).body).toMatchObject({ strongRabt: 15, splitRabt: true });

    for (const body of [
      { rabtDays: 12, strongRabt: 30, split: false },
      { rabtDays: 30, strongRabt: 12, split: true },
      { rabtDays: 30, strongRabt: 30, split: 'yes' },
    ]) expect((await u.post('/api/rabt', body)).body).toEqual({ error: 'bad_request' });

    // Combine under 20 days.
    expect((await u.post('/api/rabt', { rabtDays: 20, strongRabt: 15, split: false })).body)
      .toMatchObject({ rabtDays: 20, strongRabt: 15, splitRabt: false });

    // Split: new/weak = cycle after next (0), old strong = 10 days.
    expect((await u.post('/api/rabt', { rabtDays: 0, strongRabt: 10, split: true })).body)
      .toMatchObject({ rabtDays: 0, strongRabt: 10, splitRabt: true });

    // Finish day 1 with page 1 as new -> memorized on D, enters rabt on D+2, stays in rabt during Cycle 2, enters review on Cycle 3.
    expect((await u.post('/api/finish', { ...FULL, target: ['new'] })).status).toBe(200);
    for (let i = 1; i <= 11; i++) {
      w.now = bounds(after(i)).start + 3_600_000;
      const m = await u.me();
      // On Cycle 2 day 1 (i = 6), pages 1..5 (memorized during Cycle 1) stay in rabt (page 6 is in repeat).
      if (i === 6) expect(m.today!.rabt).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect((await u.post('/api/finish', { day: after(i), hifz: true, target: ['new'] })).status).toBe(200);
    }
    w.now = bounds(after(12)).start + 3_600_000;
    const cycle3 = (await u.me()).today!;
    // Pages 1..5 (memorized in Cycle 1) have now moved from rabt to review at Cycle 3 start; Cycle 2 pages stay in rabt.
    expect(cycle3.rabt.some((u) => u <= 10)).toBe(false);
    expect(cycle3.review.some((r) => r.unit <= 10)).toBe(true);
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

  it('ending it on the fourth day makes that day ordinary, and keeps the first three', async () => {
    const { w, u } = await started();
    const id = (await u.post('/api/excuses', travel(D, after(6)))).body.excuses[0].id;
    for (let n = 0; n < 3; n++) {
      w.now = bounds(after(n)).start + 30_000_000;
      expect((await u.post('/api/finish', { day: after(n), hifz: false, target: null })).status).toBe(200);
    }
    w.now = bounds(after(3)).start + 30_000_000;
    expect((await u.me()).today).toMatchObject({ day: after(3) });
    const r = await u.post('/api/excuses/end', { id });
    expect(r.body).toMatchObject({ excuses: [], today: { day: after(3), excuseAt: null, excuseReason: null, hifz: [1, 2] } });
    expect((await u.post('/api/finish', { day: after(3), hifz: false, target: null })).body).toEqual({ error: 'not_complete' });
    expect((await u.post('/api/finish', { ...FULL, day: after(3) })).status).toBe(200);
    expect([0, 1, 2, 3].map((n) => row(w, after(n)).verdict)).toEqual(['excused', 'excused', 'excused', 'done']);
  });

  it('an excuse for one day is cancelled the same day, and can be taken again', async () => {
    const { w, u } = await started();
    const id = (await u.post('/api/excuses', travel(D, D))).body.excuses[0].id;
    expect((await u.post('/api/excuses/end', { id })).body.today).toMatchObject({ excuseAt: null, canExcuse: true });
    expect((await u.post('/api/excuses', travel(D, D))).status).toBe(200);
    expect(w.sql('SELECT last_day FROM excuses ORDER BY last_day')).toEqual([{ last_day: after(-1) }, { last_day: D }]);
  });

  it('an old excuse without a range is cancelled as today', async () => {
    const { u } = await started();
    expect((await u.post('/api/excuses/end', { id: 'today' })).body).toEqual({ error: 'conflict' });
    await u.post('/api/excuse', { day: D, reason: 'سفر' });
    expect((await u.post('/api/excuses/end', { id: 'today' })).body.today).toMatchObject({ excuseAt: null, canExcuse: true });
  });

  it('a completed excused day keeps its excuse when the rest is ended', async () => {
    const { w, u } = await started();
    const id = (await u.post('/api/excuses', travel(D, after(5)))).body.excuses[0].id;
    await u.post('/api/finish', { day: D, hifz: false, target: null });
    expect((await u.post('/api/excuses/end', { id })).body.excuses).toMatchObject([{ last: D }]);
    expect(row(w)).toMatchObject({ verdict: 'excused', excuse_reason: 'سفر: إلى أهلي' });
  });

  it('ending it frees the rest, once', async () => {
    const { w, u } = await started();
    const id = (await u.post('/api/excuses', travel(D, after(5)))).body.excuses[0].id;
    const r = await u.post('/api/excuses/end', { id });
    expect(r.body.excuses).toEqual([]);
    expect(r.body.today.excuseAt).toBeNull();
    expect((await u.post('/api/excuses/end', { id })).body).toEqual({ error: 'conflict' });
    await u.post('/api/finish', FULL);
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

  it('is refused while the days are still being settled, and a NUL is refused', async () => {
    const { w, u } = await started();
    expect((await u.post('/api/excuses', { ...travel(D, D), details: ' a' })).body).toEqual({ error: 'bad_request' });
    w.revoke('a@x.test');
    w.now = bounds(after(200)).start + 1;
    w.restore('a@x.test');
    const c = await w.login('a');
    const r = await c.post('/api/excuses', travel(after(125), after(130)));
    expect(r.status).not.toBe(200);
    expect(w.sql('SELECT count(*) AS n FROM excuses')[0].n).toBe(0);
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
    expect(() => w.sql(`INSERT OR REPLACE INTO excuses SELECT id, user_id, from_day, to_day, last_day, kind, 'y', created_at, ended_at FROM excuses`)).toThrow(/UNIQUE/);
    expect(() => w.sql('DELETE FROM excuses')).toThrow(/append_only/);
  });
});

describe('undoing a completion', () => {
  const plan = (w: World) => w.sql('SELECT memorized_count, pending_repeat, cycle, focus, focus_started, focus_left, next_focus, half_page FROM plan_state')[0];
  const all = (w: World) => ({ plan: plan(w), memorized: w.sql('SELECT unit, on_day FROM memorized ORDER BY unit'), day: { ...row(w) } });

  it('puts everything back, and the same day can be completed again', async () => {
    const { w, u } = await started();
    const before = all(w);
    const r = await u.post('/api/finish', FULL);
    expect(r.body.today.canUndo).toBe(true);
    expect((await u.post('/api/undo', { day: D })).body.today).toMatchObject({ day: D, verdict: 'open', doneAt: {}, canUndo: false });
    expect(all(w)).toEqual(before);
    expect((await u.post('/api/undo', { day: D })).body).toEqual({ error: 'closed' });
    w.now = bounds(D).fajr;
    await u.post('/api/finish', FULL);
    expect(row(w).verdict).toBe('caught_up');
  });

  it('then goes its normal way: grace, then a miss', async () => {
    const { w, u } = await started();
    await u.post('/api/finish', FULL);
    await u.post('/api/undo', { day: D });
    w.now = bounds(D).fajr;
    expect((await u.me()).today).toMatchObject({ day: D, isGrace: true });
    w.now = bounds(D).dhuhr;
    expect((await u.me()).misses).toEqual([D]);
    expect((await u.me()).today).toMatchObject({ day: after(1), isRepeat: true, hifz: [1, 2] });
  });

  it.each([['at fajr', bounds(D).fajr], ['later', bounds(D).dhuhr + 1]])('%s is too late', async (_n, at) => {
    const { w, u } = await started();
    await u.post('/api/finish', FULL);
    w.now = at;
    expect((await u.post('/api/undo', { day: D })).body).toEqual({ error: 'closed' });
    expect(row(w).verdict).toBe('done');
  });

  it('a catch-up opens the next day, so it stays', async () => {
    const { w, u } = await started();
    w.now = bounds(D).fajr + 1;
    expect((await u.post('/api/finish', FULL)).body.today).toMatchObject({ day: after(1), canUndo: false });
    expect((await u.post('/api/undo', { day: D })).body).toEqual({ error: 'closed' });
  });

  it('keeps an excuse, and what an older page recorded before', async () => {
    const { w, u } = await started();
    await u.post('/api/excuses', travel(D, D));
    await u.post('/api/done', { day: D, wird: 'review' });
    w.now += 1000;
    await u.post('/api/complete', { day: D });
    expect((await u.post('/api/undo', { day: D })).body.today).toMatchObject({ verdict: 'open', excuseReason: 'سفر: إلى أهلي', doneAt: { review: w.now - 1000 } });
  });

  it('restores a chosen surah that the day finished, and a half page', async () => {
    const w = new World(), u = await w.user('a');
    await u.setup({ ...CONFIG, dailyUnits: 1 }, [{ fromPage: 1, toPage: 1 }]);
    await u.post('/api/focus', { focus: { kind: 'surah', number: 114 } });
    await u.post('/api/finish', FULL);
    w.now = bounds(after(1)).start + 1;
    for (let n = 1; n < 4; n++) {
      w.now = bounds(after(n)).start + 1;
      const before = { plan: plan(w), memorized: w.sql('SELECT unit FROM memorized ORDER BY unit') };
      const day = (await u.me()).today!.day, opened = { plan: plan(w), memorized: before.memorized };
      expect((await u.post('/api/finish', { ...FULL, day })).status).toBe(200);
      expect((await u.post('/api/undo', { day })).status).toBe(200);
      expect({ plan: plan(w), memorized: w.sql('SELECT unit FROM memorized ORDER BY unit') }).toEqual(opened);
      expect((await u.post('/api/finish', { ...FULL, day })).status).toBe(200);
    }
  });

  it('the database opens the last completed day only', async () => {
    const { w, u } = await started();
    await u.post('/api/finish', FULL);
    w.now = bounds(D).fajr;
    await u.me();
    expect(() => w.sql(`UPDATE days SET verdict = NULL, closed_at = NULL, completed_at = NULL WHERE day = '${D}'`)).toThrow(/day_fixed/);
  });
});

describe('catching up: memorized yesterday or today', () => {
  it.each([
    ['yesterday', D, [1, 2]],
    ['today', after(1), []],
  ])('%s', async (hifzOn, memorizedOn, repeatNow) => {
    const { w, u } = await started();
    w.now = bounds(D).fajr + 1;
    expect((await u.post('/api/finish', { ...FULL, hifzOn })).status).toBe(200);
    expect(row(w).verdict).toBe('caught_up');
    expect(w.sql('SELECT unit, on_day FROM memorized WHERE unit < 3')).toEqual([{ unit: 1, on_day: memorizedOn }, { unit: 2, on_day: memorizedOn }]);
    expect((await u.me()).today).toMatchObject({ day: after(1), repeat: repeatNow });
    expect(JSON.parse(w.sql(`SELECT data FROM events WHERE kind = 'completed'`)[0].data)).toMatchObject({ verdict: 'caught_up', hifzOn });
    if (hifzOn === 'today') {
      w.now = bounds(after(1)).fajr - 1;
      expect((await u.finish()).status).toBe(200);
      w.now = bounds(after(1)).fajr + 1;
      expect((await u.me()).today).toMatchObject({ day: after(2), repeat: expect.arrayContaining([1, 2]) });
    }
  });

  it('«yesterday» is refused before fajr, and unknown answers or fields are refused', async () => {
    const { w, u } = await started();
    expect((await u.post('/api/finish', { ...FULL, hifzOn: 'yesterday' })).body).toEqual({ error: 'bad_request' });
    w.now = bounds(D).fajr + 1;
    expect((await u.post('/api/finish', { ...FULL, hifzOn: 'later' })).body).toEqual({ error: 'bad_request' });
    expect((await u.post('/api/finish', { ...FULL, extra: 1 })).body).toEqual({ error: 'bad_request' });
    expect(row(w).verdict).toBeNull();
    expect((await u.post('/api/finish', FULL)).status).toBe(200);
  });
});

describe('the times the phone saw each wird marked «تم»', () => {
  it('are kept with «إتمام», shown in the log, and taken back by undo', async () => {
    const { w, u } = await started();
    const t = { hifz: w.now - 60_000, review: w.now - 30_000 };
    expect((await u.post('/api/finish', { ...FULL, times: t })).status).toBe(200);
    expect(JSON.parse(row(w).reported_at)).toEqual(t);
    expect((await u.get('/api/log')).body.days[0].reportedAt).toEqual(t);
    await u.post('/api/undo', { day: D });
    expect(row(w).reported_at).toBe('{}');
  });

  it('are optional, for older apps', async () => {
    const { w, u } = await started();
    expect((await u.post('/api/finish', FULL)).status).toBe(200);
    expect(row(w).reported_at).toBe('{}');
  });

  it.each([
    ['before the day began', (now: number) => ({ hifz: bounds(D).start - 1 }) as object],
    ['far ahead of the server', (now: number) => ({ hifz: now + 3 * 60_000 })],
    ['for a wird the day does not have', (now: number) => ({ rabt: now })],
    ['for an unknown wird', (now: number) => ({ tafsir: now })],
    ['not a whole number', (now: number) => ({ hifz: now - 0.5 })],
    ['not an object', () => [1]],
  ])('refuses a time %s', async (_n, times) => {
    const { w, u } = await started();
    expect((await u.post('/api/finish', { ...FULL, times: times(w.now) })).body).toEqual({ error: 'bad_request' });
    expect(row(w).verdict).toBeNull();
  });

  it('brings a phone a little ahead of the server back to now', async () => {
    const { w, u } = await started();
    expect((await u.post('/api/finish', { ...FULL, times: { hifz: w.now + 60_000 } })).status).toBe(200);
    expect(JSON.parse(row(w).reported_at)).toEqual({ hifz: w.now });
  });
});
