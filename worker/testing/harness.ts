import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import type { Me } from '../../src/shared/api';
import { handle, runCron } from '../app';
import type { Deps, Env } from '../env';
import { FakeD1 } from './d1';

export const ORIGIN = 'https://app.example';
export const CLIENT = 'client-id';
export const HOUR = 3_600_000;
export const CONFIG = {
  cityId: 'cairo', method: 'Egyptian', fajrAdjust: 0, dhuhrAdjust: 0,
  dailyUnits: 2,
};

const google = await generateKeyPair('RS256');
const stranger = await generateKeyPair('RS256');
const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(google.publicKey), kid: 'k', alg: 'RS256' }] });

export interface Claims { [name: string]: unknown }
interface Reply { status: number; body: any; headers: Headers }
interface Extra { headers?: Record<string, string | null>; key?: string; raw?: string; method?: string; origin?: string }

export class World {
  readonly db = new FakeD1();
  private readonly address = randomUUID();
  now: number;
  readonly env: Env;
  readonly deps: Deps;
  tokenReply: () => Promise<Response> = async () => new Response('{}', { status: 400 });
  tokenRequests: URLSearchParams[] = [];
  lastChallenge = '';

  constructor(start = '2026-12-02T10:00:00Z', env: Partial<Env> = {}) {
    this.now = Date.parse(start);
    this.env = {
      DB: this.db as unknown as D1Database,
      ASSETS: { fetch: async () => new Response('<html></html>') } as unknown as Fetcher,
      APP_ORIGIN: ORIGIN, GOOGLE_CLIENT_ID: CLIENT, GOOGLE_CLIENT_SECRET: 'secret', ADMIN_SUB: 'admin-sub', TEST_PRIOR: 'allow', ...env,
    };
    this.deps = {
      now: () => this.now,
      fetch: async (_url, init) => { this.tokenRequests.push(new URLSearchParams(init.body as string)); return this.tokenReply(); },
      googleKeys: keys,
    };
  }

  invite(email: string) {
    this.db.sqlite.prepare('INSERT INTO invites (email, created_at) VALUES (?, ?)').run(email, this.now);
  }
  revoke(email: string) {
    this.db.sqlite.prepare('UPDATE invites SET revoked_at = ? WHERE email = ?').run(this.now, email);
  }
  restore(email: string) {
    this.db.sqlite.prepare('UPDATE invites SET revoked_at = NULL, restored_at = ? WHERE email = ?').run(this.now, email);
  }
  sql(text: string, ...args: (string | number | null)[]): any[] {
    return this.db.sqlite.prepare(text).all(...args).map((r) => ({ ...r }));
  }
  /** What the admin endpoints of a later phase will do: an event and a version step. */
  adminEvent(userId: string, kind: string, day: string) {
    this.db.sqlite.prepare('INSERT INTO events (user_id, at, kind, day) VALUES (?, ?, ?, ?)').run(userId, this.now, kind, day);
    this.db.sqlite.prepare('UPDATE plan_state SET version = version + 1, next_due = 0 WHERE user_id = ?').run(userId);
  }
  cron() { return runCron(this.env, this.deps); }

  request(path: string, init: RequestInit = {}, origin = this.env.APP_ORIGIN): Promise<Response> {
    const headers = new Headers(init.headers);
    // Login limits count per address; each world is its own visitor.
    if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', this.address);
    return handle(new Request(origin + path, { redirect: 'manual', ...init, headers }) as never, this.env, this.deps);
  }

  /** Runs the whole Google flow; returns the callback's response. */
  async googleLogin(claims: Claims = {}, o: { foreignKey?: boolean; state?: string; cookie?: string | null; audience?: string | string[] } = {}) {
    const start = await this.request('/auth/login');
    const target = new URL(start.headers.get('Location')!);
    this.lastChallenge = target.searchParams.get('code_challenge')!;
    const cookie = start.headers.get('Set-Cookie')!.split(';')[0]!;
    this.tokenReply = async () => {
      const base: Claims = {
        sub: 'sub-a', email: 'a@x.test', email_verified: true, name: 'A', nonce: target.searchParams.get('nonce'),
        iss: 'https://accounts.google.com', aud: o.audience ?? CLIENT, iat: Math.floor(this.now / 1000),
        exp: Math.floor(this.now / 1000) + 3600, ...claims,
      };
      for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k];
      const jwt = await new SignJWT(base as never).setProtectedHeader({ alg: 'RS256', kid: 'k' })
        .sign(o.foreignKey ? stranger.privateKey : google.privateKey);
      return Response.json({ id_token: jwt });
    };
    const state = o.state ?? target.searchParams.get('state')!;
    const sent = o.cookie === undefined ? cookie : o.cookie;
    return this.request(`/auth/callback?code=abc&state=${state}`, sent === null ? {} : { headers: { Cookie: sent } });
  }

  async user(name: string, sub = `sub-${name}`): Promise<Client> {
    const email = `${name}@x.test`;
    if (sub !== this.env.ADMIN_SUB && !this.sql('SELECT 1 FROM invites WHERE email = ?', email).length) this.invite(email);
    return this.login(name, sub);
  }
  async login(name: string, sub = `sub-${name}`): Promise<Client> {
    const reply = await this.googleLogin({ sub, email: `${name}@x.test`, name });
    const cookie = reply.headers.getSetCookie().find((c) => c.startsWith('__Host-session='))!.split(';')[0]!;
    const id = this.sql('SELECT id FROM users WHERE sub = ?', sub)[0].id as string;
    const client = new Client(this, cookie, id);
    client.csrf = (await client.me()).csrf;
    return client;
  }
}

export class Client {
  csrf = '';
  constructor(readonly world: World, readonly cookie: string, readonly id: string) {}

  async call(method: string, path: string, body?: unknown, x: Extra = {}): Promise<Reply> {
    const headers: Record<string, string> = { Cookie: this.cookie };
    if (method !== 'GET') {
      headers['Origin'] = ORIGIN;
      headers['X-CSRF-Token'] = this.csrf;
      headers['Idempotency-Key'] = x.key ?? randomUUID();
      headers['Content-Type'] = 'application/json';
    }
    for (const [k, v] of Object.entries(x.headers ?? {})) { if (v === null) delete headers[k]; else headers[k] = v; }
    const init: RequestInit = { method, headers };
    if (method !== 'GET') init.body = x.raw ?? JSON.stringify(body ?? {});
    const r = await this.world.request(path, init, x.origin);
    const text = await r.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, body: parsed, headers: r.headers };
  }
  get(path: string) { return this.call('GET', path); }
  post(path: string, body?: unknown, x?: Extra) { return this.call('POST', path, body, x); }
  async me(): Promise<Me> { return (await this.get('/api/me')).body; }

  async setup(config: object = CONFIG, prior: object[] = []): Promise<Me> {
    const r = await this.post('/api/setup', { config, prior });
    if (r.status !== 200) throw new Error(`setup ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
  /** Marks every required wird of the open day, or all but hifz. */
  async doAll(withHifz = true): Promise<string> {
    const t = (await this.me()).today!;
    for (const wird of ['repeat', 'rabt', 'review', 'hifz'] as const) {
      if (!t[wird].length || t.doneAt[wird] !== undefined || (wird === 'hifz' && !withHifz)) continue;
      const r = await this.post('/api/done', { day: t.day, wird });
      if (r.status !== 200) throw new Error(`done ${r.status} ${JSON.stringify(r.body)}`);
    }
    return t.day;
  }
  async finish(): Promise<Reply> { return this.post('/api/complete', { day: await this.doAll() }); }
}
