import { describe, expect, it } from 'vitest';
import { boundsOf, hijriMonth } from '../src/domain/clock';
import { addDays } from '../src/domain/dates';
import type { Config } from '../src/shared/api';
import { UserState, placeOf } from './state';
import { CONFIG, HOUR, World, type Client } from './testing/harness';

const D = '2026-12-02', place = placeOf(CONFIG as Config);
const bounds = (day: string) => boundsOf(day, place);
const after = (n: number) => addDays(D, n);

async function started(prior: object[] = [{ fromPage: 100, toPage: 120 }], config: object = CONFIG) {
  const w = new World(), u = await w.user('a');
  const me = await u.setup(config, prior);
  return { w, u, me };
}
const verdicts = (w: World) => Object.fromEntries(
  w.sql('SELECT day, verdict FROM days ORDER BY day').map((r) => [r.day, r.verdict]));
/** Does today's wird and presses complete before fajr. */
async function goodDay(w: World, u: Client) {
  const r = await u.finish();
  expect(r.status).toBe(200);
  return r;
}

describe('setup and opening', () => {
  it('starts in setup, then opens the current day with fixed lists', async () => {
    const w = new World(), u = await w.user('a');
    expect(await u.me()).toMatchObject({ state: 'setup', config: null, today: null, misses: [], chancesLeft: 4 });
    const me = await u.setup(CONFIG, [{ fromPage: 100, toPage: 120 }, { fromPage: 110, toPage: 121 }]);
    expect(me).toMatchObject({ state: 'active', memorizedUnits: 44, config: CONFIG });
    expect(me.today).toMatchObject({ day: D, verdict: 'open', isGrace: false, repeat: [], rabt: [], hifz: [1, 2], canComplete: false });
    expect(me.today!.review.map((r) => r.unit)).toEqual([199, 200, 201, 202, 203, 204, 205, 206]);
    expect(me.today).toMatchObject({ fajr: bounds(D).fajr, dhuhr: bounds(D).dhuhr });
    expect((await u.post('/api/setup', { config: CONFIG, prior: [] })).body).toEqual({ error: 'conflict' });
  });

  it('refuses daily actions before setup', async () => {
    const w = new World(), u = await w.user('a');
    for (const [path, body] of [['done', { day: D, wird: 'hifz' }], ['excuse', { day: D, reason: 'سفر' }], ['complete', { day: D }], ['config', CONFIG], ['pledge', { version: 1 }]] as const) {
      expect((await u.post(`/api/${path}`, body)).status).toBe(400);
    }
  });

});

describe('admin', () => {
  async function pair() {
    const w = new World(), u = await w.user('a'), boss = await w.user('boss', 'admin-sub');
    await u.setup(CONFIG, [{ fromPage: 1, toPage: 20 }]);
    const act = (path: string, body: object, x = {}) => boss.post(`/api/admin/${path}`, { reason: 'سبب', ...body }, x);
    const see = async () => (await boss.get('/api/admin/overview')).body;
    const row = async () => (await see()).users.find((x: { id: string }) => x.id === u.id);
    return { w, u, boss, act, see, row };
  }
  const missTo = (w: World, n: number) => { w.now = bounds(addDays(D, n - 1)).dhuhr + 1; };

  it('refuses everyone else, on every admin route', async () => {
    const { w, u } = await pair();
    expect((await u.get('/api/admin/overview')).body).toEqual({ error: 'forbidden' });
    for (const [p, b] of [['invite', { email: 'q@x.test', action: 'add' }], ['user', { userId: u.id, action: 'reopen' }], ['cancel', { userId: u.id, day: D }], ['publish', { kind: 'hijri', value: 1 }]] as const) {
      expect((await u.post(`/api/admin/${p}`, { ...b, reason: 'x' })).body).toEqual({ error: 'forbidden' });
    }
    expect(w.sql('SELECT * FROM admin_actions')).toEqual([]);
  });
  it('shows the same standing as the user sees, and no wirds', async () => {
    const { w, u, see, row } = await pair();
    await u.finish();
    missTo(w, 3);
    const me = await u.me(), r = await row();
    expect(r).toMatchObject({ state: 'active', misses: me.misses, chancesLeft: me.chancesLeft, memorizedPages: 21, lastVerdict: 'missed' });
    expect(JSON.stringify(await see())).not.toMatch(/assignment|rabt|review|"hifz"/);
  });
  it('pledge then approval opens with two chances', async () => {
    const { w, u, act, row } = await pair();
    missTo(w, 5);
    expect((await u.me()).state).toBe('suspended');
    await u.post('/api/pledge', { version: 2 });
    expect((await row()).state).toBe('awaiting_approval');
    expect((await act('user', { userId: u.id, action: 'reopen' })).status).toBe(200);
    expect(await u.me()).toMatchObject({ state: 'active', chancesLeft: 2 });
    expect((await u.me()).today).not.toBeNull();
    expect((await act('user', { userId: u.id, action: 'reopen' })).body).toEqual({ error: 'conflict' });
  });
  it('suspends an open day without a miss, and can reopen the same day', async () => {
    const { w, u, act } = await pair();
    expect((await act('user', { userId: u.id, action: 'suspend' })).status).toBe(200);
    expect((await u.me()).state).toBe('suspended');
    expect((await u.post('/api/done', { day: D, wird: 'review' })).body).toEqual({ error: 'suspended' });
    expect((await act('user', { userId: u.id, action: 'reopen' })).status).toBe(200);
    w.now = bounds(D).fajr + 1;
    expect(await u.me()).toMatchObject({ state: 'active', misses: [] });
    expect((await u.me()).today).toMatchObject({ day: addDays(D, 1), isRepeat: true });
  });
  it('suspending during the grace window makes no miss either', async () => {
    const { w, u, act } = await pair();
    w.now = bounds(D).fajr + 1;
    await act('user', { userId: u.id, action: 'suspend' });
    w.now = bounds(D).dhuhr + 1;
    expect((await u.me()).misses).toEqual([]);
  });
  it('cancels a miss once, keeps it in the log and lifts the suspension', async () => {
    const { w, u, act } = await pair();
    missTo(w, 5);
    expect((await u.me()).state).toBe('suspended');
    expect((await act('cancel', { userId: u.id, day: D })).status).toBe(200);
    expect(await u.me()).toMatchObject({ state: 'active', chancesLeft: 0 });
    expect((await u.get('/api/log')).body.days.find((d: { day: string }) => d.day === D)).toMatchObject({ verdict: 'missed', cancelledMiss: true });
    expect((await act('cancel', { userId: u.id, day: D })).body).toEqual({ error: 'conflict' });
    expect((await act('cancel', { userId: u.id, day: addDays(D, 40) })).body).toEqual({ error: 'conflict' });
  });
  it('invites, revokes and restores', async () => {
    const { w, u, act, see } = await pair();
    expect((await act('invite', { email: ' New@X.test ', action: 'add' })).status).toBe(200);
    expect((await act('invite', { email: 'new@x.test', action: 'add' })).body).toEqual({ error: 'conflict' });
    expect((await see()).invites.find((i: { email: string }) => i.email === 'new@x.test')).toEqual({ email: 'new@x.test', revoked: false, used: false });
    await act('invite', { email: 'a@x.test', action: 'revoke' });
    expect((await u.get('/api/me')).status).toBe(401);
    w.now += 3 * HOUR;
    expect((await act('invite', { email: 'a@x.test', action: 'restore' })).status).toBe(200);
    expect((await (await w.login('a')).me()).state).toBe('active');
  });
  it('publishes, with history, and needs a reason', async () => {
    const { w, u, act, see } = await pair();
    await act('publish', { kind: 'announcement', value: 'مرحبًا' });
    expect((await u.me()).announcement).toBe('مرحبًا');
    await act('publish', { kind: 'announcement', value: null });
    expect((await u.me()).announcement).toBeNull();
    await act('publish', { kind: 'pledge', value: 'نص جديد' });
    expect((await see()).pledge).toEqual({ version: 3, text: 'نص جديد' });
    await act('publish', { kind: 'hijri', value: 1 });
    expect((await see()).hijriShift).toBe(1);
    const n = w.sql('SELECT count(*) AS n FROM admin_actions')[0].n;
    for (const bad of [{ kind: 'hijri', value: 2 }, { kind: 'x', value: 'y' }, { kind: 'pledge', value: '' }, { kind: 'pledge', value: 'x', reason: ' ' }]) {
      expect((await act('publish', bad)).body).toEqual({ error: 'bad_request' });
    }
    expect(w.sql('SELECT count(*) AS n FROM admin_actions')[0].n).toBe(n);
  });
  it('acts once for a repeated key', async () => {
    const { w, u, act } = await pair();
    const key = '00000000-0000-4000-8000-000000000001';
    for (let i = 0; i < 2; i++) expect((await act('user', { userId: u.id, action: 'suspend' }, { key })).status).toBe(200);
    expect((await act('user', { userId: u.id, action: 'reopen' }, { key })).body).toEqual({ error: 'conflict' });
    expect(w.sql('SELECT count(*) AS n FROM admin_actions')[0].n).toBe(1);
  });
});

describe('a long suspension', () => {
  async function stopped(days: number, prior = true) {
    const w = new World(), u = await w.user('a'), boss = await w.user('boss', 'admin-sub');
    await u.setup(CONFIG, prior ? [{ fromPage: 1, toPage: 20 }] : []);
    const act = (action: string) => boss.post('/api/admin/user', { userId: u.id, action, reason: 'x' });
    await u.finish();
    w.now = bounds(D).fajr + 1;
    await act('suspend');
    const since = (await u.me()).suspendedSince!;
    w.now = bounds(addDays(since, days)).start + HOUR;
    expect((await u.me()).state).toBe('suspended');
    const log = (await u.get('/api/log')).body.days.length;
    expect((await act('reopen')).status).toBe(200);
    const day = addDays(since, days);
    const finish = async () => { const t = (await u.me()).today!; await u.doAll(); await u.post('/api/complete', { day: t.day }); w.now = bounds(t.day).fajr + 1; };
    return { w, u, day, log, finish };
  }
  it('within a week continues where it stopped', async () => {
    const { u } = await stopped(7);
    expect(await u.me()).toMatchObject({ rest: null, today: { isRepeat: true, hifz: [43, 44] } });
  });
  it('longer than a week continues where it stopped, with hifz paused for a week', async () => {
    const { w, u, day, log, finish } = await stopped(8);
    const stoppedAt = (await u.get('/api/log')).body.days.find((d: { rabt: number[]; review: object[] }) => d.review.length > 0);
    const me = await u.me();
    expect(me).toMatchObject({ state: 'active', memorizedUnits: 42, rest: { until: addDays(day, 7), daysLeft: 7, canExtend: true } });
    expect(me.today).toMatchObject({ day, isRepeat: true, hifz: [], canExcuse: false, review: stoppedAt.review, rabt: stoppedAt.rabt });
    expect((await u.get('/api/log')).body.days.length).toBeGreaterThanOrEqual(log);
    for (let i = 0; i < 7; i++) { expect((await u.me()).today!.hifz).toEqual([]); await finish(); }
    expect(await u.me()).toMatchObject({ rest: null, today: { hifz: [43, 44] } });
    expect(w.sql(`SELECT kind FROM events WHERE kind LIKE 'rest%'`)).toEqual([{ kind: 'rest_started' }]);
  });
  it('can be made two weeks, once, at any moment of the first', async () => {
    const { u, day, finish } = await stopped(10);
    for (let i = 0; i < 3; i++) await finish();
    expect((await u.post('/api/rest', { extend: true })).body.rest).toEqual({ until: addDays(day, 14), daysLeft: 11, canExtend: false });
    expect((await u.post('/api/rest', { extend: true })).body).toEqual({ error: 'conflict' });
    for (let i = 0; i < 11; i++) { expect((await u.me()).today!.hifz).toEqual([]); await finish(); }
    expect((await u.me()).today!.hifz).toEqual([43, 44]);
  });
  it('still counts misses', async () => {
    const { w, u, day } = await stopped(15);
    w.now = bounds(day).dhuhr;
    expect(await u.me()).toMatchObject({ misses: [day], today: { isRepeat: true, hifz: [] } });
  });
  it('is refused to everyone else', async () => {
    const { u } = await started();
    expect((await u.post('/api/rest', { extend: true })).body).toEqual({ error: 'conflict' });
    expect((await u.post('/api/rest', { extend: 1 })).body).toEqual({ error: 'bad_request' });
  });
});

describe('importing a record', () => {
  const row = (day: string, status: string, hifz: number[] | null = null) => ({
    day, status, programDay: null, time: null, hifz, rabt: null, review: null, repeat: null, detailsRead: false, dateInferred: false,
  });
  const rows = [row('2026-10-26', 'done', [1, 3]), row('2026-11-01', 'done', [4, 4]), row('2026-11-05', 'done', [5, 5]),
    row('2026-11-06', 'missed'), row('2026-12-01', 'excused')];
  const admin = async () => { const w = new World(), u = await w.user('a', 'admin-sub'); return { w, u }; };
  const send = (u: { post: (p: string, b: unknown) => Promise<{ status: number; body: any }> }, r: unknown = rows) => u.post('/api/import', { config: CONFIG, source: 'tikrar', rows: r });

  it('keeps real memorization days, so rabt and review are right on the first day', async () => {
    const { w, u } = await admin();
    const me = (await send(u)).body;
    expect(me).toMatchObject({ state: 'active', memorizedUnits: 10, misses: [], chancesLeft: 4 });
    expect(me.today).toMatchObject({ day: D, repeat: [], rabt: [9, 10], hifz: [11, 12] });
    expect(me.today.review.map((i: { unit: number }) => i.unit)).toEqual([1, 2]);
    expect((await u.get('/api/legacy')).body.rows.map((r: { day: string }) => r.day)).toEqual([...rows].reverse().map((r) => r.day));
    expect(w.sql('SELECT status FROM imports')).toEqual([{ status: 'approved' }]);
    expect((await u.get('/api/export')).body.legacy).toHaveLength(5);
  });
  it('asks to repeat the pages of yesterday', async () => {
    const { u } = await admin();
    expect((await send(u, [...rows.slice(0, 4), row('2026-12-01', 'done', [6, 6])])).body.today).toMatchObject({ repeat: [11, 12], rabt: [9, 10] });
  });
  it('is for the admin only, once, and never over days of this program', async () => {
    const w = new World(), other = await w.user('b');
    expect((await send(other)).body).toEqual({ error: 'forbidden' });
    const { u } = await admin();
    for (const bad of [[], [rows[1], rows[0]], [rows[0], rows[0]], [row(D, 'done', [1, 1])], [row('2026-11-01', 'missed', [1, 1])],
      [row('2026-11-01', 'done', [2, 1])], [row('2026-11-01', 'done', [1, 605])], [row('2026-11-01', 'x')], [{ ...rows[0], extra: 1 }],
      [rows[0], row('2026-11-01', 'done', [3, 4])]]) {
      expect((await send(u, bad)).body).toEqual({ error: 'bad_request' });
    }
    expect((await u.me()).state).toBe('setup');
    expect((await send(u)).status).toBe(200);
    expect((await send(u)).status).toBe(400);
  });
});

describe('surah commitment', () => {
  const NAS = { kind: 'surah', number: 114 }, ALA = { kind: 'surah', number: 87 }, MULK = { kind: 'surah', number: 67 };
  async function begin(dailyUnits = 2) {
    const w = new World(), u = await w.user('a');
    await u.setup({ ...CONFIG, dailyUnits }, []);
    const choose = (focus: unknown) => u.post('/api/focus', { focus });
    const next = async () => {
      const t = (await u.me()).today!;
      await u.doAll();
      expect((await u.post('/api/complete', { day: t.day })).status).toBe(200);
      w.now = bounds(t.day).fajr + 1;
      return (await u.me()).today!.hifz;
    };
    return { w, u, choose, next };
  }
  const kinds = (w: World) => w.sql(`SELECT kind FROM events WHERE kind LIKE 'focus%' ORDER BY id`).map((e) => e.kind);

  it('takes effect on the next day, goes through repeat and rabt, then page order resumes', async () => {
    const { w, u, choose, next } = await begin();
    expect((await choose(NAS)).body.focus).toMatchObject({ current: null, next: { focus: NAS }, canChange: true });
    expect((await u.me()).today!.hifz).toEqual([1, 2]);
    expect(await next()).toEqual([1207, 1208]);
    expect((await u.me()).focus).toMatchObject({ current: NAS, leftPages: 1, next: null });
    expect(await next()).toEqual([3, 4]);
    const me = await u.me();
    expect(me.focus).toMatchObject({ current: null, canChange: true });
    expect([me.today!.repeat, me.today!.rabt]).toEqual([[1207, 1208], [1, 2]]);
    expect(kinds(w)).toEqual(['focus_asked', 'focus_started', 'focus_finished']);
  });
  it('may change before the first part is memorized, and is locked after it', async () => {
    const { u, choose, next } = await begin();
    await choose(MULK);
    expect(await next()).toEqual([1123, 1124]);
    expect((await choose(ALA)).status).toBe(200);
    expect((await choose(MULK)).body.focus).toMatchObject({ current: MULK, next: null });
    await u.post('/api/done', { day: (await u.me()).today!.day, wird: 'hifz' });
    expect((await u.me()).focus).toMatchObject({ current: MULK, canChange: false });
    for (const f of [ALA, null]) expect((await choose(f)).body).toEqual({ error: 'focus_locked' });
    expect((await choose(MULK)).status).toBe(200);
  });
  it('drops a change when the old choice is started before it takes effect', async () => {
    const { w, u, choose, next } = await begin();
    await choose(MULK);
    await next();
    await choose(ALA);
    expect(await next()).toEqual([1125, 1126]);
    expect((await u.me()).focus).toMatchObject({ current: MULK, next: null, canChange: false });
    expect(kinds(w)).toContain('focus_dropped');
  });
  it('at half a page, the page is completed before another choice', async () => {
    const { u, choose, next } = await begin(1);
    expect((await u.me()).today!.hifz).toEqual([1]);
    expect(await next()).toEqual([2]);
    expect((await u.me()).focus).toMatchObject({ halfPage: 1, canChange: false });
    expect((await choose(NAS)).body).toEqual({ error: 'focus_locked' });
    await u.post('/api/done', { day: (await u.me()).today!.day, wird: 'hifz' });
    expect((await choose(NAS)).status).toBe(200);
    expect(await next()).toEqual([1207]);
    expect(await next()).toEqual([1208]);
    expect((await u.me()).focus).toMatchObject({ current: NAS, halfPage: 604, leftPages: 0.5, canChange: false });
    expect(await next()).toEqual([3]);
  });
  it('a choice asked for before a half page is memorized waits for the page', async () => {
    const { choose, next } = await begin(1);
    await choose(NAS);
    expect(await next()).toEqual([2]);
    expect(await next()).toEqual([1207]);
  });
  it('refuses a finished surah and bad input', async () => {
    const { choose, next } = await begin();
    await choose(NAS); await next(); await next();
    for (const f of [NAS, { kind: 'surah', number: 112 }, { kind: 'surah', number: 115 }, { kind: 'juz', number: 31 }, { kind: 'x', number: 1 }, 'a', { ...MULK, x: 1 }]) {
      expect((await choose(f)).body).toEqual({ error: 'bad_request' });
    }
  });
  it('survives an excuse and a missed day', async () => {
    const { w, u, choose, next } = await begin();
    await choose(MULK); await next();
    let day = (await u.me()).today!.day;
    for (const wird of ['repeat', 'rabt', 'review']) await u.post('/api/done', { day, wird });
    expect((await u.post('/api/excuse', { day, reason: 'سفر' })).status).toBe(200);
    await u.post('/api/complete', { day });
    w.now = bounds(day).fajr + 1;
    expect((await u.me()).today!.hifz).toEqual([1123, 1124]);
    day = (await u.me()).today!.day;
    w.now = bounds(day).dhuhr + 1;
    expect((await u.me()).today).toMatchObject({ isRepeat: true, hifz: [1123, 1124] });
    expect((await u.me()).focus).toMatchObject({ current: MULK, canChange: true });
  });
});

describe('day rule', () => {
  it.each([
    ['before fajr', bounds(D).fajr - 1, 'done'],
    ['at fajr', bounds(D).fajr, 'caught_up'],
    ['just before dhuhr', bounds(D).dhuhr - 1, 'caught_up'],
  ])('complete %s decides the verdict', async (_n, at, verdict) => {
    const { w, u } = await started();
    await u.doAll();
    w.now = at;
    const r = await u.post('/api/complete', { day: D });
    expect(r.status).toBe(200);
    expect(verdicts(w)[D]).toBe(verdict);
  });

  it.each([['at dhuhr', bounds(D).dhuhr], ['after dhuhr', bounds(D).dhuhr + 1]])('complete %s is too late even if all is done', async (_n, at) => {
    const { w, u } = await started();
    await u.doAll();
    w.now = at;
    expect((await u.post('/api/complete', { day: D })).body).toEqual({ error: 'closed' });
    const me = await u.me();
    expect(me.misses).toEqual([D]);
    expect(me.chancesLeft).toBe(3);
    expect(me.today).toMatchObject({ day: after(1), isRepeat: true });
  });

  it('a finished but unpressed day is not complete until complete is pressed', async () => {
    const { w, u } = await started();
    await u.doAll();
    expect((await u.me()).today).toMatchObject({ verdict: 'open', canComplete: true });
    w.now = bounds(D).fajr;
    expect((await u.me()).today).toMatchObject({ day: D, verdict: 'grace', isGrace: true });
  });

  it('grace hides the new day until complete, which opens it in the same reply', async () => {
    const { w, u } = await started();
    w.now = bounds(D).fajr + HOUR;
    expect((await u.me()).today).toMatchObject({ day: D, isGrace: true });
    expect((await u.post('/api/done', { day: after(1), wird: 'hifz' })).body).toEqual({ error: 'closed' });
    const r = await u.finish();
    expect(r.body.today).toMatchObject({ day: after(1), verdict: 'open', dhuhr: bounds(after(1)).dhuhr, hifz: [3, 4] });
    // Memorized this morning, i.e. on D+1: its repeat waits for D+2.
    expect(r.body.today.repeat).toEqual([]);
    expect(w.sql('SELECT unit, on_day FROM memorized WHERE unit < 3')).toEqual([{ unit: 1, on_day: after(1) }, { unit: 2, on_day: after(1) }]);
    expect(verdicts(w)[D]).toBe('caught_up');
  });

  it('a completed day shows until the next fajr, then yesterday is repeated', async () => {
    const { w, u } = await started();
    const r = await goodDay(w, u);
    expect(r.body.today).toMatchObject({ day: D, verdict: 'done', canComplete: false, canExcuse: false });
    w.now = bounds(D).fajr - 1;
    expect((await u.me()).today!.day).toBe(D);
    w.now = bounds(D).fajr;
    expect((await u.me()).today).toMatchObject({ day: after(1), repeat: [1, 2], rabt: [], hifz: [3, 4] });
  });

  it('refuses complete while something is missing, without closing the day', async () => {
    const { w, u } = await started();
    await u.post('/api/done', { day: D, wird: 'review' });
    expect((await u.post('/api/complete', { day: D })).body).toEqual({ error: 'not_complete' });
    expect(verdicts(w)[D]).toBeNull();
  });

  it('an excuse covers hifz only, at any time, and does not close the day', async () => {
    const { w, u } = await started();
    const r = await u.post('/api/excuse', { day: D, reason: 'سفر' });
    expect(r.body.today).toMatchObject({ day: D, verdict: 'open', canComplete: false, canExcuse: false, excuseAt: w.now });
    expect((await u.post('/api/complete', { day: D })).body).toEqual({ error: 'not_complete' });
    await u.doAll(false);
    expect((await u.me()).today!.canComplete).toBe(true);
    expect((await u.post('/api/excuse', { day: D, reason: 'سفر' })).status).toBe(200); // pressed twice: one mark
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'excused'`)[0].n).toBe(1);
    w.now = bounds(D).dhuhr - 1;
    const c = await u.post('/api/complete', { day: D });
    expect(verdicts(w)[D]).toBe('excused');
    expect(c.body.today).toMatchObject({ day: after(1), hifz: [1, 2], isRepeat: false });
    // Completed between fajr and dhuhr: shown as «بعذر + استدراك»; the stored verdict is unchanged.
    expect((await u.get('/api/log')).body.days[0]).toMatchObject({ day: D, verdict: 'excused', lateExcuse: true });
  });

  it('an excuse needs a written reason, kept in the log', async () => {
    const { w, u } = await started();
    for (const reason of ['', '   ', 5, null, 'x'.repeat(301)]) expect((await u.post('/api/excuse', { day: D, reason })).body).toEqual({ error: 'bad_request' });
    expect((await u.post('/api/excuse', { day: D })).body).toEqual({ error: 'bad_request' });
    expect((await u.post('/api/excuse', { day: D, reason: '  مرض <b>شديد</b>\n اليوم ' })).status).toBe(200);
    await u.doAll(false);
    await u.post('/api/complete', { day: D });
    expect((await u.get('/api/log')).body.days[0]).toMatchObject({ verdict: 'excused', excuseReason: 'مرض <b>شديد</b> اليوم', lateExcuse: false });
    expect((await u.get('/api/export')).body.days[0].excuseReason).toBe('مرض <b>شديد</b> اليوم');
    void w;
  });
  it('an excuse is refused once hifz is recorded', async () => {
    const { u } = await started();
    await u.post('/api/done', { day: D, wird: 'hifz' });
    expect((await u.post('/api/excuse', { day: D, reason: 'سفر' })).body).toEqual({ error: 'excuse_not_allowed' });
  });

  it('an excuse without pressing complete is still a miss', async () => {
    const { w, u } = await started();
    await u.doAll(false);
    await u.post('/api/excuse', { day: D, reason: 'سفر' });
    w.now = bounds(D).dhuhr;
    await u.me();
    expect(verdicts(w)[D]).toBe('missed');
  });

  it('a miss repeats everything except hifz really memorized, then resumes', async () => {
    const { w, u } = await started();
    await goodDay(w, u);
    w.now = bounds(D).fajr + HOUR;
    const first = (await u.me()).today!;
    await u.post('/api/done', { day: after(1), wird: 'hifz' });
    await u.post('/api/done', { day: after(1), wird: 'repeat' });
    w.now = bounds(after(1)).dhuhr;
    const again = (await u.me()).today!;
    expect(again).toMatchObject({ day: after(2), isRepeat: true, repeat: first.repeat, rabt: first.rabt, review: first.review, hifz: [], doneAt: {} });
    expect((await u.me()).memorizedUnits).toBe(46);
    await goodDay(w, u);
    w.now = bounds(after(2)).fajr;
    // The repeat of 3 and 4 comes only now, and the review cycle did not skip a part.
    expect((await u.me()).today).toMatchObject({ day: after(3), isRepeat: false, repeat: [3, 4], rabt: [1, 2], hifz: [5, 6] });
  });

  it('marking done twice keeps the first time and memorizes once', async () => {
    const { w, u } = await started();
    const at = w.now;
    await u.post('/api/done', { day: D, wird: 'hifz' });
    w.now += HOUR;
    const r = await u.post('/api/done', { day: D, wird: 'hifz' });
    expect(r.body.today.doneAt.hifz).toBe(at);
    expect(r.body.memorizedUnits).toBe(44);
    expect(w.sql(`SELECT pending_repeat FROM plan_state`)[0].pending_repeat).toBe('[1,2]');
  });

  it('refuses a wird that the day does not have', async () => {
    const { u } = await started();
    expect((await u.post('/api/done', { day: D, wird: 'rabt' })).body).toEqual({ error: 'bad_request' });
  });

  it('works across a daylight saving change', async () => {
    // Cairo moves its clocks on the last Friday of April.
    const w = new World('2027-04-28T12:00:00Z'), u = await w.user('a');
    await u.setup(CONFIG, []);
    for (let i = 0; i < 5; i++) {
      const me = await u.me();
      expect(me.today!.day).toBe(addDays('2027-04-28', i));
      await goodDay(w, u);
      w.now = me.today!.fajr;
    }
    expect((await u.me()).misses).toEqual([]);
  });
});

describe('absence and suspension', () => {
  it('four absent days are four misses', async () => {
    const { w, u } = await started();
    w.now = bounds(after(3)).dhuhr;
    const me = await u.me();
    expect(me).toMatchObject({ state: 'active', chancesLeft: 0, misses: [D, after(1), after(2), after(3)] });
    expect(me.today).toMatchObject({ day: after(4), isRepeat: true, hifz: [1, 2] });
  });

  it('six absent days: the fifth miss suspends and the sixth day is suspended', async () => {
    const { w, u } = await started();
    w.now = bounds(after(5)).dhuhr;
    const me = await u.me();
    expect(me).toMatchObject({ state: 'suspended', suspendedSince: after(4), chancesLeft: 0, today: null });
    expect(me.pledge!.version).toBe(2);
    expect(verdicts(w)).toEqual({
      [D]: 'missed', [after(1)]: 'missed', [after(2)]: 'missed', [after(3)]: 'missed', [after(4)]: 'missed', [after(5)]: 'suspended',
    });
    expect(w.sql(`SELECT day FROM events WHERE kind = 'suspension_started'`)).toEqual([{ day: after(4) }]);
    const rows = w.sql('SELECT assignment FROM days');
    expect(new Set(rows.map((r) => r.assignment)).size).toBe(1); // the same wird waits
  });

  it('settling is the same by request or by cron, day by day or all at once', async () => {
    const runs = [];
    for (const how of ['request', 'cron', 'daily']) {
      const { w, u } = await started();
      if (how === 'daily') for (let i = 0; i < 9; i++) { w.now = bounds(after(i)).dhuhr + i * HOUR; await (i % 2 ? w.cron() : u.me()); }
      w.now = bounds(after(9)).dhuhr;
      if (how === 'cron') await w.cron(); else await u.me();
      runs.push(w.sql('SELECT day, verdict, is_repeat, assignment, start_at FROM days ORDER BY day'));
    }
    expect(runs[0]).toHaveLength(10);
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[2]).toEqual(runs[0]);
  });

  it('the count starts again in a new Hijri month, but a suspension does not lift', async () => {
    const { w, u } = await started();
    const first = [...Array(12)].map((_, i) => i).find((i) => hijriMonth(after(i)) !== hijriMonth(D))!;
    for (let i = 0; i < first - 3; i++) { await goodDay(w, u); w.now = bounds(after(i)).fajr + 1; }
    w.now = bounds(after(first + 3)).dhuhr; // three misses before the month began and four after
    expect(await u.me()).toMatchObject({ state: 'active', chancesLeft: 0, misses: [0, 1, 2, 3].map((i) => after(first + i)) });
    expect(w.sql(`SELECT count(*) AS n FROM days WHERE verdict = 'missed'`)[0].n).toBe(7);
    w.now = bounds(after(first + 4)).dhuhr;
    expect(await u.me()).toMatchObject({ state: 'suspended', suspendedSince: after(first + 4) });

    const other = await started();
    other.w.now = bounds(after(45)).dhuhr;
    expect(await (await other.w.login('a')).me()).toMatchObject({ state: 'suspended', suspendedSince: after(4) });
  });

  it('a suspended user can read, export and pledge, and nothing else', async () => {
    const { w, u } = await started();
    w.now = bounds(after(5)).dhuhr;
    const day = after(6);
    for (const [path, body] of [['done', { day, wird: 'hifz' }], ['excuse', { day, reason: 'سفر' }], ['complete', { day }], ['config', CONFIG], ['setup', { config: CONFIG, prior: [] }]] as const) {
      expect([path, (await u.post(`/api/${path}`, body)).body]).toEqual([path, { error: 'suspended' }]);
    }
    for (const path of ['/api/me', '/api/log', '/api/export']) expect((await u.get(path)).status).toBe(200);
    expect((await u.post('/api/pledge', { version: 9 })).body).toEqual({ error: 'conflict' });
    expect((await u.post('/api/pledge', { version: 2 })).body.state).toBe('awaiting_approval');
    expect((await u.post('/api/pledge', { version: 2 })).body.state).toBe('awaiting_approval');
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'pledged'`)[0].n).toBe(1);
    // Waiting opens nothing, however long.
    w.now = bounds(after(8)).dhuhr;
    expect(await u.me()).toMatchObject({ state: 'awaiting_approval', today: null });
    expect((await u.post('/api/complete', { day })).body).toEqual({ error: 'suspended' });
  });

  it('after approval the waiting wird opens, with two chances', async () => {
    const { w, u, me: first } = await started();
    w.now = bounds(after(5)).dhuhr;
    await u.post('/api/pledge', { version: 2 });
    const today = after(6);
    w.adminEvent(u.id, 'reopened', today);
    const me = await u.me();
    expect(me).toMatchObject({ state: 'active', chancesLeft: 2, misses: [], pledge: null });
    expect(me.today).toMatchObject({ day: today, isRepeat: true, review: first.today!.review, hifz: [1, 2] });
  });

  it('third miss after a pledge in the same month suspends, and the old pledge does not count', async () => {
    const w = new World('2026-12-11T12:00:00Z'), u = await w.user('a');
    const d = '2026-12-11';
    await u.setup(CONFIG, []);
    w.now = bounds(addDays(d, 4)).dhuhr;
    expect((await u.me()).suspendedSince).toBe(addDays(d, 4));
    await u.post('/api/pledge', { version: 2 });
    w.adminEvent(u.id, 'reopened', addDays(d, 5));
    w.now = bounds(addDays(d, 6)).dhuhr;
    expect(await u.me()).toMatchObject({ state: 'active', chancesLeft: 0, misses: [addDays(d, 5), addDays(d, 6)] });
    w.now = bounds(addDays(d, 7)).dhuhr;
    expect(await u.me()).toMatchObject({ state: 'suspended', suspendedSince: addDays(d, 7) });
  });

  it('days suspended before a late approval are all logged, and the approval day opens', async () => {
    const { w, u } = await started();
    w.now = bounds(after(4)).dhuhr;
    await u.me();
    w.now = bounds(after(8)).start + HOUR;
    w.adminEvent(u.id, 'reopened', after(8));
    const me = await u.me();
    expect(me.today).toMatchObject({ day: after(8), isRepeat: true });
    expect(verdicts(w)).toMatchObject({ [after(5)]: 'suspended', [after(6)]: 'suspended', [after(7)]: 'suspended', [after(8)]: null });
  });

  it('an admin suspension closes the open day as suspended, without a miss, and its wird waits', async () => {
    const { w, u, me } = await started();
    await u.post('/api/done', { day: D, wird: 'review' });
    w.adminEvent(u.id, 'suspended', D);
    expect(await u.me()).toMatchObject({ state: 'suspended', misses: [], today: null });
    expect(verdicts(w)[D]).toBe('suspended');
    w.now = bounds(after(2)).start + HOUR;
    w.adminEvent(u.id, 'reopened', after(2));
    expect((await u.me()).today).toMatchObject({ day: after(2), isRepeat: true, review: me.today!.review, doneAt: {} });
  });

  it('a suspension that begins between days does not lose the fresh wird', async () => {
    const { w, u } = await started();
    await goodDay(w, u);
    w.adminEvent(u.id, 'suspended', after(1));
    w.now = bounds(after(3)).start + HOUR;
    w.adminEvent(u.id, 'reopened', after(3));
    expect((await u.me()).today).toMatchObject({ day: after(3), isRepeat: false, repeat: [1, 2], hifz: [3, 4] });
  });

  it('a cancelled miss is not counted and stays in the log', async () => {
    const { w, u } = await started();
    w.now = bounds(after(4)).dhuhr;
    expect((await u.me()).state).toBe('suspended');
    w.adminEvent(u.id, 'miss_cancelled', after(1));
    const me = await u.me();
    expect(me).toMatchObject({ state: 'active', chancesLeft: 0 });
    const log = (await u.get('/api/log')).body;
    expect(log.days.find((x: any) => x.day === after(1))).toMatchObject({ verdict: 'missed', cancelledMiss: true });
  });

  it('a very long absence is settled in bounded pieces', async () => {
    const { w } = await started();
    w.now = bounds(after(200)).start + HOUR;
    const u = await w.login('a');
    const counts: number[] = [];
    for (let i = 0; i < 5; i++) {
      expect((await u.me()).state).toBe('suspended');
      counts.push(w.sql('SELECT count(*) AS n FROM days')[0].n);
    }
    expect(counts).toEqual([121, 181, 200, 200, 200]); // the login's own /api/me settled the first 61
  });
});

describe('config', () => {
  it('the city waits for a later program day, and open bounds do not move; the amount reaches the open day', async () => {
    const { w, u, me } = await started();
    const r = await u.post('/api/config', { ...CONFIG, cityId: 'rabat', method: 'MuslimWorldLeague', dailyUnits: 4 });
    expect(r.body.today).toMatchObject({ fajr: me.today!.fajr, dhuhr: me.today!.dhuhr, hifz: [1, 2, 3, 4] });
    expect(r.body.config.cityId).toBe('rabat');
    w.now = bounds(D).dhuhr; // Cairo's dhuhr still decides D
    const next = (await u.me());
    expect(next.misses).toEqual([D]);
    const rabat = placeOf({ ...CONFIG, cityId: 'rabat', method: 'MuslimWorldLeague' } as Config);
    expect(next.today).toMatchObject({ day: after(1), dhuhr: boundsOf(after(1), rabat).dhuhr });
  });

  it('the amount changes the open day at once, up and down, at most five times a day', async () => {
    const { w, u } = await started();
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 6 })).body.today.hifz).toEqual([1, 2, 3, 4, 5, 6]);
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 2 })).body.today.hifz).toEqual([1, 2]);
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 8 })).body.today.hifz).toHaveLength(8);
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 4 })).body.today.hifz).toHaveLength(4);
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 12 })).body.today.hifz).toHaveLength(12);
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 2 })).body).toEqual({ error: 'amount_limit' });
    expect(JSON.parse(w.sql(`SELECT assignment FROM days WHERE day = '${D}'`)[0].assignment).hifz).toHaveLength(12);
    // The database lets only the open day's hifz change, never its other lists.
    expect(() => w.sql(`UPDATE days SET assignment = json_set(assignment, '$.rabt', json('[1]')) WHERE day = '${D}'`)).toThrow(/day_fixed/);
    for (const dailyUnits of [3, 5, 14, '2']) expect((await u.post('/api/config', { ...CONFIG, dailyUnits })).body).toEqual({ error: 'bad_request' });
    // The next program day allows three more.
    await goodDay(w, u);
    w.now = bounds(after(1)).start + 1;
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 2 })).body.today).toMatchObject({ day: after(1), hifz: [13, 14] });
  });

  it('an excused or completed day keeps its hifz; the amount starts the next day', async () => {
    const { w, u } = await started();
    await u.post('/api/excuse', { day: D, reason: 'سفر' });
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 6 })).body.today.hifz).toEqual([1, 2]);
    await u.doAll(false);
    await u.post('/api/complete', { day: D });
    w.now = bounds(after(1)).start + 1;
    expect((await u.me()).today).toMatchObject({ day: after(1), hifz: [1, 2, 3, 4, 5, 6] });
    await u.doAll();
    await u.post('/api/complete', { day: after(1) });
    expect((await u.post('/api/config', { ...CONFIG, dailyUnits: 2 })).body.today).toMatchObject({ day: after(1), hifz: [1, 2, 3, 4, 5, 6] });
  });

  it('during grace the change waits for the day after the hidden one', async () => {
    const { w, u } = await started();
    w.now = bounds(D).fajr + 1;
    await u.post('/api/config', { ...CONFIG, dailyUnits: 4 });
    expect(w.sql('SELECT effective_day FROM configs ORDER BY 1').map((r) => r.effective_day)).toEqual([D, after(2)]);
    const r = await u.finish();
    expect(r.body.today.hifz).toHaveLength(2);
  });

  it('allows one city change in seven days, and other changes any day', async () => {
    const { w, u } = await started();
    expect((await u.post('/api/config', { ...CONFIG, cityId: 'tanta' })).status).toBe(200);
    expect((await u.post('/api/config', { ...CONFIG, cityId: 'cairo' })).body).toEqual({ error: 'conflict' });
    expect((await u.post('/api/config', { ...CONFIG, cityId: 'tanta', fajrAdjust: 30 })).status).toBe(200);
    const changed = w.now;
    for (let i = 0; i < 6; i++) { await goodDay(w, u); w.now = (await u.me()).today!.fajr + HOUR; await u.me(); }
    await goodDay(w, u);
    w.now = changed + 7 * 24 * HOUR - 1;
    expect((await u.post('/api/config', { ...CONFIG, cityId: 'cairo' })).body).toEqual({ error: 'conflict' });
    w.now += 1;
    expect((await u.post('/api/config', { ...CONFIG, cityId: 'cairo' })).status).toBe(200);
  });

  it('switching cities every week never extends an open deadline', async () => {
    const { w, u } = await started();
    const before = (await u.me()).today!.dhuhr;
    await u.post('/api/config', { ...CONFIG, cityId: 'losangeles', method: 'NorthAmerica' });
    expect((await u.me()).today!.dhuhr).toBe(before);
    w.now = before;
    expect((await u.me()).misses).toEqual([D]);
  });

  it.each([
    ['unknown city', { cityId: 'x' }], ['inherited name', { cityId: '__proto__' }], ['method', { method: 'constructor' }],
    ['adjustment', { fajrAdjust: 31 }], ['fraction', { dhuhrAdjust: 1.5 }], ['units', { dailyUnits: 3 }], ['text number', { fajrAdjust: '1' }],
    ['old focus field', { focus: null }], ['extra field', { userId: 'x' }],
  ])('refuses a bad %s', async (_n, patch) => {
    const { u } = await started();
    expect((await u.post('/api/config', { ...CONFIG, ...patch })).body).toEqual({ error: 'bad_request' });
  });

  it.each([
    [[{ fromPage: 5, toPage: 4 }]], [[{ fromPage: 0, toPage: 4 }]], [[{ fromPage: 1, toPage: 605 }]], [[{ fromPage: 1, toPage: 2, x: 1 }]], ['x'], [null],
    [Array(201).fill({ fromPage: 1, toPage: 1 })],
  ])('refuses bad prior ranges %#', async (prior) => {
    const w = new World(), u = await w.user('a');
    expect((await u.post('/api/setup', { config: CONFIG, prior })).body).toEqual({ error: 'bad_request' });
    expect((await u.me()).state).toBe('setup');
  });
});

describe('concurrency', () => {
  it('two devices pressing complete together: one result', async () => {
    const { w, u } = await started();
    await u.doAll();
    const rs = await Promise.all([u.post('/api/complete', { day: D }), u.post('/api/complete', { day: D })]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 409)!.body).toEqual({ error: 'closed' });
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'completed'`)[0].n).toBe(1);
  });

  it('a replay and a concurrent double click with one key get the same first reply', async () => {
    const { w, u } = await started();
    await u.doAll();
    const key = crypto.randomUUID();
    const [a, b] = await Promise.all([1, 2].map(() => u.post('/api/complete', { day: D }, { key })));
    expect([a!.status, b!.status]).toEqual([200, 200]);
    expect(b!.body).toEqual(a!.body);
    w.now = bounds(after(3)).dhuhr;
    const late = await u.post('/api/complete', { day: D }, { key });
    expect(late.body).toEqual(a!.body);
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'completed'`)[0].n).toBe(1);
  });

  it('a lost reply is safe to retry after the day has closed', async () => {
    const { w, u } = await started();
    await u.doAll();
    w.now = bounds(D).dhuhr - 1;
    const key = crypto.randomUUID();
    await u.post('/api/complete', { day: D }, { key }); // reply lost
    w.now = bounds(D).dhuhr + HOUR;
    expect((await u.post('/api/complete', { day: D }, { key })).status).toBe(200);
    expect(verdicts(w)[D]).toBe('caught_up');
  });

  it('a key cannot be reused for another request, and a refusal costs no write', async () => {
    const { u } = await started();
    const key = crypto.randomUUID();
    const { w } = { w: u.world };
    const before = w.sql('SELECT * FROM idempotency');
    expect((await u.post('/api/complete', { day: D }, { key })).body).toEqual({ error: 'not_complete' });
    expect(w.sql('SELECT * FROM idempotency')).toEqual(before);
    await u.doAll();
    expect((await u.post('/api/complete', { day: D }, { key })).status).toBe(200);
    expect((await u.post('/api/complete', { day: D }, { key })).status).toBe(200);
    expect((await u.post('/api/excuse', { day: D, reason: 'سفر' }, { key })).body).toEqual({ error: 'conflict' });
  });

  it('at dhuhr, the cron coming first makes a pending complete fail', async () => {
    const { w, u } = await started();
    await u.doAll();
    w.now = bounds(D).dhuhr - 1;
    let once = true;
    w.db.beforeBatch = async (isWrite) => {
      if (!isWrite || !once) return;
      once = false;
      w.now = bounds(D).dhuhr;
      await w.cron();
    };
    const r = await u.post('/api/complete', { day: D });
    expect(r.body).toEqual({ error: 'closed' });
    expect(verdicts(w)).toMatchObject({ [D]: 'missed' });
    expect(w.sql(`SELECT kind FROM events WHERE kind IN ('completed', 'missed')`)).toEqual([{ kind: 'missed' }]);
  });

  it('at dhuhr, a complete coming first makes the cron abort', async () => {
    const { w, u } = await started();
    await u.doAll();
    let once = true;
    w.now = bounds(D).dhuhr;
    w.db.beforeBatch = async (isWrite) => {
      if (!isWrite || !once) return;
      once = false;
      w.now = bounds(D).dhuhr - 1; // a request that read its clock just before dhuhr
      expect((await u.post('/api/complete', { day: D })).status).toBe(200);
      w.now = bounds(D).dhuhr;
    };
    await w.cron();
    expect(verdicts(w)[D]).toBe('caught_up');
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'missed'`)[0].n).toBe(0);
  });

  it('many concurrent requests settle an absence exactly once', async () => {
    const { w, u } = await started();
    w.now = bounds(after(5)).dhuhr;
    await Promise.all([...Array(6)].map((_, i) => (i % 2 ? w.cron() : u.me())));
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'missed'`)[0].n).toBe(5);
    expect(w.sql('SELECT count(*) AS n FROM days')[0].n).toBe(6);
    const version = w.sql('SELECT version FROM plan_state')[0].version;
    await u.me(); await w.cron();
    expect(w.sql('SELECT version FROM plan_state')[0].version).toBe(version);
  });

  it('concurrent done of different wirds are both kept', async () => {
    const { u } = await started();
    const rs = await Promise.all([u.post('/api/done', { day: D, wird: 'hifz' }), u.post('/api/done', { day: D, wird: 'review' })]);
    expect(rs.map((r) => r.status)).toEqual([200, 200]);
    expect(Object.keys((await u.me()).today!.doneAt).sort()).toEqual(['hifz', 'review']);
    expect((await u.me()).memorizedUnits).toBe(44);
  });

  it('concurrent setup happens once', async () => {
    const w = new World(), u = await w.user('a');
    const rs = await Promise.all([1, 2].map((p) => u.post('/api/setup', { config: CONFIG, prior: [{ fromPage: p, toPage: p }] })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await u.me()).memorizedUnits).toBe(2);
  });

  it('a stale version truly aborts the whole batch', async () => {
    const { w, u } = await started();
    const stale = (await UserState.load(w.env.DB, u.id, ''))!, fresh = (await UserState.load(w.env.DB, u.id, ''))!;
    await fresh.done(D, 'review', w.now);
    await fresh.commit();
    await stale.done(D, 'hifz', w.now);
    const snapshot = () => ['plan_state', 'days', 'events', 'memorized', 'idempotency'].map((t) => w.sql(`SELECT * FROM ${t}`));
    const before = snapshot();
    await expect(stale.commit({ key: 'k', hash: 'h', status: 200, response: '{}', at: w.now })).rejects.toThrow(/stale_version/);
    expect(snapshot()).toEqual(before);
    // And a guard on an account that no longer exists aborts too.
    expect(() => w.sql(`INSERT INTO version_guard VALUES ('nobody', 0)`)).toThrow(/stale_version/);
  });

  it('an error while writing keeps nothing and is not reported as success', async () => {
    const { w, u } = await started();
    const before = w.sql('SELECT * FROM days');
    w.db.beforeBatch = async (isWrite) => { if (isWrite) throw new Error('quota exceeded'); };
    const r = await u.post('/api/done', { day: D, wird: 'hifz' });
    expect([r.status, r.body]).toEqual([500, { error: 'server' }]);
    w.db.beforeBatch = null;
    expect(w.sql('SELECT * FROM days')).toEqual(before);
  });
});

describe('cron', () => {
  it('settles users in turn, a few per run, and one broken user does not block the rest', async () => {
    const w = new World();
    const users = [];
    for (const n of ['a', 'b', 'c', 'd', 'e']) { const u = await w.user(n); await u.setup(); users.push(u); }
    w.db.sqlite.prepare('UPDATE configs SET config = ? WHERE user_id = ?').run('{"cityId":"gone"}', users[0]!.id);
    w.now = bounds(D).dhuhr;
    await w.cron(); await w.cron(); await w.cron();
    expect(w.sql(`SELECT count(*) AS n FROM days WHERE verdict = 'missed'`)[0].n).toBeGreaterThanOrEqual(4);
  });

  it('stays within the free query limit of one invocation', async () => {
    const w = new World();
    for (const n of ['a', 'b', 'c', 'd']) { const u = await w.user(n); await u.setup(); await u.finish(); }
    w.now = bounds(after(6)).dhuhr;
    w.db.statements = 0;
    await w.cron();
    expect(w.db.statements).toBeLessThanOrEqual(50);
  });

  it('does not settle a revoked user, and forgets expired sessions', async () => {
    const { w, u } = await started();
    w.revoke('a@x.test');
    w.now = bounds(after(40)).dhuhr;
    await w.cron();
    expect(verdicts(w)).toEqual({ [D]: null });
    expect(w.sql('SELECT * FROM sessions')).toEqual([]);
    expect((await u.get('/api/me')).status).toBe(401);
  });
});

describe('log and export', () => {
  it('pages through every closed day, newest first', async () => {
    const { w } = await started();
    w.now = bounds(after(50)).start + HOUR;
    const u = await w.login('a');
    const seen: string[] = [];
    let next: string | null = null;
    do {
      const r: any = (await u.get(`/api/log${next ? `?before=${next}` : ''}`)).body;
      seen.push(...r.days.map((d: any) => d.day));
      next = r.next;
    } while (next);
    expect(seen).toEqual([...Array(50)].map((_, i) => after(49 - i)));
    const first = (await u.get('/api/log')).body.days[0];
    expect(Object.keys(first).sort()).toEqual(['cancelledMiss', 'completedAt', 'day', 'doneAt', 'excuseAt', 'excuseReason', 'hifz', 'hifzKinds', 'hifzTarget', 'isRepeat', 'lateExcuse', 'rabt', 'readingExcuseReason', 'readingExtra', 'readingRequired', 'repeat', 'reportedAt', 'review', 'verdict']);
  });

  it('exports everything, across pages', async () => {
    const { w } = await started([{ fromPage: 1, toPage: 604 }]);
    w.now = bounds(after(350)).start + HOUR;
    const u = await w.login('a');
    for (let i = 0; i < 6; i++) await u.me();
    const r = await u.get('/api/export');
    expect(r.headers.get('Content-Disposition')).toContain('attachment');
    expect(r.body).toMatchObject({ name: '', email: 'a@x.test' });
    expect(r.body.memorized).toHaveLength(1208);
    expect(r.body.days).toHaveLength(350);
    expect(r.body.days[0]).toMatchObject({ day: D, verdict: 'missed', assignment: { hifz: [] } });
    expect(r.body.events.length).toBe(w.sql('SELECT * FROM events').length);
    expect(r.body.sessions).toHaveLength(w.sql('SELECT * FROM sessions').length);
    for (const x of w.sql('SELECT token_hash FROM sessions')) expect(JSON.stringify(r.body)).not.toContain(x.token_hash);
  });
});
