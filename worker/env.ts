import type { JWTVerifyGetKey } from 'jose';
import type { ErrorCode } from '../src/shared/api';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  LOGIN_LIMITER?: RateLimit;
  USER_LIMITER?: RateLimit;
  APP_ORIGIN: string;
  ADMIN_SUB?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DEV_LOGIN?: string;
  /** Tests only: lets any account start with pages memorized before. Never set in wrangler.toml or as a secret. */
  TEST_PRIOR?: string;
}

/** Everything the server takes from outside, so tests can replace it. */
export interface Deps {
  now(): number;
  fetch(input: string, init: RequestInit): Promise<Response>;
  googleKeys: JWTVerifyGetKey;
}

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400, unauthenticated: 401, not_invited: 403, forbidden: 403, suspended: 403,
  closed: 409, excuse_not_allowed: 409, not_complete: 409, focus_locked: 409, conflict: 409,
  too_large: 413, rate_limited: 429, name_limit: 429, amount_limit: 429, server: 500,
  not_found: 404, has_wird: 409, note_limit: 429,
};

export class HttpError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, status?: number) {
    super(code);
    this.status = status ?? STATUS[code];
  }
}

export const json = (value: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(typeof value === 'string' ? value : JSON.stringify(value), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Needs the explicit variable, a local APP_ORIGIN and a local request host, all three. */
export function devLoginAllowed(url: URL, env: Env): boolean {
  return env.DEV_LOGIN === 'allow-localhost' && LOCAL_HOSTS.has(url.hostname) &&
    URL.canParse(env.APP_ORIGIN) && LOCAL_HOSTS.has(new URL(env.APP_ORIGIN).hostname);
}

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const randomToken = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (text: string): Promise<string> =>
  base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

/** Compares hashes, so the time taken says nothing about the expected value. */
export async function sameText(a: string, b: string): Promise<boolean> {
  return (await sha256(a)) === (await sha256(b));
}

export function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}
