import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boundsOf } from '../src/domain/clock';
import { addDays } from '../src/domain/dates';
import type { Config } from '../src/shared/api';
import { CITIES } from './cities';
import { ENDPOINTS } from './routes';
import { placeOf } from './state';
import { CLIENT, CONFIG, HOUR, ORIGIN, World, type Client } from './testing/harness';

const D = '2026-12-02', place = placeOf(CONFIG as Config);
const LOCAL = { APP_ORIGIN: 'http://localhost:8787', DEV_LOGIN: 'allow-localhost' };
const WRITES: [string, string, object][] = [
  ['POST', '/api/setup', { config: CONFIG, prior: [] }], ['POST', '/api/config', CONFIG],
  ['POST', '/api/done', { day: D, wird: 'hifz' }], ['POST', '/api/excuse', { day: D, reason: 'سفر' }],
  ['POST', '/api/reading', { daily: 2, min: 1 }], ['POST', '/api/reading-excuse', { day: D, reason: 'سفر' }],
  ['POST', '/api/reading-extra', { day: D, extra: 1 }],
  ['POST', '/api/complete', { day: D }], ['POST', '/api/focus', { focus: null }], ['POST', '/api/rest', { extend: true }],
  ['POST', '/api/finish', { day: D, hifz: true, target: 40 }], ['POST', '/api/excuses', { from: D, to: D, kind: 'travel', details: 'سفر' }],
  ['POST', '/api/excuses/end', { id: 'x' }], ['POST', '/api/undo', { day: D }], ['POST', '/api/name', { name: 'n' }], ['POST', '/api/rabt', { rabtDays: 20, strongRabt: 15, split: true }], ['POST', '/api/strong-rabt', { days: 20 }], ['POST', '/api/review-days', { days: 7 }],
  ['POST', '/api/admin/invite', { email: 'z@x.test', action: 'add', reason: 'r' }], ['POST', '/api/admin/user', { userId: 'x', action: 'suspend', reason: 'r' }],
  ['POST', '/api/admin/cancel', { userId: 'x', day: D, reason: 'r' }], ['POST', '/api/admin/publish', { kind: 'hijri', value: 0, reason: 'r' }],
  ['POST', '/api/admin/role', { userId: 'x', role: 'both', reason: 'r' }],
  ['POST', '/api/admin/supervise', { studentId: 'x', supervisorId: 'y', action: 'link', reason: 'r' }],
  ['POST', '/api/supervisors/invite', { email: 'z@x.test' }], ['POST', '/api/supervisors/cancel', { supervisorId: 'x' }],
  ['POST', '/api/supervision/answer', { studentId: 'x', accept: true }], ['POST', '/api/share-reasons', { share: true }],
  ['POST', '/api/notes', { studentId: 'x', text: 'n' }], ['POST', '/api/notes/read', { id: 1 }], ['POST', '/api/role', { role: 'both' }],
  ['POST', '/api/import', { config: CONFIG, source: 'test', rows: [] }], ['POST', '/api/pledge', { version: 1 }],
];
const READS = ['/api/me', '/api/log', '/api/legacy', '/api/export', '/api/excuses', '/api/stats', '/api/page?n=1', '/api/students', '/api/supervision'];
/** A follower's reads of one student: 404 unless linked, tested in supervision.test.ts. */
const STUDENT_READS = ['/api/students/log?id=x', '/api/students/stats?id=x', '/api/students/page?id=x&n=1', '/api/students/notes?id=x'];
const TABLES = ['users', 'plan_state', 'configs', 'days', 'memorized', 'events', 'idempotency', 'excuses'];

async function ready() {
  const w = new World(), u = await w.user('a');
  await u.setup(CONFIG, [{ fromPage: 1, toPage: 20 }]);
  return { w, u };
}
const dump = (w: World, id?: string) => TABLES.map((t) =>
  w.sql(`SELECT * FROM ${t}`).filter((r) => id === undefined || (r.user_id ?? r.id) === id));

afterEach(() => { vi.restoreAllMocks(); });

describe('the lists above cover every route', () => {
  it('tests every endpoint', () => {
    expect([...WRITES.map(([m, p]) => `${m} ${p}`), ...[...READS, ...STUDENT_READS].map((p) => `GET ${p.split('?')[0]}`), 'GET /api/admin/overview'].sort())
      .toEqual(ENDPOINTS.map((e) => `${e.method} ${e.path}`).sort());
  });
});

describe('session', () => {
  it('every route refuses no session, a made-up one, an expired one and a logged-out one', async () => {
    const { w, u } = await ready();
    const before = dump(w);
    const attempt = async (cookie: string) => {
      const c = Object.assign(Object.create(Object.getPrototypeOf(u)), u, { cookie }) as Client;
      for (const p of [...READS, ...STUDENT_READS]) expect((await c.get(p)).body).toEqual({ error: 'unauthenticated' });
      for (const [m, p, b] of WRITES) expect((await c.call(m, p, b)).body).toEqual({ error: 'unauthenticated' });
    };
    await attempt('');
    await attempt(`__Host-session=${'A'.repeat(43)}`);
    await attempt(`__Host-session=' OR 1=1 --`);
    await attempt(u.cookie.replace('__Host-', '')); // without the prefix it is another cookie
    // The stored hash is not a session.
    await attempt(`__Host-session=${w.sql('SELECT token_hash AS t FROM sessions')[0].t}`);
    expect(dump(w)).toEqual(before);
    expect((await u.post('/auth/logout')).status).toBe(204);
    await attempt(u.cookie);
  });

  it('expires after 30 days', async () => {
    const { w, u } = await ready();
    w.now += 30 * 24 * HOUR;
    expect((await u.get('/api/me')).status).toBe(401);
  });

  it('stores only a hash, in a __Host- HttpOnly Secure Lax cookie, new at each login', async () => {
    const w = new World();
    w.invite('a@x.test');
    const r = await w.googleLogin();
    const set = r.headers.getSetCookie().find((c) => c.startsWith('__Host-session='))!;
    for (const part of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']) expect(set).toContain(part);
    expect(set).not.toContain('Domain');
    const token = set.split(';')[0]!.split('=')[1]!;
    expect(JSON.stringify(w.sql('SELECT * FROM sessions'))).not.toContain(token);
    await w.googleLogin();
    expect(w.sql('SELECT count(*) AS n FROM sessions')[0].n).toBe(2);
    expect(w.sql('SELECT count(*) AS n FROM users')[0].n).toBe(1);
  });
});

describe('one user cannot reach another', () => {
  it('no route reads or changes anything of the other user, whatever it names', async () => {
    const w = new World(), a = await w.user('alpha'), b = await w.user('beta');
    await a.setup(CONFIG, [{ fromPage: 1, toPage: 20 }]);
    await b.setup(CONFIG, []);
    await a.post('/api/name', { name: 'alpha' });
    await a.doAll();
    const key = randomUUID();
    await a.post('/api/excuse', { day: D, reason: 'سفر' }, { key });
    const before = dump(w, a.id);

    for (const [m, p, body] of WRITES) {
      w.now += 20_000; // within the calls allowed in a minute
      // A's id anywhere is refused, and without it B acts on B alone.
      for (const id of ['userId', 'user_id', 'sub', 'email']) {
        // Naming a target is part of the admin routes, which refuse anyone else.
        const r = await b.call(m, p, { ...body, [id]: a.id });
        // A student's invitation names a follower by address: A's id there finds no follower.
        if (p === '/api/supervisors/invite' && id === 'email') expect(r.body).toEqual({ error: 'not_found' });
        else expect(r.body).toEqual({ error: id in body || /^\/api\/(admin|import)/.test(p) ? 'forbidden' : 'bad_request' });
      }
      await b.call(m, p, body);
      expect((await b.call(m, `${p}?userId=${a.id}`, body)).status).toBe(/^.api.(admin|import)/.test(p) ? 403 : 400);
    }
    // A's idempotency key means nothing to B.
    expect(JSON.stringify((await b.post('/api/excuse', { day: D, reason: 'سفر' }, { key })).body)).not.toContain('alpha');
    for (const p of READS) {
      expect(JSON.stringify((await b.get(p)).body)).not.toMatch(new RegExp(`alpha|${a.id}`));
      expect((await b.get(`${p}${p.includes('?') ? '&' : '?'}userId=${a.id}`)).status).toBe(400);
      expect((await b.call('GET', p, undefined, { headers: { 'X-User-Id': a.id } })).status).toBe(200);
    }
    // A's CSRF token does not work with B's session.
    expect((await b.post('/api/complete', { day: D }, { headers: { 'X-CSRF-Token': a.csrf } })).body).toEqual({ error: 'forbidden' });
    expect(dump(w, a.id)).toEqual(before);
    expect((await a.me()).name).toBe('alpha');
  });
});

describe('forged input', () => {
  it.each([
    ['time', { day: D, at: 1 }], ['verdict', { day: D, verdict: 'done' }], ['list', { day: D, hifz: [] }],
    ['misses', { day: D, misses: 0 }], ['now', { day: D, now: 0 }],
  ])('refuses a client %s', async (_n, body) => {
    const { u } = await ready();
    expect((await u.post('/api/complete', body)).body).toEqual({ error: 'bad_request' });
  });

  it('ignores clock headers: the server clock decides', async () => {
    const { w, u } = await ready();
    await u.doAll();
    w.now = boundsOf(D, place).dhuhr;
    const old = new Date(w.now - 5 * HOUR).toUTCString();
    expect((await u.post('/api/complete', { day: D }, { headers: { Date: old, 'X-Time': old } })).body).toEqual({ error: 'closed' });
  });

  it.each([['yesterday', addDays(D, -1)], ['tomorrow', addDays(D, 1)]])('refuses to close %s', async (_n, day) => {
    const { u } = await ready();
    for (const [p, b] of [['done', { day, wird: 'hifz' }], ['excuse', { day, reason: 'سفر' }], ['complete', { day }]] as const) {
      expect((await u.post(`/api/${p}`, b)).body).toEqual({ error: 'closed' });
    }
  });

  it.each([
    ['array', '[]'], ['null', 'null'], ['text', '"x"'], ['broken', '{"day":'], ['empty', ''], ['missing field', '{}'],
    ['not a day', '{"day":"2026-02-30"}'], ['number day', '{"day":20261202}'], ['sql', `{"day":"2026-12-02' OR 1=1 --"}`],
    ['__proto__', '{"__proto__":{"day":"2026-12-02"}}'], ['nested', '{"day":{"a":1}}'],
  ])('refuses a body that is %s', async (_n, raw) => {
    const { w, u } = await ready();
    const before = dump(w);
    expect((await u.post('/api/complete', null, { raw })).body).toEqual({ error: 'bad_request' });
    expect(dump(w).slice(0, 6)).toEqual(before.slice(0, 6));
  });

  it('refuses other content types, bad UTF-8, bodies that are too large and unknown wirds', async () => {
    const { u } = await ready();
    expect((await u.post('/api/complete', { day: D }, { headers: { 'Content-Type': 'text/plain' } })).status).toBe(400);
    const big = JSON.stringify({ day: 'x'.repeat(17_000) });
    expect((await u.post('/api/complete', null, { raw: big })).body).toEqual({ error: 'too_large' });
    expect((await u.post('/api/complete', null, { raw: big, headers: { 'Content-Length': '5' } })).body).toEqual({ error: 'too_large' });
    for (const wird of ['__proto__', 'constructor', '', 1, null]) {
      expect((await u.post('/api/done', { day: D, wird })).body).toEqual({ error: 'bad_request' });
    }
  });

  it('refuses a missing or malformed idempotency key, and malformed log cursors', async () => {
    const { u } = await ready();
    for (const k of [null, '', 'x', `${randomUUID()}x`]) {
      expect((await u.post('/api/excuse', { day: D, reason: 'سفر' }, { headers: { 'Idempotency-Key': k } })).body).toEqual({ error: 'bad_request' });
    }
    for (const q of ['before=x', 'before=2026-13-01', `before='--`, 'before=2026-01-01&before=2026-01-02', 'limit=9']) {
      expect((await u.get(`/api/log?${q}`)).body).toEqual({ error: 'bad_request' });
    }
  });

  it('unknown routes and wrong methods are refused', async () => {
    const { u } = await ready();
    expect((await u.get('/api/nothing')).status).toBe(404);
    expect((await u.get('/api/complete')).status).toBe(405);
    expect((await u.post('/api/admin/approve', {})).status).toBe(404);
    expect((await u.call('GET', '/api')).status).toBe(404);
  });

  it('takes nothing from Google but the address, and a written name is only ever data', async () => {
    const w = new World();
    w.invite('a@x.test');
    const name = `<script>alert(1)</script>'); DROP TABLE users;--`;
    const r = await w.googleLogin({ name, picture: 'https://x.test/p.png', given_name: 'G' });
    const cookie = r.headers.getSetCookie().find((c) => c.startsWith('__Host-session='))!.split(';')[0]!;
    const me = await w.request('/api/me', { headers: { Cookie: cookie } });
    expect(me.headers.get('Content-Type')).toContain('application/json');
    expect(me.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect((await me.json() as { name: string }).name).toBe('');
    expect(JSON.stringify(w.sql('SELECT * FROM users'))).not.toMatch(/script|x\.test\/p|"G"/);
    const u = await w.login('a', 'sub-a');
    expect((await u.post('/api/name', { name })).body).toMatchObject({ name });
    expect(w.sql('SELECT name FROM users')).toEqual([{ name }]);
    // Signing in again keeps the written name.
    await w.login('a', 'sub-a');
    expect(w.sql('SELECT name FROM users')).toEqual([{ name }]);
  });

  it('the first name is free, then two changes in any 30 days', async () => {
    const w = new World(), u = await w.user('a'), DAY = 86_400_000;
    expect((await u.post('/api/name', { name: 'أول' })).status).toBe(200); // 4 Dec, not counted
    w.now += 6 * DAY; expect((await u.post('/api/name', { name: 'ثان' })).status).toBe(200); // 10 Dec
    w.now += 10 * DAY; expect((await u.post('/api/name', { name: 'ثالث' })).status).toBe(200); // 20 Dec
    w.now += 5 * DAY; expect((await u.post('/api/name', { name: 'رابع' })).body).toEqual({ error: 'name_limit' }); // 25 Dec
    expect((await u.post('/api/name', { name: 'ثالث' })).status).toBe(200); // the same name writes nothing
    w.now += 15 * DAY; const again = await w.login('a'); // the 30-day session has ended
    expect((await again.post('/api/name', { name: 'رابع' })).status).toBe(200); // 9 Jan: 10 Dec has left the window
    expect(w.sql('SELECT name FROM users')).toEqual([{ name: 'رابع' }]);
  });

  it('a name is 1 to 50 characters of text', async () => {
    const w = new World(), u = await w.user('a');
    for (const name of ['', '   ', 5, null, 'x'.repeat(51), 'a\u0000b']) expect((await u.post('/api/name', { name })).body).toEqual({ error: 'bad_request' });
    expect((await u.post('/api/name', { name: '  عبد\n الله ' })).body).toMatchObject({ name: 'عبد الله' });
    expect((await u.post('/api/name', { name: 'x'.repeat(50) })).status).toBe(200);
  });
});

describe('CSRF', () => {
  const bad: [string, Record<string, string | null>][] = [
    ['no origin', { Origin: null }], ['another origin', { Origin: 'https://evil.example' }], ['null origin', { Origin: 'null' }],
    ['a longer origin', { Origin: `${ORIGIN}.evil.example` }], ['http', { Origin: 'http://app.example' }],
    ['no token', { 'X-CSRF-Token': null }], ['wrong token', { 'X-CSRF-Token': 'A'.repeat(43) }],
    ['cross-site fetch', { 'Sec-Fetch-Site': 'cross-site' }], ['same-site subdomain', { 'Sec-Fetch-Site': 'same-site' }],
  ];
  it.each(bad)('every write refuses %s', async (_n, headers) => {
    const { w, u } = await ready();
    const before = dump(w);
    for (const [m, p, b] of [...WRITES, ['POST', '/auth/logout', {}] as [string, string, object]]) {
      expect((await u.call(m, p, b, { headers })).body).toEqual({ error: 'forbidden' });
    }
    expect(dump(w)).toEqual(before);
  });

  it('accepts the app itself', async () => {
    const { u } = await ready();
    expect((await u.post('/api/done', { day: D, wird: 'hifz' }, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status).toBe(200);
  });
});

describe('Google login', () => {
  const failed = async (w: World, r: Response, code = 'unauthenticated') => {
    expect(r.status).toBe(302);
    expect(r.headers.get('Location')).toBe(`/?error=${code}`);
    expect(r.headers.getSetCookie().some((c) => c.startsWith('__Host-session='))).toBe(false);
    for (const t of ['users', 'sessions']) expect(w.sql(`SELECT * FROM ${t}`)).toEqual([]);
  };
  const invited = () => { const w = new World(); w.invite('a@x.test'); return w; };

  it('uses code, PKCE S256, state and nonce', async () => {
    const w = invited();
    const r = await w.request('/auth/login');
    const q = new URL(r.headers.get('Location')!).searchParams;
    expect(Object.fromEntries(q)).toMatchObject({
      client_id: CLIENT, response_type: 'code', code_challenge_method: 'S256', redirect_uri: `${ORIGIN}/auth/callback`,
      scope: 'openid email', // no profile: Google's name and picture are never asked for
    });
    for (const k of ['state', 'nonce', 'code_challenge']) expect(q.get(k)).toMatch(/^[\w-]{43}$/);
    expect((await w.googleLogin()).headers.get('Location')).toBe('/');
    const sent = w.tokenRequests[0]!, digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sent.get('code_verifier')!));
    expect(Buffer.from(digest).toString('base64url')).toBe(w.lastChallenge);
    expect(sent.get('grant_type')).toBe('authorization_code');
  });

  it('matches the invite in lower case', async () => {
    const w = invited();
    expect((await w.googleLogin({ email: ' A@X.Test ' })).headers.get('Location')).toBe('/');
  });

  it.each([
    ['another application', { aud: 'other-client' }], ['several audiences', { aud: [CLIENT, 'other-client'] }],
    ['another authorized party', { azp: 'other-client' }], ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: Date.parse('2026-12-02T09:59:00Z') / 1000 }], ['no expiry', { exp: undefined }], ['a wrong nonce', { nonce: 'x' }], ['no nonce', { nonce: undefined }],
    ['an unverified email', { email_verified: false }], ['a text flag', { email_verified: 'true' }], ['no email', { email: undefined }],
    ['no sub', { sub: undefined }], ['a development sub', { sub: 'dev:admin' }],
  ])('refuses %s', async (_n, claims) => {
    const w = invited();
    await failed(w, await w.googleLogin(claims));
  });

  it('refuses a token signed by someone else, a wrong state, a missing cookie and a failed exchange', async () => {
    const w = invited();
    await failed(w, await w.googleLogin({}, { foreignKey: true }));
    await failed(w, await w.googleLogin({}, { state: 'x' }));
    await failed(w, await w.googleLogin({}, { cookie: null }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await failed(w, await w.request('/auth/callback?error=access_denied'));
    expect(errors).not.toHaveBeenCalled();
  });

  it('refuses a login that took too long', async () => {
    const w = invited();
    const start = await w.request('/auth/login');
    const cookie = start.headers.get('Set-Cookie')!.split(';')[0]!;
    w.now += 601_000;
    await failed(w, await w.request(`/auth/callback?code=x&state=${cookie.split('=')[1]!.split('.')[0]}`, { headers: { Cookie: cookie } }));
  });

  it('refuses the uninvited and stores nothing about them', async () => {
    const w = invited();
    await failed(w, await w.googleLogin({ email: 'b@x.test' }), 'not_invited');
  });

  it('refuses a revoked invite at the first login', async () => {
    const w = invited();
    w.revoke('a@x.test');
    await failed(w, await w.googleLogin(), 'not_invited');
  });

  it('knows a user by sub: an email change keeps the account, and a reused email does not open it', async () => {
    const w = invited();
    await w.googleLogin();
    expect((await w.googleLogin({ email: 'new@x.test' })).headers.get('Location')).toBe('/');
    expect(w.sql('SELECT sub, email, invite_email FROM users')).toEqual([{ sub: 'sub-a', email: 'new@x.test', invite_email: 'a@x.test' }]);
    expect((await w.googleLogin({ sub: 'sub-thief' })).headers.get('Location')).toBe('/?error=not_invited');
  });

  it('the first admin is the configured sub, not an email', async () => {
    const w = new World();
    expect((await (await w.user('boss', 'admin-sub')).me()).isAdmin).toBe(true);
    expect((await (await w.user('other')).me()).isAdmin).toBe(false);
    const none = new World(undefined, { ADMIN_SUB: '' });
    none.invite('a@x.test');
    await none.googleLogin({ sub: undefined });
    expect(none.sql('SELECT * FROM users')).toEqual([]);
  });

  it('limits login attempts by address', async () => {
    const w = new World();
    const statuses = [];
    for (let i = 0; i < 22; i++) statuses.push((await w.request('/auth/login')).status);
    expect(statuses.slice(0, 20)).toEqual(Array(20).fill(302));
    expect(statuses.slice(20)).toEqual([429, 429]);
    w.now += 60_000;
    expect((await w.request('/auth/login')).status).toBe(302);
  });

  it('limits each user, and asks the platform limiter too', async () => {
    const { w, u } = await ready();
    w.now += 60_000;
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await u.get('/api/log')).status;
    expect(last).toBe(429);
    const other = await w.user('other');
    expect((await other.get('/api/log')).status).toBe(200);
    w.env.USER_LIMITER = { limit: async () => ({ success: false }) } as unknown as RateLimit;
    expect((await other.get('/api/log')).body).toEqual({ error: 'rate_limited' });
  });
});

describe('revoked', () => {
  it('revoking kills sessions at once; a new login can only see the state and export', async () => {
    const { w, u } = await ready();
    w.revoke('a@x.test');
    expect((await u.get('/api/me')).status).toBe(401);
    const v = await w.login('a');
    expect(await v.me()).toMatchObject({ state: 'revoked', today: null });
    const before = dump(w);
    for (const [m, p, b] of WRITES) {
      expect((await v.call(m, p, b)).body).toEqual({ error: 'forbidden' });
    }
    expect((await v.get('/api/log')).body).toEqual({ error: 'forbidden' });
    w.now += 10 * 24 * HOUR; // nothing is counted against a revoked user
    expect((await v.me()).misses).toEqual([]);
    expect(dump(w)).toEqual(before);
    expect((await v.get('/api/export')).body.days).toHaveLength(1);
  });

  it('counts the revoked time as suspended, with no miss, and the same wird waits', async () => {
    const { w, u } = await ready();
    const wird = (await u.me()).today!;
    w.revoke('a@x.test');
    w.now += 10 * 24 * HOUR;
    w.restore('a@x.test');
    const me = await (await w.login('a')).me();
    expect(me).toMatchObject({ state: 'active', misses: [], chancesLeft: 4 });
    expect([me.today!.review, me.today!.hifz, me.today!.isRepeat]).toEqual([wird.review, wird.hifz, true]);
    const days = w.sql('SELECT verdict FROM days WHERE verdict IS NOT NULL');
    expect(days.length).toBeGreaterThanOrEqual(9);
    expect(new Set(days.map((d) => d.verdict))).toEqual(new Set(['suspended']));
  });

  it('a miss after the invite is restored counts again', async () => {
    const { w } = await ready();
    w.revoke('a@x.test');
    w.now += 3 * 24 * HOUR;
    w.restore('a@x.test');
    const v = await w.login('a'), day = (await v.me()).today!.day;
    w.now = boundsOf(addDays(day, 1), place).dhuhr;
    expect((await v.me()).misses).toEqual([addDays(day, 1)]);
  });
});

describe('the shared quota', () => {
  it('an unchanged config writes nothing, and changes are bounded', async () => {
    const { w, u } = await ready();
    const before = dump(w);
    for (let i = 0; i < 20; i++) expect((await u.post('/api/config', CONFIG)).status).toBe(200);
    expect(dump(w)).toEqual(before);
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await u.post('/api/config', { ...CONFIG, fajrAdjust: i + 1 })).status);
    expect(codes).toEqual([...Array(10).fill(200), 429, 429]);
    w.now += 25 * HOUR;
    expect((await u.post('/api/config', { ...CONFIG, fajrAdjust: 20 })).status).toBe(200);
  });
  it('switching the surah choice is bounded too', async () => {
    const { w, u } = await ready();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await u.post('/api/focus', { focus: { kind: 'surah', number: 60 + i } })).status);
    expect(codes.slice(9)).toEqual([200, 429, 429]);
    expect(w.sql(`SELECT count(*) AS n FROM events WHERE kind = 'focus_asked'`)[0].n).toBe(10);
  });
  it('repeating a recorded action writes nothing', async () => {
    const { w, u } = await ready();
    await u.post('/api/done', { day: D, wird: 'review' });
    const before = dump(w);
    for (let i = 0; i < 5; i++) await u.post('/api/done', { day: D, wird: 'review' });
    expect(dump(w)).toEqual(before);
  });
  it('limits exports', async () => {
    const { u } = await ready();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await u.get('/api/export')).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });
  it('reads the standing through its small index', async () => {
    const { w } = await ready();
    for (const sql of [`SELECT kind, day FROM events INDEXED BY events_standing WHERE user_id = 'x' AND kind IN ('missed', 'suspended', 'reopened', 'miss_cancelled') ORDER BY id`,
      `SELECT user_id, kind, day FROM events INDEXED BY events_standing WHERE kind IN ('missed', 'suspended', 'reopened', 'miss_cancelled') ORDER BY id`]) {
      expect(JSON.stringify(w.sql(`EXPLAIN QUERY PLAN ${sql}`))).toContain('events_standing');
    }
  });
  it('a long revocation settles in one request, and cannot block the cron', async () => {
    const { w, u } = await ready();
    w.revoke('a@x.test');
    w.now += 58 * 24 * HOUR;
    w.restore('a@x.test');
    const v = await w.login('a');
    w.db.statements = 0;
    expect((await v.me()).state).toBe('active');
    expect(w.db.statements).toBeLessThanOrEqual(45);
    void u;
  });
  it('a run that dies on one account moves on to the others', async () => {
    const { w, u } = await ready();
    w.sql('UPDATE plan_state SET next_due = 1 WHERE user_id = ?', u.id);
    w.sql(`UPDATE plan_state SET cycle = '[]' WHERE user_id = ?`, u.id);
    w.db.beforeBatch = async () => { throw new Error('killed'); };
    await w.cron().catch(() => {});
    w.db.beforeBatch = null;
    expect(w.sql('SELECT next_due FROM plan_state WHERE user_id = ?', u.id)[0].next_due).toBeGreaterThan(w.now);
  });
  it('refuses a non-admin import before reading its body', async () => {
    const { u } = await ready();
    expect((await u.call('POST', '/api/import', undefined, { raw: '{not json' })).body).toEqual({ error: 'forbidden' });
  });
});

describe('accounts are never deleted', () => {
  it('has no route and the database refuses it', async () => {
    const { w, u } = await ready();
    expect((await u.call('DELETE', '/api/account', { confirm: 'a@x.test' })).status).toBe(404);
    expect(() => w.sql('DELETE FROM users')).toThrow();
    expect(() => w.sql('DELETE FROM invites')).toThrow(/invite_in_use/);
    expect((await u.me()).state).toBe('active');
  });
});

describe('database protection', () => {
  it('events cannot be changed, deleted or replaced', async () => {
    const { w } = await ready();
    expect(() => w.sql(`UPDATE events SET at = 0`)).toThrow(/append_only/);
    expect(() => w.sql(`DELETE FROM events`)).toThrow(/append_only/);
    expect(() => w.sql(`INSERT OR REPLACE INTO events (id, user_id, at, kind, day) SELECT id, user_id, 0, 'done', day FROM events`)).toThrow();
  });

  it('a day keeps its list and bounds, a closed day keeps everything, and there is one row per day', async () => {
    const { w, u } = await ready();
    for (const set of ['dhuhr_at = dhuhr_at + 1', 'fajr_at = fajr_at + 1', 'start_at = 0', `assignment = '{}'`, 'is_repeat = 1', `day = '2000-01-01'`]) {
      expect(() => w.sql(`UPDATE days SET ${set}`)).toThrow(/day_fixed/);
    }
    expect(() => w.sql('DELETE FROM days')).toThrow(/append_only/);
    expect(() => w.sql('INSERT INTO days SELECT * FROM days')).toThrow(/UNIQUE/);
    expect(() => w.sql('INSERT OR REPLACE INTO days SELECT * FROM days')).toThrow(/UNIQUE/);
    await u.finish();
    expect(() => w.sql(`UPDATE days SET verdict = 'missed'`)).toThrow(/day_fixed/);
    expect(() => w.sql(`UPDATE days SET verdict = NULL, closed_at = NULL`)).toThrow(/day_fixed/);
  });

  it('audit rows and pledge texts are append-only, and an audit row needs a reason', async () => {
    const { w } = await ready();
    w.sql(`INSERT INTO admin_actions (at, admin_id, action, reason) VALUES (1, 'x', 'y', 'because')`);
    expect(() => w.sql('UPDATE admin_actions SET reason = 1')).toThrow(/append_only/);
    expect(() => w.sql('DELETE FROM admin_actions')).toThrow(/append_only/);
    expect(() => w.sql(`INSERT INTO admin_actions (at, admin_id, action, reason) VALUES (1, 'x', 'y', ' ')`)).toThrow();
    expect(() => w.sql(`UPDATE pledge_texts SET text = 'x'`)).toThrow(/append_only/);
  });
});

describe('dev login', () => {
  const go = (w: World, path = '/auth/dev', origin = 'http://localhost:8787') => w.request(path, {}, origin);

  it('works locally and /auth/login leads to it', async () => {
    const w = new World(undefined, { ...LOCAL, GOOGLE_CLIENT_ID: '', ADMIN_SUB: 'dev:admin' });
    expect((await go(w, '/auth/login')).headers.get('Location')).toBe('/auth/dev');
    const r = await go(w, '/auth/dev?user=admin');
    expect(r.status).toBe(302);
    const cookie = r.headers.get('Set-Cookie')!.split(';')[0]!;
    const me = await w.request('/api/me', { headers: { Cookie: cookie } }, 'http://localhost:8787');
    expect(await me.json()).toMatchObject({ state: 'setup', isAdmin: true, name: '' });
    // The same database and cookie are worthless in production.
    w.env.APP_ORIGIN = ORIGIN;
    expect((await w.request('/api/me', { headers: { Cookie: cookie } }, ORIGIN)).status).toBe(401);
  });

  it.each([
    ['no variable', { APP_ORIGIN: LOCAL.APP_ORIGIN }, 'http://localhost:8787'],
    ['another value', { ...LOCAL, DEV_LOGIN: 'true' }, 'http://localhost:8787'],
    ['a production host', { ...LOCAL, APP_ORIGIN: ORIGIN }, ORIGIN],
    ['a production host with a local origin variable', LOCAL, ORIGIN],
    ['a production origin reached as localhost', { ...LOCAL, APP_ORIGIN: ORIGIN }, 'http://localhost:8787'],
    ['a name that looks local', LOCAL, 'https://localhost.evil.example'],
    ['a workers.dev host', LOCAL, 'https://tikrar-personal.x.workers.dev'],
  ])('is refused with %s', async (_n, env, origin) => {
    const w = new World(undefined, env);
    const r = await go(w, '/auth/dev', origin);
    expect(r.status).toBe(404);
    expect(r.headers.get('Set-Cookie')).toBeNull();
    for (const t of ['users', 'sessions', 'invites']) expect(w.sql(`SELECT * FROM ${t}`)).toEqual([]);
  });

  it('a Host header cannot make a production request local', async () => {
    const w = new World(undefined, { ...LOCAL, APP_ORIGIN: ORIGIN });
    expect((await w.request('/auth/dev', { headers: { 'X-Forwarded-Host': 'localhost', Host: 'localhost' } }, ORIGIN)).status).toBe(404);
  });

  it('is not enabled by the deployed configuration', () => {
    const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').replace(/^\s*#.*$/gm, '');
    expect(toml).not.toMatch(/DEV_LOGIN|SECRET|ADMIN_SUB|GOOGLE/);
    // The public address is the only variable, and it can never be a local one.
    const vars = /\[vars\]([^[]*)/.exec(toml)![1]!.trim();
    expect(vars).toMatch(/^APP_ORIGIN = "https:\/\/[a-z0-9.-]+\.workers\.dev"$/);
    expect(toml.match(/vars/g)).toHaveLength(1);
  });
});

describe('responses', () => {
  it('carry the security headers everywhere, errors included', async () => {
    const { w, u } = await ready();
    for (const r of [await w.request('/'), await w.request('/api/me'), await w.request('/auth/nothing'), await w.request('/api/cities'), await w.request('/auth/login')]) {
      const csp = r.headers.get('Content-Security-Policy')!;
      expect(csp).toContain(`default-src 'none'`);
      // One outside origin, for reading only: Muhammad Ayyub's ayah files, downloaded to the device (owner, Dec 6).
      expect(csp).toContain(`connect-src 'self' https://everyayah.com;`);
      expect(csp.replace(' https://everyayah.com;', ';')).not.toMatch(/unsafe|\*|https?:/);
      expect(r.headers.get('X-Frame-Options')).toBe('DENY');
      // The microphone only for this site (recordings stay on the device); camera and location never.
      expect(r.headers.get('Permissions-Policy')).toBe('camera=(), microphone=(self), geolocation=(), payment=()');
      expect(r.headers.get('Strict-Transport-Security')).toBeTruthy();
    }
    expect((await u.get('/api/me')).headers.get('Cache-Control')).toBe('no-store');
    expect((await u.get('/api/export')).headers.get('Cache-Control')).toBe('no-store');
  });

  it('cities are public, cacheable and all usable', async () => {
    const r = await new World().request('/api/cities');
    expect(r.headers.get('Cache-Control')).toBe('public, max-age=86400');
    const cities = await r.json() as typeof CITIES;
    expect(Object.keys(cities[0]!)).toEqual(['id', 'name', 'latitude', 'longitude', 'timeZone', 'method']);
    expect(new Set(cities.map((c) => c.id)).size).toBe(cities.length);
    for (const c of cities) for (const day of ['2026-12-21', '2027-06-21']) {
      const b = boundsOf(day, placeOf({ ...CONFIG, cityId: c.id, method: c.method } as Config));
      const hour = (ms: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: c.timeZone, hour: 'numeric', hourCycle: 'h23' }).format(ms));
      expect([c.id, hour(b.fajr) >= 1 && hour(b.fajr) <= 7, hour(b.dhuhr) >= 11 && hour(b.dhuhr) <= 14]).toEqual([c.id, true, true]);
    }
  });

  it('a failure says nothing, and the log holds no personal data', async () => {
    const { w, u } = await ready();
    const lines: unknown[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a) => { lines.push(...a); });
    w.db.beforeBatch = async () => { throw new Error(`secret detail a@x.test ${u.id}`); };
    expect(await (await w.request('/api/me', { headers: { Cookie: u.cookie } })).text()).toBe('{"error":"server"}');
    expect(lines).toEqual(['server_error', '/api/me', 'Error']);
  });

  it('a remembered reply is never stored with the CSRF token', async () => {
    const { w, u } = await ready();
    const key = randomUUID();
    const a = await u.post('/api/done', { day: D, wird: 'hifz' }, { key });
    expect(a.body.csrf).toBe(u.csrf);
    expect(JSON.stringify(w.sql('SELECT * FROM idempotency'))).not.toContain(u.csrf);
    const again = await w.login('a');
    const b = await again.post('/api/done', { day: D, wird: 'hifz' }, { key });
    expect(b.body.csrf).toBe(again.csrf);
    expect({ ...b.body, csrf: '' }).toEqual({ ...a.body, csrf: '' });
  });
});

describe('cost', () => {
  it('reports CPU and queries per /api/me', async () => {
    const w = new World(), u = await w.user('a');
    await u.setup(CONFIG, [{ fromPage: 1, toPage: 600 }]);
    const measure = async (n: number, before?: () => void) => {
      let ms = 0;
      for (let i = 0; i < n; i++) {
        before?.();
        const t = performance.now();
        await u.get('/api/me');
        ms += performance.now() - t;
      }
      return (ms / n).toFixed(2);
    };
    await measure(50);
    w.now += 61_000;
    w.db.statements = 0;
    await u.get('/api/me');
    const queries = w.db.statements;
    const steady = await measure(100);
    w.now += 61_000;
    let day = 0;
    for (let i = 0; i < 4; i++) { await u.finish(); w.now = (await u.me()).today!.fajr; await u.me(); w.now += 61_000; }
    const opening = await measure(1, () => { w.now = boundsOf(addDays(D, 4 + day++), place).dhuhr; });
    w.now = boundsOf(addDays(D, 20), place).dhuhr;
    const absence = await measure(1);
    console.log(`Wall ms per /api/me, all in process including SQLite (an upper bound for CPU): steady ${steady}, settle+open ${opening}, 15-day absence ${absence}; ${queries} queries`);
    expect(queries).toBeLessThanOrEqual(15);
    expect(Number(steady)).toBeLessThan(20);
  });
});
