import type { AccountState, Role } from '../src/shared/api';
import { cookie, devLoginAllowed, HttpError, sameText, sha256, type Env } from './env';

/** The single place every API request passes through, in the order of the plan's rules. */

export const SESSION_COOKIE = '__Host-session';
const MAX_BODY = 16 * 1024;

export interface User {
  id: string; sub: string; email: string; name: string; nameChanges: number[]; exportedAt: number | null; createdAt: number; inviteEmail: string | null;
  isAdmin: boolean; revoked: boolean; role: Role; roleChosen: boolean;
}
export interface Session { user: User; csrf: string; tokenHash: string }

export interface Route {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  /** Account states that may call it. */
  states: readonly AccountState[];
  /** Allowed body fields; a body must have exactly these. Undefined means no body. */
  fields?: readonly string[];
  /** Body fields that may be left out (added later, so older apps still work). */
  optional?: readonly string[];
  /** Allowed query parameters. */
  query?: readonly string[];
  /** Every write needs Origin and CSRF; keyed ones an idempotency key as well. */
  keyed?: boolean;
  admin?: boolean;
  maxBody?: number;
  /** A lower limit for what reads a whole history. */
  limit?: 'export';
}
export interface Authorized { session: Session; body: Record<string, unknown>; key: string }

export const csrfOf = (token: string): Promise<string> => sha256(`csrf:${token}`);

interface SessionRow {
  user_id: string; sub: string; email: string; name: string; name_changes: string; exported_at: number | null; created_at: number; invite_email: string | null;
  invite: string | null; revoked_at: number | null; role: Role; role_chosen_at: number | null;
}

export async function readSession(request: Request, env: Env, now: number): Promise<Session | null> {
  const token = cookie(request, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT u.id AS user_id, u.sub, u.email, u.name, u.name_changes, u.exported_at, u.created_at, u.invite_email, u.role, u.role_chosen_at, i.email AS invite, i.revoked_at
     FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN invites i ON i.email = u.invite_email
     WHERE s.token_hash = ? AND s.expires_at > ?`).bind(tokenHash, now).first<SessionRow>();
  if (!row) return null;
  // A development account is never valid outside local development.
  if (row.sub.startsWith('dev:') && !devLoginAllowed(new URL(request.url), env)) return null;
  const isAdmin = !!env.ADMIN_SUB && row.sub === env.ADMIN_SUB;
  return {
    tokenHash, csrf: await csrfOf(token),
    user: {
      id: row.user_id, sub: row.sub, email: row.email, name: row.name, nameChanges: JSON.parse(row.name_changes) as number[], exportedAt: row.exported_at, createdAt: row.created_at, inviteEmail: row.invite_email,
      isAdmin, revoked: !isAdmin && (row.invite === null || row.revoked_at !== null), role: row.role, roleChosen: row.role_chosen_at !== null,
    },
  };
}

/** Fixed window per isolate: a first barrier that costs no database writes. */
const windows = new Map<string, number>();
let windowAt = 0;
export const LOCAL_LIMITS = { login: 20, user: 120, export: 3 };

export async function rateLimit(kind: 'login' | 'user' | 'export', id: string, env: Env, now: number): Promise<void> {
  const minute = Math.floor(now / 60_000);
  if (minute !== windowAt || windows.size > 10_000) { windows.clear(); windowAt = minute; }
  const key = `${kind}:${id}`, count = (windows.get(key) ?? 0) + 1;
  windows.set(key, count);
  if (count > LOCAL_LIMITS[kind]) throw new HttpError('rate_limited');
  const binding = kind === 'login' ? env.LOGIN_LIMITER : env.USER_LIMITER;
  if (binding && !(await binding.limit({ key })).success) throw new HttpError('rate_limited');
}

export async function checkCsrf(request: Request, env: Env, session: Session): Promise<void> {
  if (request.headers.get('Origin') !== env.APP_ORIGIN) throw new HttpError('forbidden');
  const site = request.headers.get('Sec-Fetch-Site');
  if (site !== null && site !== 'same-origin') throw new HttpError('forbidden');
  if (!await sameText(request.headers.get('X-CSRF-Token') ?? '', session.csrf)) throw new HttpError('forbidden');
}

async function readBody(request: Request, fields: readonly string[], optional: readonly string[], max: number): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('Content-Length') ?? 0) > max) throw new HttpError('too_large');
  if (!/^application\/json(;|$)/i.test(request.headers.get('Content-Type') ?? '')) throw new HttpError('bad_request');
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.byteLength) > max) { await reader.cancel(); throw new HttpError('too_large'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of chunks) { bytes.set(part, at); at += part.byteLength; }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)); } catch { throw new HttpError('bad_request'); }
  return exactFields(value, fields, optional);
}

export function exactFields(value: unknown, fields: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new HttpError('bad_request');
  const keys = Object.keys(value);
  if (!fields.every((f) => Object.hasOwn(value, f)) || !keys.every((k) => fields.includes(k) || optional.includes(k))) throw new HttpError('bad_request');
  return value as Record<string, unknown>;
}

export async function authorize(request: Request, env: Env, route: Route, now: number): Promise<Authorized> {
  const session = await readSession(request, env, now);
  if (!session) throw new HttpError('unauthenticated');
  await rateLimit('user', session.user.id, env, now);
  if (route.limit) await rateLimit(route.limit, session.user.id, env, now);
  // The other states are only known once the days are settled; see requireState.
  if (session.user.revoked && !route.states.includes('revoked')) throw new HttpError('forbidden');
  if (route.admin && !session.user.isAdmin) throw new HttpError('forbidden');
  for (const name of new URL(request.url).searchParams.keys()) {
    if (!route.query?.includes(name)) throw new HttpError('bad_request');
  }
  let key = '', body: Record<string, unknown> = {};
  if (route.method !== 'GET') {
    await checkCsrf(request, env, session);
    if (route.keyed) {
      key = (request.headers.get('Idempotency-Key') ?? '').toLowerCase();
      if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)) throw new HttpError('bad_request');
    }
    if (route.fields) body = await readBody(request, route.fields, route.optional ?? [], route.maxBody ?? MAX_BODY);
  }
  return { session, body, key };
}

/** Checked after settling, so a suspension that has just started already counts. */
export function requireState(route: Route, state: AccountState): void {
  if (route.states.includes(state)) return;
  if (state === 'revoked') throw new HttpError('forbidden');
  if (state === 'suspended' || state === 'awaiting_approval') throw new HttpError('suspended');
  throw new HttpError(state === 'active' && route.path === '/api/setup' ? 'conflict' : 'bad_request');
}
