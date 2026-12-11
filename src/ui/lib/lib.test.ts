import { describe, expect, it } from 'vitest';
import { addDays } from '../../domain/dates';
import { tahzib } from '../../domain/wird';
import type { LogDay, Me, Today } from '../../shared/api';
import { boundaryDelay, clockOffset, deadline } from './clock';
import { addCount, boxFlips, draftKey, loadDraft, pruneDrafts, toggleCheck } from './drafts';
import { amount, asItems, duration, formatRanges, groupPages, num, pageKey, parseNum } from './format';
import { Intentions, intentionId } from './intentions';
import { appendDays, filterLog, parseLog } from './log';
import { checkConfig, countPages, covers, juzRange, mergeRanges, parseCities, removeRange } from './setup';
import { browserStore, clearAll, loadMe, memoryStore, saveMe } from './storage';
import { strategy } from './swStrategy';
import { byMonths, byWeeks, forecastDays, mapStates, monthOf, screenFor, tabOf, todayView } from './view';

const pages = (from: number, to: number) => Array.from({ length: (to - from + 1) * 2 }, (_, i) => from * 2 - 1 + i);
const today = (over: Partial<Today> = {}): Today => ({
  day: '2026-12-02', verdict: 'open', isGrace: false, isRepeat: false, fajr: 100, dhuhr: 200, repeat: [1, 2], rabt: [], review: [],
  hifz: [3, 4], doneAt: {}, excuseAt: null, excuseReason: null, canExcuse: false, canComplete: false, canUndo: false, ...over,
});
const me = (over: Partial<Me> = {}): Me => ({
  serverNow: 0, csrf: 'secret', rabtDays: 30, strongRabt: 30, splitRabt: false, reviewDays: 6, exportDue: false, name: 'n', email: 'A@x.test', isAdmin: false, role: 'student', state: 'active', config: null, today: today(),
  misses: [], chancesLeft: 4, suspendedSince: null, pledge: null, announcement: null, memorizedUnits: 0,
  focus: { current: null, leftPages: 0, next: null, halfPage: null, canChange: true }, rest: null, excuses: [], timeZone: 'Africa/Cairo', hijriShift: 0, ...over,
});

describe('format', () => {
  it('joins whole pages into ranges', () => {
    expect(formatRanges(asItems([...pages(1, 5), ...pages(9, 9), ...pages(11, 12)])).text).toBe('١–٥، ٩، ١١–١٢');
    expect(formatRanges(asItems(pages(4, 6))).spoken).toBe('من صفحة ٤ إلى ٦');
    expect(formatRanges([]).text).toBe('');
  });
  it('keeps half pages out of ranges', () => {
    expect(formatRanges(asItems([1, 2, 3, 4, 5])).text).toBe('١–٢، ٣ (النصف الأول)');
    expect(formatRanges(asItems([6])).text).toBe('٣ (النصف الثاني)');
  });
  it('separates the page two ahzab share', () => {
    expect(formatRanges(tahzib(0)).text).toBe('١–١٠٥، ١٠٦ (إلى آخر النساء)');
    expect(formatRanges(tahzib(1)).text).toBe('١٠٦ (من أول المائدة)، ١٠٧–٢٠٧');
    const both = groupPages([...tahzib(1).slice(0, 2), ...tahzib(0).slice(-2)]);
    expect(both.map(pageKey)).toEqual(['106:before', '106:after']);
  });
  it('reads Arabic, Persian and Latin digits', () => {
    expect([parseNum('١٢'), parseNum('۱۲'), parseNum(' 12 '), parseNum('1.5'), parseNum('-1'), parseNum('')]).toEqual([12, 12, 12, null, null, null]);
    expect(num(604)).toBe('٦٠٤');
  });
  it('states amounts and durations', () => {
    expect([0, 1, 2, 3, 4, 6, 22].map((n) => amount(asItems(Array.from({ length: n }, (_, i) => i + 1)))))
      .toEqual(['لا يوجد', 'نصف صفحة', 'صفحة', 'صفحة ونصف', 'صفحتان', '٣ صفحات', '١١ صفحة']);
    expect(duration(3_661_000)).toBe('٠١:٠١:٠١');
    expect(duration(-5)).toBe('٠٠:٠٠:٠٠');
  });
});

describe('drafts', () => {
  it('are kept per user and day', () => {
    const s = memoryStore();
    addCount(s, 'a', '2026-01-02', 'hifz:1', 1);
    addCount(s, 'a', '2026-01-02', 'hifz:1', 1);
    toggleCheck(s, 'a', '2026-01-02', 'rabt:1');
    expect(loadDraft(s, 'a', '2026-01-02')).toEqual({ checks: { 'rabt:1': true }, counts: { 'hifz:1': 2 }, at: {} });
    expect(loadDraft(s, 'b', '2026-01-02').counts).toEqual({});
    expect(loadDraft(s, 'a', '2026-01-03').counts).toEqual({});
  });
  it('undo never goes below zero and unchecking removes the mark', () => {
    const s = memoryStore();
    expect(addCount(s, 'a', 'd', 'k', -1).draft.counts).toEqual({});
    toggleCheck(s, 'a', 'd', 'k');
    expect(toggleCheck(s, 'a', 'd', 'k').draft.checks).toEqual({});
  });
  it('survive damaged data and report a failed save', () => {
    const s = memoryStore();
    s.setItem(draftKey('a', 'd'), '{"counts":{"x":-3,"y":1.5,"z":2},"checks":7,"at":{"rabt":-1,"hifz":"x","review":5,"tafsir":9}}');
    expect(loadDraft(s, 'a', 'd')).toEqual({ checks: {}, counts: { z: 2 }, at: { review: 5 } });
    s.setItem(draftKey('a', 'd'), '{');
    expect(loadDraft(s, 'a', 'd').counts).toEqual({});
    s.setItem = () => { throw new Error('full'); };
    expect(addCount(s, 'a', 'd', 'k', 1).saved).toBe(false);
  });
  it('are pruned for earlier days of the same user only', () => {
    const s = memoryStore();
    for (const [u, d] of [['a', '2026-01-01'], ['a', '2026-01-02'], ['b', '2026-01-01']]) addCount(s, u!, d!, 'k', 1);
    pruneDrafts(s, 'a', '2026-01-02');
    expect([s.getItem(draftKey('a', '2026-01-01')), s.length]).toEqual([null, 2]);
  });
});

describe('storage', () => {
  it('never stores the write token', () => {
    const s = memoryStore();
    saveMe(s, { me: me(), savedAt: 1, offset: 2 });
    expect(loadMe(s)!.me.csrf).toBe('');
    expect(s.getItem('hifz:me')).not.toContain('secret');
  });
  it('drops an old copy when a new one cannot be saved', () => {
    const s = memoryStore();
    saveMe(s, { me: me(), savedAt: 1, offset: 0 });
    s.setItem = () => { throw new Error('full'); };
    saveMe(s, { me: me({ email: 'b@x.test' }), savedAt: 2, offset: 0 });
    expect(loadMe(s)).toBeNull();
  });
  it('clears only our own keys and tolerates blocked storage', () => {
    const s = memoryStore();
    s.setItem('other', '1'); s.setItem('hifz:draft:a:d', '1'); s.setItem('hifz:me', '1');
    clearAll(s);
    expect([s.length, s.getItem('other')]).toEqual([1, '1']);
    expect(browserStore(() => { throw new Error('blocked'); }).lasting).toBe(false);
  });
});

describe('intentions', () => {
  const make = (store = memoryStore()) => {
    let now = 0, n = 0;
    return { i: new Intentions(store, () => now, () => `k${++n}`), store, go: (ms: number) => { now += ms; } };
  };
  it('reuses the key for the same intention only', () => {
    const { i } = make();
    const a = intentionId('u', 'POST', '/api/done', { wird: 'rabt' }), b = intentionId('u', 'POST', '/api/done', { wird: 'hifz' });
    expect([i.take(a), i.take(a), i.take(b), i.take(a)]).toEqual([
      { key: 'k1', retry: false }, { key: 'k1', retry: true }, { key: 'k2', retry: false }, { key: 'k3', retry: false }]);
  });
  it('starts over once settled or too old, and survives a reload', () => {
    const t = make();
    t.i.take('a');
    expect(new Intentions(t.store, () => 0, () => 'new').take('a')).toEqual({ key: 'k1', retry: true });
    t.go(10 * 60_000);
    expect(t.i.take('a').key).toBe('k2');
    t.i.clear();
    expect(t.i.take('a').key).toBe('k3');
  });
});

describe('clock', () => {
  it('uses the request midpoint and the right boundary', () => {
    expect(clockOffset(1100, 0, 200)).toBe(1000);
    expect(deadline(today())).toBe(100);
    expect(deadline(today({ isGrace: true }))).toBe(200);
    expect([0, 1, 9].map(boundaryDelay)).toEqual([2000, 5000, 60_000]);
  });
});

describe('routing', () => {
  it('follows the account state', () => {
    const at = (m: Me | null, hash = '') => screenFor('ready', m, hash).name;
    expect(screenFor('signin', me(), '#/log').name).toBe('signin');
    expect(at(null)).toBe('loading');
    expect(at(me({ state: 'setup' }), '#/log')).toBe('setup');
    expect(at(me({ state: 'revoked' }), '#/settings')).toBe('revoked');
    expect(at(me({ state: 'suspended', today: null }))).toBe('suspended');
    expect(at(me({ state: 'suspended', today: null }), '#/log')).toBe('log');
    expect(at(me({ state: 'awaiting_approval', today: null }))).toBe('awaiting');
    expect(at(me())).toBe('today');
    expect(at(me({ today: null }))).toBe('error');
    expect(screenFor('ready', me(), '#/log/2026-01-01')).toEqual({ name: 'day', day: '2026-01-01' });
    expect(at(me(), '#/log/<script>')).toBe('today');
    expect(tabOf({ name: 'day', day: 'x' })).toBe('log');
  });
  it('derives the day view from server fields only', () => {
    expect(todayView(today())).toMatchObject({ kind: 'working', remaining: ['repeat', 'hifz'], waitingForComplete: false });
    const finished = today({ doneAt: { repeat: 1, hifz: 2 } });
    expect(todayView(finished)).toMatchObject({ remaining: [], waitingForComplete: false });
    expect(todayView({ ...finished, canComplete: true })).toMatchObject({ waitingForComplete: true });
    expect(todayView(today({ verdict: 'excused' }))).toEqual({ kind: 'closed', verdict: 'excused' });
    expect(todayView(today({ verdict: 'grace', isGrace: true }))).toMatchObject({ grace: true });
  });
});

describe('setup', () => {
  it('knows the juz pages', () => {
    const all = Array.from({ length: 30 }, (_, i) => juzRange(i + 1));
    expect([all[0], all[5], all[29]]).toEqual([{ fromPage: 1, toPage: 21 }, { fromPage: 102, toPage: 120 }, { fromPage: 582, toPage: 604 }]);
    expect(mergeRanges(all)).toEqual([{ fromPage: 1, toPage: 604 }]);
  });
  it('merges, cuts and counts ranges without changing its input', () => {
    const input = [{ fromPage: 10, toPage: 20 }, { fromPage: 1, toPage: 12 }];
    expect(mergeRanges(input)).toEqual([{ fromPage: 1, toPage: 20 }]);
    expect(input[1]).toEqual({ fromPage: 1, toPage: 12 });
    expect(removeRange(input, { fromPage: 5, toPage: 6 })).toEqual([{ fromPage: 1, toPage: 4 }, { fromPage: 7, toPage: 20 }]);
    expect([countPages(input), covers(input, { fromPage: 3, toPage: 18 }), covers(input, { fromPage: 3, toPage: 21 })]).toEqual([20, true, false]);
  });
  it('checks the config and the city list', () => {
    const c = { cityId: 'x', method: 'Egyptian' as const, fajrAdjust: 0, dhuhrAdjust: 0, dailyUnits: 2 as const };
    expect(checkConfig(c)).toEqual({});
    expect(Object.keys(checkConfig({ ...c, cityId: '', fajrAdjust: 31 })).sort()).toEqual(['cityId', 'fajrAdjust']);
    expect(parseCities([{ id: 'a', name: 'b', method: 'Dubai', latitude: 1 }, { id: 'a', name: 'b', method: 'toString' }])).toHaveLength(1);
    expect(parseCities({})).toBeNull();
  });
});

describe('log', () => {
  const day = (d: string, over: Partial<LogDay> = {}): LogDay => ({
    day: d, verdict: 'done', cancelledMiss: false, isRepeat: false, repeat: [], rabt: [], review: [], hifz: [], doneAt: {}, excuseAt: null, excuseReason: null, completedAt: null, hifzTarget: null, hifzKinds: null, lateExcuse: false, ...over });
  it('filters by verdict and page', () => {
    const days = [day('1', { hifz: [9] }), day('2', { verdict: 'missed', review: [{ unit: 10 }] }), day('3')];
    expect(filterLog(days, 'all', 5).map((d) => d.day)).toEqual(['1', '2']);
    expect(filterLog(days, 'missed', null).map((d) => d.day)).toEqual(['2']);
  });
  it('does not repeat days and rejects other shapes', () => {
    expect(appendDays([day('2')], [day('2'), day('1')]).map((d) => d.day)).toEqual(['2', '1']);
    expect(parseLog({ days: [], next: null })).toEqual({ days: [], next: null });
    expect(parseLog({ days: 1 })).toBeNull();
  });
});

describe('service worker', () => {
  it('never touches private or foreign requests', () => {
    const how = (path: string, method = 'GET', mode = 'cors') =>
      strategy(method, mode, new URL(path, 'https://a.test'), 'https://a.test', new Set(['/', '/assets/x.js']));
    expect(['/api/me', '/auth/login', '/admin', '/assets/y.js', '/assets/x.js?q=1', 'https://b.test/assets/x.js'].map((p) => how(p))).toEqual(Array(6).fill('bypass'));
    expect(['/api/export', '/auth/login', '/admin/', '/other'].map((p) => how(p, 'GET', 'navigate'))).toEqual(Array(4).fill('bypass'));
    expect([how('/assets/x.js'), how('/assets/x.js', 'POST'), how('/?error=x', 'GET', 'navigate')]).toEqual(['asset', 'bypass', 'shell']);
  });
});

describe('stats on the device', () => {
  it('forecast: pages left at today\'s amount, slowed by the share of days with new pages', () => {
    expect(forecastDays(1092, 2, 24, 30)).toBe(683); // 546 pages, a page a day, 80%
    expect(forecastDays(10, 2, 0, 30)).toBeNull();
    expect(forecastDays(10, 2, 0, 0)).toBe(5); // no closed day yet: the plain pace
    expect(forecastDays(0, 2, 0, 30)).toBe(0);
  });
  it('map: today\'s lists come first, then memorized and strong pages', () => {
    const units = '1111' + '20' + '00'.repeat(601);
    const s = mapStates(units, { hifz: [7, 8], repeat: [3, 4], rabt: [], review: [{ unit: 1 }] });
    expect(s.slice(0, 5)).toEqual(['review', 'repeat', 'strong', 'hifz', 'none']);
    expect(s).toHaveLength(604);
    expect(mapStates(units, null).slice(0, 3)).toEqual(['memorized', 'memorized', 'strong']);
  });
});

describe('the guide', () => {
  it('shows once to a new account after its name, and from #/guide at any time', () => {
    const fresh = me({ state: 'setup', config: null, today: null });
    expect(screenFor('ready', fresh, '', false)).toEqual({ name: 'guide' });
    expect(screenFor('ready', fresh, '', true)).toEqual({ name: 'setup' });
    expect(screenFor('ready', { ...fresh, name: '' }, '', false)).toEqual({ name: 'name' });
    expect(screenFor('ready', me(), '#/guide', true)).toEqual({ name: 'guide' });
  });
});

describe('weekly and monthly tables', () => {
  const h = (from: string, n: number, verdict = 'done', pages = 1): [string, string, number][] =>
    Array.from({ length: n }, (_, i) => [addDays(from, i), verdict, pages]);
  it('weeks are seven-day blocks ending with the last closed day, newest first', () => {
    const rows = [...h('2026-11-01', 10), ...h('2026-11-11', 4, 'missed', 0)];
    const w = byWeeks(rows, 12);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ done: 3, missed: 4, pages: 3 });
    expect(w[1]).toMatchObject({ done: 7, missed: 0, pages: 7 });
    expect(byWeeks([], 12)).toEqual([]);
  });
  it('months group by Hijri (with the shift) or Gregorian month', () => {
    // 1 Jumada al-Akhirah 1448 is 2026-11-11 in Umm al-Qura.
    expect(monthOf('2026-11-10', 'hijri', 0).key).not.toBe(monthOf('2026-11-11', 'hijri', 0).key);
    expect(monthOf('2026-11-10', 'hijri', 1).key).toBe(monthOf('2026-11-11', 'hijri', 0).key);
    expect(monthOf('2026-11-30', 'gregorian', 0).key).not.toBe(monthOf('2026-12-01', 'gregorian', 0).key);
    const rows = h('2026-11-25', 10);
    expect(byMonths(rows, 'gregorian', 0).map((m) => m.done)).toEqual([4, 6]);
    expect(byMonths(rows, 'hijri', 0).map((m) => m.done)).toEqual([10]);
  });
});

describe('followers', () => {
  it('a follower only sees the students and the settings, never a setup or a guide', () => {
    const f = me({ role: 'supervisor', state: 'setup', today: null, name: 'أبو أحمد' });
    expect(screenFor('ready', f, '', false)).toEqual({ name: 'students' });
    expect(screenFor('ready', f, '#/log')).toEqual({ name: 'students' });
    expect(screenFor('ready', f, '#/settings')).toEqual({ name: 'settings' });
    expect(screenFor('ready', f, '#/students/abc-1')).toEqual({ name: 'student', id: 'abc-1' });
    expect(screenFor('ready', f, '#/students/a b')).toEqual({ name: 'students' });
    expect(screenFor('ready', me({ role: 'supervisor', name: '' }), '')).toEqual({ name: 'name' });
  });
  it('both: the own wird stays home, and «طلابي» opens the students', () => {
    const b = me({ role: 'both' });
    expect(screenFor('ready', b, '')).toEqual({ name: 'today' });
    expect(screenFor('ready', b, '#/students')).toEqual({ name: 'students' });
    expect(tabOf({ name: 'student', id: 'x' })).toBe('students');
  });
  it('a student never reaches them', () => {
    expect(screenFor('ready', me(), '#/students')).toEqual({ name: 'today' });
    expect(screenFor('ready', me(), '#/students/x')).toEqual({ name: 'today' });
  });
});

describe('the time of each wird on this device', () => {
  it('a whole wird marked «تم» keeps the time, unmarked loses it; a page mark keeps none', () => {
    const kv = memoryStore();
    toggleCheck(kv, 'a', 'd', 'rabt:5', [], 100);
    expect(loadDraft(kv, 'a', 'd').at).toEqual({});
    toggleCheck(kv, 'a', 'd', 'wird:rabt', [], 200);
    expect(loadDraft(kv, 'a', 'd').at).toEqual({ rabt: 200 });
    toggleCheck(kv, 'a', 'd', 'wird:rabt', [], 300);
    expect(loadDraft(kv, 'a', 'd').at).toEqual({});
  });
});

describe('the summary of an update', () => {
  it('shows once to an account with a wird, before anything else, and not on setup, revoked or a follower only', () => {
    expect(screenFor('ready', me(), '', true, false)).toEqual({ name: 'news' });
    expect(screenFor('ready', me(), '#/log', true, false)).toEqual({ name: 'news' });
    expect(screenFor('ready', me(), '', true, true)).toEqual({ name: 'today' });
    expect(screenFor('ready', me({ state: 'setup', today: null }), '', true, false)).toEqual({ name: 'setup' });
    expect(screenFor('ready', me({ state: 'revoked', today: null }), '', true, false)).toEqual({ name: 'revoked' });
    expect(screenFor('ready', me({ role: 'supervisor', state: 'setup', today: null }), '', true, false)).toEqual({ name: 'students' });
    expect(screenFor('ready', me({ name: '' }), '', true, false)).toEqual({ name: 'name' });
    expect(tabOf({ name: 'news' })).toBeNull();
  });
});

describe('the first choice', () => {
  it('comes after the name and before the guide, once, and never for an older server', () => {
    expect(screenFor('ready', me({ roleChosen: false, state: 'setup', today: null }), '', false)).toEqual({ name: 'role' });
    expect(screenFor('ready', me({ roleChosen: false }), '#/log')).toEqual({ name: 'role' });
    expect(screenFor('ready', me({ roleChosen: false, name: '' }), '')).toEqual({ name: 'name' });
    expect(screenFor('ready', me({ roleChosen: true, state: 'setup', today: null }), '', false)).toEqual({ name: 'guide' });
    expect(screenFor('ready', me(), '')).toEqual({ name: 'today' });
  });
});

describe('a wird box follows its pages', () => {
  it('ticks when the last page is marked and unticks when one is undone after all were', () => {
    expect(boxFlips(false, true, false)).toBe(true);
    expect(boxFlips(true, false, true)).toBe(true);
  });
  it('leaves a box ticked or unticked by hand otherwise', () => {
    expect(boxFlips(false, false, true)).toBe(false); // a hand tick stays while pages are marked one by one
    expect(boxFlips(false, true, true)).toBe(false);
    expect(boxFlips(true, false, false)).toBe(false);
    expect(boxFlips(true, true, false)).toBe(false);
  });
});
