import { describe, expect, it } from 'vitest';
import { boundsOf } from '../src/domain/clock';
import { addDays } from '../src/domain/dates';
import type { Config } from '../src/shared/api';
import { placeOf } from './state';
import { CONFIG, World } from './testing/harness';

const D = '2026-12-02', place = placeOf(CONFIG as Config);
const bounds = (day: string) => boundsOf(day, place);

/** A student whose review today is pages 100-103, far from the first quarters. */
async function student(daily = 2, min = 1) {
  const w = new World(), u = await w.user('a');
  await u.setup(CONFIG, [{ fromPage: 100, toPage: 120 }]);
  if (daily) expect((await u.post('/api/reading', { daily, min })).status).toBe(200);
  const today = async () => (await u.me()).today!;
  const read = async (extra?: number) => u.post('/api/done', { day: D, wird: 'reading', ...(extra === undefined ? {} : { extra }) });
  return { w, u, today, read };
}

describe('the reading wird', () => {
  it('is off until the student turns it on', async () => {
    const { u } = await student(0);
    const me = await u.me();
    expect(me.reading).toEqual({ daily: 0, min: 1, next: 1 });
    expect(me.today!.reading).toBeUndefined();
  });

  it('reaches the open day at once, and the day is not complete without it', async () => {
    const { u, today, read } = await student(2);
    expect((await today()).reading).toEqual([1, 2]);
    await u.doAll();
    expect((await u.post('/api/complete', { day: D })).body).toEqual({ error: 'not_complete' });
    expect((await read()).status).toBe(200);
    expect((await u.post('/api/complete', { day: D })).status).toBe(200);
    expect((await u.me()).reading!.next).toBe(3);
  });

  it('extra pages move the next reading on', async () => {
    const { u, read } = await student(2);
    await read(2);
    expect((await u.me()).reading!.next).toBe(5);
    expect((await u.me()).today!.readingExtra).toBe(2);
  });

  it('is checked: the minimum is 1 up to the normal amount, at most 604', async () => {
    const { u } = await student(0);
    for (const body of [{ daily: 2, min: 3 }, { daily: 605, min: 1 }, { daily: 2, min: 0 }, { daily: 1.5, min: 1 }]) {
      expect((await u.post('/api/reading', body)).status).toBe(400);
    }
    expect((await u.post('/api/done', { day: D, wird: 'rabt', extra: 1 })).status).toBe(400);
  });

  it('a reading excuse needs a reason and leaves the minimum only', async () => {
    const { u, today, read } = await student(4, 1);
    expect((await today()).canReadingExcuse).toBe(true);
    expect((await u.post('/api/reading-excuse', { day: D, reason: '' })).status).toBe(400);
    expect((await u.post('/api/reading-excuse', { day: D, reason: 'تعب' })).status).toBe(200);
    expect(await today()).toMatchObject({ readingRequired: 1, readingExcuseReason: 'تعب', canReadingExcuse: false });
    await read();
    expect((await u.me()).reading!.next).toBe(2);
    expect((await u.me()).chancesLeft).toBe(4);
  });

  it('no reading excuse once the reading is marked, or when the minimum leaves nothing less', async () => {
    const a = await student(4);
    await a.read();
    expect((await a.u.post('/api/reading-excuse', { day: D, reason: 'تعب' })).body).toEqual({ error: 'excuse_not_allowed' });
    const b = await student(1);
    expect((await b.today()).canReadingExcuse).toBe(false);
  });

  it('on a missed day, read reading goes on and unread reading comes again', async () => {
    const a = await student(2);
    await a.read();
    a.w.now = bounds(D).dhuhr + 1;
    expect((await a.u.me()).today!.reading).toEqual([3, 4]);

    const b = await student(2);
    b.w.now = bounds(D).dhuhr + 1;
    const t = (await b.u.me()).today!;
    expect(t).toMatchObject({ day: addDays(D, 1), isRepeat: true });
    expect(t.reading).toEqual([1, 2]);
  });

  it('turning it off takes the untouched reading off the open day', async () => {
    const { u, today } = await student(2);
    expect((await u.post('/api/reading', { daily: 0, min: 1 })).status).toBe(200);
    expect((await today()).reading).toBeUndefined();
  });

  it('an open day kept in quarters by the first version gets its pages', async () => {
    const { w, today } = await student(1);
    w.sql(`UPDATE days SET assignment = json_set(assignment, '$.reading', json('[{"quarter":1,"skip":[4,5]}]'))`);
    expect((await today()).reading).toEqual([1]);
  });

  it('more extra pages after recording, even after complete, until the next day opens; only up', async () => {
    const { u, w, read } = await student(2);
    const more = (extra: number) => u.post('/api/reading-extra', { day: D, extra });
    expect((await more(1)).body).toEqual({ error: 'closed' });
    await read(1);
    expect((await more(1)).status).toBe(400);
    await u.doAll();
    expect((await u.post('/api/complete', { day: D })).status).toBe(200);
    expect((await more(3)).status).toBe(200);
    expect((await u.me()).reading!.next).toBe(6);
    expect(w.sql(`SELECT reading_extra FROM days WHERE day = '${D}'`)[0]!.reading_extra).toBe(3);
    w.now = bounds(addDays(D, 1)).start + 1;
    expect((await more(4)).body).toEqual({ error: 'closed' });
  });

  it('undo takes back reading that complete itself marked', async () => {
    const { u, w } = await student(2);
    await u.doAll(false);
    expect((await u.post('/api/finish', { day: D, hifz: true, target: 40 })).status).toBe(200);
    expect((await u.me()).reading!.next).toBe(3);
    w.now += 1000;
    expect((await u.post('/api/undo', { day: D })).status).toBe(200);
    expect((await u.me()).reading!.next).toBe(1);
  });
});
