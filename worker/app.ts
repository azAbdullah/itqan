import { handleAuth } from './auth';
import { CITIES } from './cities';
import { HttpError, json, type Deps, type Env } from './env';
import { handleApi } from './routes';
import { isRetryable, UserState } from './state';

const CSP = [
  `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, `font-src 'self'`,
  // Recordings play from blob: URLs made on the device; they are never fetched from anywhere.
  `media-src blob:`, `connect-src 'self' https://everyayah.com`, `manifest-src 'self'`, `worker-src 'self'`, `base-uri 'none'`, `form-action 'self'`,
  `frame-ancestors 'none'`,
].join('; ');

function secure(response: Response): Response {
  const out = new Response(response.body, response);
  const h = out.headers;
  h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return out;
}

const under = (path: string, root: string): boolean => path === root || path.startsWith(`${root}/`);

export async function handle(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  const isApi = under(url.pathname, '/api'), isAuth = under(url.pathname, '/auth');
  try {
    if (url.pathname === '/api/cities' && request.method === 'GET') {
      return secure(json(CITIES, 200, { 'Cache-Control': 'public, max-age=86400' }));
    }
    if (isApi) return secure(await handleApi(request, url, env, deps));
    if (isAuth) return secure(await handleAuth(request, url, env, deps));
    return secure(await env.ASSETS.fetch(request));
  } catch (e) {
    if (e instanceof HttpError) return secure(json({ error: e.code }, e.status));
    // Only the kind of error and the route: never the user, the text or the lists.
    console.error('server_error', isApi || isAuth ? url.pathname : 'asset', e instanceof Error ? e.name : 'unknown');
    return secure(json({ error: 'server' }, 500));
  }
}

/** A free invocation may run 50 queries, counting each statement of a batch. */
const CRON_USERS = 3;
const CRON_RETRY_MS = 3_600_000;
const IDEMPOTENCY_MS = 30 * 86_400_000;

export async function runCron(env: Env, deps: Deps): Promise<void> {
  const now = deps.now();
  const { results } = await env.DB.prepare(
    `SELECT p.user_id FROM plan_state p JOIN users u ON u.id = p.user_id
     LEFT JOIN invites i ON i.email = u.invite_email
     WHERE p.next_due <= ?1 AND (u.sub = ?2 OR (i.email IS NOT NULL AND i.revoked_at IS NULL))
     ORDER BY p.next_due LIMIT ?3`).bind(now, env.ADMIN_SUB ?? '', CRON_USERS).all<{ user_id: string }>();
  for (const { user_id: id } of results) {
    try {
      // Moved to the back of the queue first, so a run that dies here cannot block the others;
      // the commit sets the real time.
      await env.DB.prepare('UPDATE plan_state SET next_due = ? WHERE user_id = ?').bind(now + CRON_RETRY_MS, id).run();
      const state = await UserState.load(env.DB, id, '');
      if (!state) continue;
      await state.settle(now);
      if (state.changed) await state.commit();
      else await state.postpone();
    } catch (e) {
      if (isRetryable(e)) continue; // a request settled it first
      console.error('cron_error', e instanceof Error ? e.name : 'unknown');
    }
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM idempotency WHERE created_at < ?').bind(now - IDEMPOTENCY_MS),
  ]);
}
