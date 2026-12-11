import { describe, expect, it } from 'vitest';
import type { Me, Today } from '../shared/api';
import { addCount, loadDraft } from './lib/drafts';
import { loadMe, memoryStore } from './lib/storage';
import { AppStore, isRecorded, type Write } from './store';

const today = (over: Partial<Today> = {}): Today => ({
  day: '2026-12-02', verdict: 'open', isGrace: false, isRepeat: false, fajr: 9e6, dhuhr: 9.9e6, repeat: [1, 2], rabt: [], review: [],
  hifz: [3, 4], doneAt: {}, excuseAt: null, excuseReason: null, canExcuse: false, canComplete: true, canUndo: false, ...over,
});
const me = (over: Partial<Me> = {}): Me => ({
  serverNow: 5000, csrf: 'token', rabtDays: 30, strongRabt: 30, splitRabt: false, reviewDays: 6, exportDue: false, name: 'n', email: 'a@x.test', isAdmin: false, role: 'student', state: 'active', config: null, today: today(),
  misses: [], chancesLeft: 4, suspendedSince: null, pledge: null, announcement: null, memorizedUnits: 0,
  focus: { current: null, leftPages: 0, next: null, halfPage: null, canChange: true }, rest: null, excuses: [], timeZone: null, hijriShift: 0, ...over,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const DONE: Write = { type: 'done', day: '2026-12-02', wird: 'hifz' };
const COMPLETE: Write = { type: 'complete', day: '2026-12-02' };

function setup(...replies: (Response | 'fail' | (() => Promise<Response>))[]) {
  const sent: { path: string; headers: Record<string, string>; body: unknown }[] = [];
  const ctl = { online: true, now: 1000, n: 0 };
  const local = memoryStore(), session = memoryStore();
  const make = () => new AppStore({
    local, session, now: () => ctl.now, uuid: () => `uuid-${++ctl.n}`, isOnline: () => ctl.online,
    fetch: async (path, init) => {
      sent.push({ path, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : null });
      const r = replies.shift();
      if (!r) throw new Error(`unexpected request ${path}`);
      if (r === 'fail') throw new TypeError('network');
      return typeof r === 'function' ? r() : r;
    },
  });
  return { store: make(), make, sent, ctl, local, replies };
}

describe('network rules', () => {
  it('shows a wird as recorded only from the server reply', async () => {
    let release!: (r: Response) => void;
    const t = setup(json(me()), () => new Promise((r) => { release = r; }));
    await t.store.boot();
    const p = t.store.write(DONE);
    expect(t.store.state.me!.today!.doneAt).toEqual({});
    expect(t.store.state.busy).toBe('done');
    expect(await t.store.write(COMPLETE)).toBe(false);
    release(json(me({ today: today({ doneAt: { hifz: 7 } }) })));
    expect(await p).toBe(true);
    expect(t.store.state.me!.today!.doneAt).toEqual({ hifz: 7 });
    expect(t.sent).toHaveLength(2);
    expect(t.sent[1]).toEqual({ path: '/api/done', body: { day: '2026-12-02', wird: 'hifz' },
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': 'token', 'Idempotency-Key': 'uuid-1' } });
  });
  it.each([['lost connection', 'fail' as const], ['server error', json({ error: 'server' }, 500)], ['sign-in page of a network', new Response('<html>')]])(
    'retries the same intention with the same key after: %s', async (_n, failure) => {
      const t = setup(json(me()), failure, json(me()), json(me({ today: today({ doneAt: { hifz: 7 } }) })), json(me({ csrf: 'new', today: today({ doneAt: { hifz: 7 } }) })));
      await t.store.boot();
      expect(await t.store.write(DONE)).toBe(false);
      expect(t.store.state.unclear).toEqual(DONE);
      expect(t.store.state.me!.today!.doneAt).toEqual({});
      expect(t.sent).toHaveLength(3); // asked for the truth, did not resend
      expect(await t.store.write(DONE)).toBe(true);
      expect(t.sent[3]!.headers['Idempotency-Key']).toBe(t.sent[1]!.headers['Idempotency-Key']);
      expect(t.sent[4]!.path).toBe('/api/me'); // the replayed answer may be old
      expect(t.store.state.me!.csrf).toBe('new');
    });
  it('uses a new key for a different intention and after a refusal', async () => {
    const t = setup(json(me()), 'fail', json(me()), json({ error: 'closed' }, 409), json(me()), json({ error: 'closed' }, 409), json(me()));
    await t.store.boot();
    await t.store.write(DONE);
    await t.store.write(COMPLETE);
    expect(t.store.state.notice?.tone).toBe('bad');
    await t.store.write(COMPLETE);
    const keys = t.sent.map((s) => s.headers['Idempotency-Key']).filter(Boolean);
    expect(new Set(keys).size).toBe(3);
  });
  it('confirms from the server when the reply was lost but the write landed', async () => {
    const t = setup(json(me()), 'fail', json(me({ today: today({ doneAt: { hifz: 7 } }) })));
    await t.store.boot();
    expect(await t.store.write(DONE)).toBe(true);
    expect(t.store.state.unclear).toBeNull();
  });
  it('sends nothing offline and nothing later by itself', async () => {
    const t = setup(json(me()), json(me()));
    await t.store.boot();
    t.ctl.online = false;
    t.store.setOnline(false);
    expect(t.store.canWrite).toBe(false);
    expect(await t.store.write(DONE)).toBe(false);
    t.ctl.online = true;
    t.store.setOnline(true);
    await new Promise((r) => setTimeout(r));
    expect(t.sent.map((s) => s.path)).toEqual(['/api/me', '/api/me']);
    expect(t.store.canWrite).toBe(true);
  });
});

describe('saved copy', () => {
  it('is shown as not live, only when the server cannot be reached', async () => {
    const t = setup(json(me()), 'fail');
    await t.store.boot();
    const next = t.make();
    const p = next.boot();
    expect(next.state.me).toBeNull(); // nothing before the server was tried
    await p;
    expect(next.state).toMatchObject({ phase: 'ready', live: false });
    expect(next.state.me!.csrf).toBe('');
    expect(next.canWrite).toBe(false);
  });
  it('is erased on 401 and cannot come back', async () => {
    const t = setup(json(me()), json({ error: 'unauthenticated' }, 401), 'fail');
    await t.store.boot();
    await t.store.refresh();
    expect(t.store.state).toMatchObject({ phase: 'signin', me: null });
    expect(loadMe(t.local)).toBeNull();
    const next = t.make();
    await next.boot();
    expect(next.state.phase).toBe('error');
  });
  it('is replaced when another user signs in', async () => {
    const t = setup(json(me()), json(me({ email: 'b@x.test' })), 'fail');
    await t.store.boot();
    await t.make().boot();
    const next = t.make();
    await next.boot();
    expect(next.state.me!.email).toBe('b@x.test');
  });
  it('and drafts go on sign out, and late answers are ignored', async () => {
    let late!: (r: Response) => void;
    const t = setup(json(me()), () => new Promise((r) => { late = r; }), new Response(null, { status: 204 }));
    await t.store.boot();
    addCount(t.local, 'a@x.test', '2026-12-02', 'hifz:2', 1);
    const p = t.store.refresh();
    await t.store.signOut();
    late(json(me()));
    await p;
    expect(t.store.state).toMatchObject({ phase: 'signin', me: null });
    expect(t.local.length).toBe(0);
    expect(loadDraft(t.local, 'a@x.test', '2026-12-02').counts).toEqual({});
  });
  it('is cleared even when the server does not confirm, and says so', async () => {
    const t = setup(json(me()), 'fail');
    await t.store.boot();
    await t.store.signOut();
    expect(t.store.state.notice?.tone).toBe('warn');
    expect(t.local.length).toBe(0);
  });
});

describe('completing', () => {
  it('shows the verdict the server gave', async () => {
    const t = setup(json(me()), json(me({ today: today({ verdict: 'done' }) })));
    await t.store.boot();
    await t.store.write(COMPLETE);
    expect(t.store.state.result).toEqual({ day: '2026-12-02', verdict: 'done', late: false });
  });
  it('after a catch-up reads the closed day from the log and opens the new day', async () => {
    const t = setup(json(me({ today: today({ isGrace: true, verdict: 'grace' }) })), json(me({ today: today({ day: '2026-12-03' }) })),
      json({ days: [{ day: '2026-12-02', verdict: 'caught_up' }], next: null }));
    await t.store.boot();
    await t.store.write(COMPLETE);
    expect(t.store.state.me!.today!.day).toBe('2026-12-03');
    expect(t.store.state.result).toEqual({ day: '2026-12-02', verdict: 'caught_up' });
  });
  it('leaves the verdict unknown when the log cannot be read', async () => {
    const t = setup(json(me()), json(me({ today: today({ day: '2026-12-03' }) })), 'fail');
    await t.store.boot();
    await t.store.write(COMPLETE);
    expect(t.store.state.result).toEqual({ day: '2026-12-02', verdict: null, late: false });
  });
  it('takes the clock offset from reads only', async () => {
    const t = setup(json(me()), json(me({ serverNow: 1 })));
    await t.store.boot();
    expect(t.store.state.offset).toBe(4000);
    await t.store.write(COMPLETE);
    expect(t.store.state.offset).toBe(4000);
  });
});

it('proves a finish, an undo and an ended excuse only from the server data', () => {
  const w: Write = { type: 'finish', day: '2026-12-02', hifz: true, target: 40 };
  expect(isRecorded(w, me({ today: today() }))).toBe(false);
  expect(isRecorded(w, me({ today: today({ verdict: 'done' }) }))).toBe(true);
  expect(isRecorded({ type: 'undo', day: '2026-12-02' }, me({ today: today({ verdict: 'done' }) }))).toBe(false);
  expect(isRecorded({ type: 'undo', day: '2026-12-02' }, me({ today: today() }))).toBe(true);
  expect(isRecorded({ type: 'endExcuse', id: 'today' }, me({ today: today({ excuseAt: 5 }) }))).toBe(false);
});
