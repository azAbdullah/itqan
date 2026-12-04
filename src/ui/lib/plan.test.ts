import { describe, expect, it } from 'vitest';
import { addCount, carryHifz, keepHifzPages, kindKey, kindsOf, loadDraft, OLD_PAGE, repeated, sessionKey, sessionNeeds, stepKey, targetOf, toggleCheck, TWO_SESSIONS, wirdKey } from './drafts';
import { cityTime, hijriDate } from './format';
import { memoryStore, clearAll } from './storage';
import { chosenTheme } from './theme';
import { missLevel } from './view';

describe('sessions', () => {
  it.each([[40, 15, 25], [40, 20, 20], [40, 30, 15], [30, 15, 15], [30, 20, 15]])('of %i after %i needs %i', (target, first, second) => {
    expect(sessionNeeds(target, true, first)).toEqual({ first: 15, second });
  });
  it('one session needs all of it', () => expect(sessionNeeds(30, false, 0)).toEqual({ first: 30, second: 0 }));
  it('14 in the first is not enough, whatever the second', () => {
    const d = { checks: { [TWO_SESSIONS]: true as const }, counts: { [sessionKey('5', 1)]: 14, [sessionKey('5', 2)]: 40 } };
    expect(repeated(d, '5')).toBe(false);
    d.counts[sessionKey('5', 1)] = 15;
    expect(repeated(d, '5')).toBe(true);
  });
  it('an old page asks for 30', () => {
    expect(targetOf({ checks: {}, counts: {} })).toBe(40);
    expect(targetOf({ checks: { [OLD_PAGE]: true }, counts: {} })).toBe(30);
  });
});

describe('hifz marks after a missed day', () => {
  const start = () => {
    const s = memoryStore();
    toggleCheck(s, 'a', '2026-01-01', stepKey('listen'), [9, 10]);
    toggleCheck(s, 'a', '2026-01-01', wirdKey('hifz'), [9, 10]);
    toggleCheck(s, 'a', '2026-01-01', wirdKey('rabt'), [9, 10]);
    addCount(s, 'a', '2026-01-01', sessionKey('5', 1), 1, [9, 10]);
    return s;
  };
  it('are kept for the same page, and nothing else is', () => {
    const s = start();
    carryHifz(s, 'a', { day: '2026-01-02', isRepeat: true, hifz: [9, 10] });
    const d = loadDraft(s, 'a', '2026-01-02');
    expect(d.checks[stepKey('listen')] && d.checks[wirdKey('hifz')]).toBe(true);
    expect(d.checks[wirdKey('rabt')]).toBeUndefined();
    expect(d.counts[sessionKey('5', 1)]).toBe(1);
  });
  it.each([['another page', true, [11, 12]], ['a fresh day', false, [9, 10]]])('are not kept for %s', (_n, isRepeat, hifz) => {
    const s = start();
    carryHifz(s, 'a', { day: '2026-01-02', isRepeat, hifz });
    expect(loadDraft(s, 'a', '2026-01-02').checks).toEqual({});
  });
});

it('misses go from green to red', () => {
  expect([4, 3, 2, 1, 0].map(missLevel)).toEqual([0, 1, 2, 3, 4]);
});
it('the city clock and the corrected Hijri date', () => {
  const at = Date.parse('2026-12-02T22:30:05Z');
  expect(cityTime(at, 'Africa/Cairo')).toEqual({ h: 0, m: 30, s: 5 });
  expect(hijriDate(at, 'Africa/Cairo', 0)).not.toBe(hijriDate(at, 'Africa/Cairo', 1));
  expect(hijriDate(at, 'Africa/Cairo', 0)).toMatch(/١٤٤٨/);
});
it('signing out keeps the chosen theme', () => {
  const s = memoryStore();
  s.setItem('itqan-theme', 'dark');
  clearAll(s);
  expect(chosenTheme(s)).toBe('dark');
});

describe('a same-day change of the amount', () => {
  it('drops the marks of removed pages and unmarks the hifz box; kept pages keep their count', () => {
    const s = memoryStore(), day = '2026-01-01';
    addCount(s, 'a', day, sessionKey('5', 1), 1, [9, 10, 11, 12]);
    addCount(s, 'a', day, sessionKey('6', 1), 1, [9, 10, 11, 12]);
    toggleCheck(s, 'a', day, wirdKey('hifz'), [9, 10, 11, 12]);
    toggleCheck(s, 'a', day, stepKey('listen'), [9, 10, 11, 12]);
    expect(keepHifzPages(s, 'a', day, [9, 10, 11, 12], ['5', '6'])).toBeNull(); // nothing changed
    const d = keepHifzPages(s, 'a', day, [9, 10], ['5'])!;
    expect(d.counts[sessionKey('5', 1)]).toBe(1);
    expect(d.counts[sessionKey('6', 1)]).toBeUndefined();
    expect(d.checks[wirdKey('hifz')]).toBeUndefined();
    expect(d.checks[stepKey('listen')]).toBe(true);
    expect(loadDraft(s, 'a', day)).toEqual(d);
  });
});

describe('a kind for each page', () => {
  it('is new unless chosen; strong needs 20 in one session even when two are chosen', () => {
    const s = memoryStore(), day = '2026-01-01', hifz = [9, 10, 11, 12];
    toggleCheck(s, 'a', day, TWO_SESSIONS, hifz);
    toggleCheck(s, 'a', day, kindKey(6, 'strong'), hifz);
    expect(kindsOf(loadDraft(s, 'a', day), hifz)).toEqual(['new', 'strong']);
    for (let i = 0; i < 20; i++) addCount(s, 'a', day, sessionKey('6', 1), 1, hifz);
    expect(repeated(loadDraft(s, 'a', day), '6')).toBe(true);
    for (let i = 0; i < 20; i++) addCount(s, 'a', day, sessionKey('5', 1), 1, hifz);
    expect(repeated(loadDraft(s, 'a', day), '5')).toBe(false); // new: 40, two sessions of at least 15
  });
});
