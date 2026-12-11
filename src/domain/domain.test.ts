import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boundsOf, hijriMonth, programDay, type Place } from './clock';
import { addDays, daysBetween } from './dates';
import { standing, type StandingEvent } from './standing';
import { focusPages, JUZ_START, SURAHS, surahsOn, type Focus } from './quran';
import { canComplete, canExcuse, judge, lateExcuse, type Progress } from './verdict';
import {
  freshAssignment, memorize, nextHifz, pageOf, repeatAssignment, splitEvenly, tahzib, UNITS,
  type Plan, type Unit,
} from './wird';

const makkah: Place = {
  latitude: 21.4225, longitude: 39.8262, timeZone: 'Asia/Riyadh', method: 'UmmAlQura',
  fajrAdjust: 0, dhuhrAdjust: 0,
};
const toronto: Place = {
  latitude: 43.65, longitude: -79.38, timeZone: 'America/Toronto', method: 'NorthAmerica',
  fajrAdjust: 0, dhuhrAdjust: 0,
};
const page = (p: number): Unit[] => [p * 2 - 1, p * 2];
const pages = (us: Unit[]) => [...new Set(us.map(pageOf))];
const everything = Array.from({ length: UNITS }, (_, i) => i + 1);
const emptyPlan = (): Plan => ({
  focus: null, dailyUnits: 2, memorized: new Map(), pendingRepeat: new Set(), cycle: null,
});

describe('dates', () => {
  it('handles boundaries and rejects bad days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
    expect(() => addDays('2026-02-30', 1)).toThrow();
  });
});

describe('clock', () => {
  it('turns the day at fajr exactly', () => {
    const { start } = boundsOf('2026-12-02', makkah);
    expect(programDay(start - 1, makkah)).toBe('2026-12-01');
    expect(programDay(start, makkah)).toBe('2026-12-02');
  });
  it('gives plausible Makkah times', () => {
    const b = boundsOf('2026-12-02', makkah);
    const hour = (t: number) => (t / 3_600_000 + 3) % 24;
    expect(hour(b.start)).toBeGreaterThan(5);
    expect(hour(b.start)).toBeLessThan(5.7);
    expect(hour(b.dhuhr)).toBeGreaterThan(12);
    expect(hour(b.dhuhr)).toBeLessThan(12.6);
  });
  it('joins days with no gap all year, across DST', () => {
    for (let d = '2026-01-01'; d < '2027-01-01'; d = addDays(d, 1)) {
      const b = boundsOf(d, toronto);
      expect(b.start).toBeLessThan(b.fajr);
      expect(b.fajr).toBeLessThan(b.dhuhr);
      expect(boundsOf(addDays(d, 1), toronto).start).toBe(b.fajr);
      expect(programDay(b.start, toronto)).toBe(d);
      expect(programDay(b.fajr - 1, toronto)).toBe(d);
    }
  });
  it('rejects large adjustments', () => {
    expect(() => boundsOf('2026-12-02', { ...makkah, fajrAdjust: 31 })).toThrow();
  });
  it('knows the Hijri month and its correction', () => {
    expect(hijriMonth('2026-12-02')).toBe('1448-06');
    let first = '2026-12-02';
    while (hijriMonth(first) === '1448-06') first = addDays(first, 1);
    expect(hijriMonth(first)).toBe('1448-07');
    expect(hijriMonth(first, -1)).toBe('1448-06');
  });
});

describe('verdict', () => {
  const b = { start: 100, fajr: 200, dhuhr: 300 };
  const a = { repeat: [1], rabt: [2], review: [{ unit: 3 }], hifz: [4] };
  const at = (t: number): Progress['doneAt'] => ({ repeat: t, rabt: t, review: t, hifz: t });
  it.each([[199, 'done'], [200, 'caught_up'], [299, 'caught_up'], [300, 'missed']])(
    'complete pressed at %s -> %s',
    (t, v) => expect(judge(a, { doneAt: at(150), completedAt: t }, b, 400)).toBe(v));
  it.each([[199, 'open'], [200, 'grace'], [299, 'grace'], [300, 'missed']])(
    'finished but complete not pressed, now %s -> %s',
    (now, v) => expect(judge(a, { doneAt: at(150) }, b, now)).toBe(v));
  it('allows complete only when everything is finished and only in time', () => {
    expect(canComplete(a, { doneAt: at(150) }, b, 299)).toBe(true);
    expect(canComplete(a, { doneAt: at(150) }, b, 300)).toBe(false);
    expect(canComplete(a, { doneAt: {} }, b, 150)).toBe(false);
    expect(canComplete(a, { doneAt: at(150), completedAt: 160 }, b, 170)).toBe(false);
  });
  const three = { repeat: 150, rabt: 150, review: 150 };
  it('excuse alone is not enough; complete must follow it before dhuhr', () => {
    expect(judge(a, { doneAt: three, excuseAt: 160 }, b, 400)).toBe('missed');
    expect(judge(a, { doneAt: three, excuseAt: 160, completedAt: 170 }, b, 400)).toBe('excused');
    expect(judge(a, { doneAt: three, excuseAt: 160, completedAt: 299 }, b, 400)).toBe('excused');
    expect(judge(a, { doneAt: three, excuseAt: 160, completedAt: 300 }, b, 400)).toBe('missed');
    expect(judge(a, { doneAt: three, excuseAt: 110, completedAt: 170 }, b, 400)).toBe('excused');
    expect(judge(a, { doneAt: three, excuseAt: 110, completedAt: 140 }, b, 400)).toBe('missed');
    expect(canExcuse(a, { doneAt: {} }, b, 110)).toBe(true);
    expect(canExcuse(a, { doneAt: {} }, b, 99)).toBe(false);
    expect(canComplete(a, { doneAt: {}, excuseAt: 110 }, b, 120)).toBe(false);
    expect(judge(a, { doneAt: three, completedAt: 170 }, b, 400)).toBe('missed');
    expect(canExcuse(a, { doneAt: three }, b, 250)).toBe(true);
    expect(canExcuse(a, { doneAt: three }, b, 300)).toBe(false);
    expect(canExcuse(a, { doneAt: at(150) }, b, 160)).toBe(false);
  });
  it('hifz finished after an excuse counts as a full completion', () => {
    expect(judge(a, { doneAt: { ...three, hifz: 165 }, excuseAt: 160, completedAt: 170 }, b, 400)).toBe('done');
  });
  it('missing any priority wird is a full miss, even with hifz and an excuse', () => {
    for (const k of ['repeat', 'rabt', 'review'] as const) {
      const doneAt = at(150);
      delete doneAt[k];
      expect(judge(a, { doneAt, excuseAt: 160, completedAt: 170 }, b, 400)).toBe('missed');
      expect(canComplete(a, { doneAt, excuseAt: 160 }, b, 170)).toBe(false);
    }
  });
  it('does not require an empty wird', () => {
    const doneAt = { repeat: 110, review: 110, hifz: 110 };
    expect(canComplete({ ...a, rabt: [] }, { doneAt }, b, 150)).toBe(true);
  });
});

describe('wirds', () => {
  const hundred = (): Plan => {
    let plan = emptyPlan();
    for (let p = 1; p <= 100; p++) plan = memorize(plan, page(p), addDays('2026-12-02', p - 101));
    return { ...plan, pendingRepeat: new Set(page(100)) };
  };
  it('matches the agreed example', () => {
    const { assignment: x } = freshAssignment(hundred(), '2026-12-02');
    expect(pages(x.repeat)).toEqual([100]);
    expect(pages(x.rabt)).toEqual(Array.from({ length: 27 }, (_, i) => 73 + i));
    expect(pages(x.review.map((i) => i.unit))).toHaveLength(12);
    expect(pages(x.hifz)).toEqual([101]);
  });
  it('moves pages from rabt to review together, when a review cycle starts', () => {
    // The real sequence of another program: page 9 is 30 days old on the first day, page 10 is not.
    let plan = emptyPlan();
    for (let p = 1; p <= 9; p++) plan = memorize(plan, page(p), '2026-10-31');
    for (let p = 10; p <= 26; p++) plan = memorize(plan, page(p), '2026-11-01');
    plan = { ...plan, pendingRepeat: new Set() };
    const seen: [number[], number[]][] = [];
    for (let i = 0; i < 7; i++) {
      const r = freshAssignment(plan, addDays('2026-11-29', i));
      seen.push([pages(r.assignment.rabt), pages(r.assignment.review.map((x) => x.unit))]);
      plan = r.plan;
    }
    expect(seen.map(([, r]) => r)).toEqual([[1, 2], [3, 4], [5, 6], [7], [8], [9], [1, 2, 3, 4, 5]]);
    for (const [r] of seen.slice(0, 6)) expect(r).toEqual(Array.from({ length: 17 }, (_, i) => 10 + i));
    expect(seen[6]![0]).toEqual([]);
  });
  it('leaves no memorized page out of both rabt and review for a whole cycle', () => {
    let plan = emptyPlan(), day = '2026-01-01';
    let covered = new Set<Unit>(), known: Unit[] = [];
    for (let i = 0; i < 400; i++, day = addDays(day, 1)) {
      const starts = !plan.cycle || plan.cycle.next >= 6;
      if (starts) {
        for (const u of known) expect(covered.has(u)).toBe(true);
        covered = new Set(); known = [...plan.memorized.keys()].filter((u) => !plan.pendingRepeat.has(u));
      }
      const r = freshAssignment(plan, day);
      for (const u of [...r.assignment.rabt, ...r.assignment.repeat, ...r.assignment.review.map((x) => x.unit)]) covered.add(u);
      plan = memorize(r.plan, r.assignment.hifz, day);
    }
  });
  it('makes a page leaving rabt wait for the next review cycle', () => {
    let plan = hundred();
    const seen: number[][] = [];
    for (let i = 0; i < 7; i++) {
      const day = addDays('2026-12-02', i), r = freshAssignment(plan, day);
      seen.push(pages(r.assignment.review.map((x) => x.unit)));
      plan = memorize(r.plan, r.assignment.hifz, day);
    }
    expect(seen.slice(0, 6).flat()).toEqual(Array.from({ length: 72 }, (_, i) => i + 1));
    expect(seen[6]![0]).toBe(1);
    expect(seen[6]).toHaveLength(13);
  });
  it('repeats a morning catch-up the day after it was really memorized', () => {
    const plan = memorize(emptyPlan(), page(1), '2026-12-02');
    let r = freshAssignment(plan, '2026-12-02');
    expect(r.assignment.repeat).toEqual([]);
    expect(r.assignment.rabt).toEqual([]);
    r = freshAssignment(memorize(r.plan, page(2), '2026-12-02'), '2026-12-03');
    expect(pages(r.assignment.repeat)).toEqual([1, 2]);
  });
  it('repeats a missed day but keeps memorized hifz', () => {
    const r = freshAssignment(hundred(), '2026-12-02');
    const after = memorize(r.plan, r.assignment.hifz, '2026-12-02');
    expect(repeatAssignment(r.assignment, after.memorized)).toEqual({ ...r.assignment, hifz: [] });
    const next = freshAssignment(after, '2026-12-04').assignment;
    expect(pages(next.repeat)).toEqual([101]);
    expect(pages(next.hifz)).toEqual([102]);
  });
  it('keeps mushaf order when juz 1, then 29, then 5 were memorized', () => {
    let plan = emptyPlan();
    const add = (p: number, on: string) => { plan = memorize(plan, page(p), on); };
    for (const p of [1, 2, 3]) add(p, '2026-11-20');
    for (const p of [562, 563]) add(p, '2026-11-01'); // leaves rabt first, from the middle
    for (const p of [82, 83]) add(p, '2026-11-25');
    plan = { ...plan, pendingRepeat: new Set() };
    const at = (day: string) => freshAssignment(plan, day).assignment;
    expect(pages(at('2026-11-29').rabt)).toEqual([1, 2, 3, 82, 83, 562, 563]);
    expect(pages(at('2026-11-30').rabt)).toEqual([1, 2, 3, 82, 83]);
    expect(pages(at('2026-11-30').review.map((i) => i.unit))).toEqual([562]);
    const cycle = freshAssignment(plan, '2027-01-30').plan.cycle;
    expect(cycle?.kind === 'even' && pages(cycle.parts.flat())).toEqual([1, 2, 3, 82, 83, 562, 563]);
  });
  it('splits evenly, completely, and never splits a page', () => {
    fc.assert(fc.property(fc.uniqueArray(fc.integer({ min: 1, max: UNITS })), (units) => {
      const parts = splitEvenly(units), sizes = parts.map((p) => pages(p).length);
      expect(parts.flat().sort((a, b) => a - b)).toEqual([...units].sort((a, b) => a - b));
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      expect(new Set(parts.flatMap(pages)).size).toBe(parts.flatMap(pages).length);
    }));
  });
  it('covers the whole mushaf in seven ahzab', () => {
    const all = Array.from({ length: 7 }, (_, i) => tahzib(i));
    expect(new Set(all.flat().map((i) => i.unit)).size).toBe(UNITS);
    expect(all.flat()).toHaveLength(UNITS + 2);
    expect(all[0]!.at(-1)).toEqual({ unit: 212, segment: 'before' });
    expect(all[1]![0]).toEqual({ unit: 211, segment: 'after' });
  });
  it('keeps pages in rabt out of their hizb until 30 days pass', () => {
    const memorized = new Map<Unit, string | null>(everything.map((u) => [u, null]));
    for (const u of page(604)) memorized.set(u, '2026-12-01');
    const plan: Plan = { ...emptyPlan(), memorized, cycle: { kind: 'tahzib', next: 6 } };
    const during = freshAssignment(plan, '2026-12-29').assignment;
    expect(pages(during.rabt)).toEqual([604]);
    expect(pages(during.review.map((i) => i.unit)).at(-1)).toBe(603);
    const after = freshAssignment(plan, '2026-12-30').assignment;
    expect(after.rabt).toEqual([]);
    expect(pages(after.review.map((i) => i.unit)).at(-1)).toBe(604);
  });
  it('supports custom rabt days and cycle-after-next (0) with optional split for strong pages', () => {
    let plan: Plan = { ...emptyPlan(), memorized: new Map(page(1).map((u) => [u, null])), rabtDays: 0, strong: new Set(page(3)), strongRabt: 10 };
    let day = '2026-12-01';
    // Cycle 1 (6 days): memorize page 2 on day 1, page 3 (strong) on day 2.
    for (let i = 0; i < 6; i++, day = addDays(day, 1)) {
      const r = freshAssignment(plan, day);
      plan = r.plan;
      if (i === 0) plan = memorize(plan, page(2), day);
      if (i === 1) plan = memorize(plan, page(3), day);
    }
    // Cycle 2 starts on day 7 (2026-12-07): page 2 (rabtDays: 0) stays in rabt throughout Cycle 2.
    const c2d1 = freshAssignment(plan, day);
    expect(pages(c2d1.assignment.rabt)).toEqual([2, 3]);
    expect(pages(c2d1.assignment.review.map((i) => i.unit))).toEqual([1]);
    plan = c2d1.plan;
    for (let i = 1; i < 6; i++) {
      day = addDays(day, 1);
      const r = freshAssignment(plan, day);
      plan = r.plan;
    }
    // Cycle 3 starts on day 13 (2026-12-13): page 2 (cycle-after-next) and page 3 (strongRabt 10, saved 12-02 -> 12 days) enter review.
    day = addDays(day, 1);
    const c3d1 = freshAssignment(plan, day);
    expect(c3d1.assignment.rabt).toEqual([]);
    const inC3 = c3d1.plan.cycle?.kind === 'even' ? pages(c3d1.plan.cycle.parts.flat()) : [];
    expect(inC3).toEqual([1, 2, 3]);
  });
});

describe('standing', () => {
  const monthOf = (d: string) => d.slice(0, 7);
  const miss = (...days: string[]): StandingEvent[] => days.map((day) => ({ type: 'missed', day }));
  const four = miss('2026-01-01', '2026-01-05', '2026-01-09', '2026-01-20');
  const five = [...four, ...miss('2026-01-25')];
  const reopened: StandingEvent[] = [...five, { type: 'reopened', day: '2026-01-26' }];

  it('gives four chances; the fifth suspends', () => {
    expect(standing(four, '2026-01-21', monthOf)).toMatchObject({ suspendedSince: null, chancesLeft: 0 });
    expect(standing(five, '2026-01-26', monthOf).suspendedSince).toBe('2026-01-25');
  });
  it('resets on a new month but never reopens', () => {
    expect(standing([...four, ...miss('2026-02-01')], '2026-02-02', monthOf))
      .toMatchObject({ suspendedSince: null, chancesLeft: 3 });
    expect(standing(five, '2026-03-02', monthOf).suspendedSince).toBe('2026-01-25');
  });
  it('gives two chances after reopening, then returns to normal', () => {
    expect(standing(reopened, '2026-01-26', monthOf).chancesLeft).toBe(2);
    const two = [...reopened, ...miss('2026-01-27', '2026-01-28')];
    expect(standing(two, '2026-01-29', monthOf).suspendedSince).toBeNull();
    expect(standing([...two, ...miss('2026-01-29')], '2026-01-30', monthOf).suspendedSince).toBe('2026-01-29');
    expect(standing(reopened, '2026-02-01', monthOf).chancesLeft).toBe(4);
  });
  it('gives the two chances in the month of reopening', () => {
    const late: StandingEvent[] = [...five, { type: 'reopened', day: '2026-02-10' }];
    expect(standing(late, '2026-02-10', monthOf).chancesLeft).toBe(2);
  });
  it('lifts a suspension when a miss is cancelled, in any input order', () => {
    expect(standing(five.slice(1), '2026-01-26', monthOf).suspendedSince).toBeNull();
    expect(standing([...reopened].reverse(), '2026-01-26', monthOf))
      .toEqual(standing(reopened, '2026-01-26', monthOf));
  });
  it('follows the order of events on the same day', () => {
    const stop: StandingEvent = { type: 'suspended', day: '2026-01-02' }, open: StandingEvent = { type: 'reopened', day: '2026-01-02' };
    expect(standing([stop, open], '2026-01-02', monthOf).suspendedSince).toBeNull();
    expect(standing([stop, open, stop], '2026-01-02', monthOf).suspendedSince).toBe('2026-01-02');
  });
  it('lets an admin suspend', () => {
    expect(standing([{ type: 'suspended', day: '2026-01-02' }], '2026-01-03', monthOf).suspendedSince)
      .toBe('2026-01-02');
  });
});

it('runs ten years to khatm and tahzib', () => {
  const started = performance.now();
  let plan = emptyPlan(), day = '2026-01-01';
  for (let i = 0; i < 3650; i++, day = addDays(day, 1)) {
    const r = freshAssignment(plan, day);
    plan = memorize(r.plan, r.assignment.hifz, day);
  }
  expect(plan.memorized.size).toBe(UNITS);
  expect(plan.cycle?.kind).toBe('tahzib');
  console.log('ms per day', ((performance.now() - started) / 3650).toFixed(3));
}, 30_000);

describe('choosing a surah or juz', () => {
  const done = (...ps: number[]) => new Map<Unit, string | null>(ps.flatMap(page).map((u) => [u, null]));
  const nas: Focus = { kind: 'surah', number: 114 };

  it('has consistent page tables', () => {
    expect([SURAHS.length, JUZ_START.length, new Set(SURAHS.map((x) => x.name)).size]).toEqual([114, 30, 114]);
    for (let i = 0; i < 114; i++) {
      const a = SURAHS[i]!, b = SURAHS[i + 1];
      expect(a.endPage).toBeGreaterThanOrEqual(a.startPage);
      if (b) expect([0, 1]).toContain(b.startPage - a.endPage);
    }
    expect(focusPages({ kind: 'juz', number: 30 })).toEqual({ fromPage: 582, toPage: 604 });
    expect(() => focusPages({ kind: 'surah', number: 115 })).toThrow();
  });
  it('takes whole pages, with every surah on them', () => {
    expect(focusPages({ kind: 'surah', number: 4 }).toPage).toBe(106);
    expect(focusPages({ kind: 'surah', number: 5 }).fromPage).toBe(106);
    expect(surahsOn(106)).toEqual(['النساء', 'المائدة']);
    expect(surahsOn(604)).toEqual(['الإخلاص', 'الفلق', 'الناس']);
    expect(nextHifz(done(), nas, 2)).toEqual(page(604));
  });
  it('spreads a page over two days at half a page, and nothing comes between', () => {
    expect(nextHifz(done(), nas, 1)).toEqual([1207]);
    const half = new Map<Unit, string | null>([[1207, '2026-12-01']]);
    expect(nextHifz(half, null, 1)).toEqual([1208]);
    expect(nextHifz(half, { kind: 'surah', number: 2 }, 1)).toEqual([1208]);
    expect(nextHifz(half, null, 4)).toEqual([1208]);
  });
  it('never mixes the end of the choice with what follows', () => {
    expect(nextHifz(done(), nas, 4)).toEqual(page(604));
    expect(nextHifz(done(604), nas, 4)).toEqual([...page(1), ...page(2)]);
  });
  it('skips what was memorized before', () => {
    expect(nextHifz(done(50), { kind: 'surah', number: 3 }, 2)).toEqual(page(51));
  });
  it('asks for every unit once and never leaves two pages incomplete', () => {
    fc.assert(fc.property(
      fc.array(fc.record({ kind: fc.constant('surah' as const), number: fc.integer({ min: 1, max: 114 }) }), { maxLength: 8 }),
      fc.array(fc.constantFrom(1, 2, 4), { minLength: 1, maxLength: 20 }), (choices, amounts) => {
        const memorized = new Map<Unit, string | null>();
        let focus: Focus | null = null, i = 0;
        for (; i < 200; i++) {
          if (i % 7 === 0) focus = choices[(i / 7) % Math.max(1, choices.length)] ?? null;
          const units = nextHifz(memorized, focus, amounts[i % amounts.length]!);
          expect(units.length).toBeGreaterThan(0);
          for (const u of units) { expect(memorized.has(u)).toBe(false); memorized.set(u, null); }
          const incomplete = [...memorized.keys()].filter((u) => !memorized.has(u % 2 ? u + 1 : u - 1));
          expect(incomplete.length).toBeLessThanOrEqual(1);
        }
      }), { numRuns: 60 });
  });
});

describe('lateExcuse', () => {
  it('is an excused day completed at or after its fajr', () => {
    expect(lateExcuse('excused', 100, 100)).toBe(true);
    expect(lateExcuse('excused', 99, 100)).toBe(false);
    expect(lateExcuse('excused', null, 100)).toBe(false); // imported, no time
    expect(lateExcuse('excused', 100, null)).toBe(false);
    expect(lateExcuse('caught_up', 100, 50)).toBe(false);
  });
});

describe('old strong pages', () => {
  const base = (): Plan => {
    let plan = emptyPlan();
    for (let p = 1; p <= 20; p++) plan = memorize(plan, page(p), '2026-11-20');
    return { ...plan, pendingRepeat: new Set() };
  };
  const strong = new Set(Array.from({ length: 10 }, (_, i) => page(i + 1)).flat());
  it('stay in rabt for 30 days by default, like every page', () => {
    const plain = freshAssignment(base(), '2026-12-02').assignment;
    expect(freshAssignment({ ...base(), strong, strongRabt: 30 }, '2026-12-02').assignment).toEqual(plain);
    expect(pages(plain.rabt)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
  it('leave rabt for review with the next cycle once older than a lowered period', () => {
    const { assignment: x } = freshAssignment({ ...base(), strong, strongRabt: 10 }, '2026-12-02');
    expect(pages(x.rabt)).toEqual(Array.from({ length: 10 }, (_, i) => i + 11));
    expect(pages(x.review.map((i) => i.unit)).every((p) => p <= 10)).toBe(true);
  });
});

describe('a review cycle of 6 or 7 days', () => {
  it('a running cycle finishes with its parts; the next one is split by the new number', () => {
    let plan: Plan = emptyPlan();
    for (let p = 1; p <= 70; p++) plan = memorize(plan, page(p), '2026-09-01');
    plan = { ...plan, pendingRepeat: new Set() };
    const lengths: number[] = [];
    for (let i = 0; i < 13; i++) {
      // Changed to 7 during the fourth day of the first cycle.
      const r = freshAssignment({ ...plan, reviewDays: i >= 3 ? 7 : 6 }, addDays('2026-12-01', i));
      lengths.push(r.plan.cycle!.kind === 'even' ? r.plan.cycle!.parts.length : 0);
      plan = r.plan;
    }
    expect(lengths).toEqual([6, 6, 6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7]);
  });
  it('with 6 the wird is exactly as before', () => {
    let plan: Plan = emptyPlan();
    for (let p = 1; p <= 40; p++) plan = memorize(plan, page(p), '2026-09-01');
    plan = { ...plan, pendingRepeat: new Set() };
    expect(freshAssignment({ ...plan, reviewDays: 6 }, '2026-12-01').assignment).toEqual(freshAssignment(plan, '2026-12-01').assignment);
  });
});
