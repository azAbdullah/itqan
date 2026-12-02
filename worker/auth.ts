import { errors, jwtVerify } from 'jose';
import { checkCsrf, rateLimit, readSession, SESSION_COOKIE } from './authorize';
import { cookie, devLoginAllowed, HttpError, randomToken, sameText, sha256, type Deps, type Env } from './env';

const OAUTH_COOKIE = '__Host-oauth';
const SESSION_MS = 30 * 86_400_000;
const OAUTH_SECONDS = 600;
const COOKIE = 'Path=/; HttpOnly; Secure; SameSite=Lax';

interface Identity { sub: string; email: string; name: string }

const redirect = (location: string, cookies: string[] = []): Response => {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
};
const clear = (name: string): string => `${name}=; ${COOKIE}; Max-Age=0`;

export async function handleAuth(request: Request, url: URL, env: Env, deps: Deps): Promise<Response> {
  const now = deps.now();
  await rateLimit('login', request.headers.get('CF-Connecting-IP') ?? 'local', env, now);
  const at = `${request.method} ${url.pathname}`;
  if (at === 'GET /auth/login') return login(url, env, deps);
  if (at === 'GET /auth/callback') return callback(request, url, env, deps);
  if (at === 'GET /auth/dev' && devLoginAllowed(url, env)) return devLogin(url, env, now);
  if (at === 'POST /auth/logout') {
    const session = await readSession(request, env, now);
    if (!session) throw new HttpError('unauthenticated');
    await checkCsrf(request, env, session);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ? AND user_id = ?')
      .bind(session.tokenHash, session.user.id).run();
    return new Response(null, { status: 204, headers: { 'Set-Cookie': clear(SESSION_COOKIE), 'Cache-Control': 'no-store' } });
  }
  throw new HttpError('bad_request', 404);
}

async function login(url: URL, env: Env, deps: Deps): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID) {
    if (devLoginAllowed(url, env)) return redirect('/auth/dev');
    throw new HttpError('server');
  }
  const state = randomToken(), nonce = randomToken(), verifier = randomToken();
  const target = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  target.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${env.APP_ORIGIN}/auth/callback`,
    response_type: 'code', scope: 'openid email profile', prompt: 'select_account',
    state, nonce, code_challenge: await sha256(verifier), code_challenge_method: 'S256',
  }).toString();
  // The browser's own cookie binds the flow to it; __Host- stops other subdomains planting one.
  return redirect(target.toString(),
    [`${OAUTH_COOKIE}=${state}.${nonce}.${verifier}.${deps.now()}; ${COOKIE}; Max-Age=${OAUTH_SECONDS}`]);
}

async function callback(request: Request, url: URL, env: Env, deps: Deps): Promise<Response> {
  try {
    const identity = await googleIdentity(request, url, env, deps);
    const session = await openSession(identity, env, deps.now());
    return redirect('/', [clear(OAUTH_COOKIE), session]);
  } catch (e) {
    const code = e instanceof HttpError && e.code === 'not_invited' ? 'not_invited' : 'unauthenticated';
    // No code, token or address is ever logged.
    if (!(e instanceof HttpError)) console.error('login_failed', e instanceof Error ? e.name : 'unknown');
    return redirect(`/?error=${code}`, [clear(OAUTH_COOKIE)]);
  }
}

async function googleIdentity(request: Request, url: URL, env: Env, deps: Deps): Promise<Identity> {
  const now = deps.now();
  const [state, nonce, verifier, started] = (cookie(request, OAUTH_COOKIE) ?? '').split('.');
  const code = url.searchParams.get('code');
  if (!state || !nonce || !verifier || !code || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new HttpError('unauthenticated');
  if (!(now - Number(started) <= OAUTH_SECONDS * 1000)) throw new HttpError('unauthenticated');
  if (!await sameText(url.searchParams.get('state') ?? '', state)) throw new HttpError('unauthenticated');

  const reply = await deps.fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, code_verifier: verifier,
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${env.APP_ORIGIN}/auth/callback`,
    }).toString(),
  });
  if (!reply.ok) throw new HttpError('unauthenticated');
  const { id_token: token } = await reply.json<{ id_token?: unknown }>();
  if (typeof token !== 'string') throw new HttpError('unauthenticated');
  try {
    const { payload } = await jwtVerify(token, deps.googleKeys, {
      algorithms: ['RS256'], audience: env.GOOGLE_CLIENT_ID,
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      requiredClaims: ['exp', 'iat', 'sub', 'nonce'], currentDate: new Date(now),
    });
    // One audience only: a token shared with another application is refused.
    if (payload.aud !== env.GOOGLE_CLIENT_ID || (payload.azp !== undefined && payload.azp !== env.GOOGLE_CLIENT_ID)) throw new HttpError('unauthenticated');
    if (typeof payload.nonce !== 'string' || !await sameText(payload.nonce, nonce)) throw new HttpError('unauthenticated');
    if (payload.email_verified !== true || typeof payload.email !== 'string') throw new HttpError('unauthenticated');
    if (!payload.sub || payload.sub.startsWith('dev:')) throw new HttpError('unauthenticated');
    const name = typeof payload.name === 'string' ? payload.name.slice(0, 100) : '';
    return { sub: payload.sub, email: payload.email.trim().toLowerCase(), name };
  } catch (e) {
    throw e instanceof errors.JOSEError ? new HttpError('unauthenticated') : e;
  }
}

/** Finds the user by sub, or creates one for a live invite. Returns the session cookie. */
export async function openSession(who: Identity, env: Env, now: number): Promise<string> {
  let user = await env.DB.prepare('SELECT id FROM users WHERE sub = ?').bind(who.sub).first<{ id: string }>();
  const statements: D1PreparedStatement[] = [];
  if (user) {
    statements.push(env.DB.prepare('UPDATE users SET email = ?, name = ? WHERE id = ?').bind(who.email, who.name, user.id));
  } else {
    const isAdmin = !!env.ADMIN_SUB && who.sub === env.ADMIN_SUB;
    // An address opens one account only, even if Google later gives it to someone else.
    const invite = isAdmin ? null : await env.DB.prepare(
      `SELECT email FROM invites WHERE email = ? AND revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM users WHERE invite_email = invites.email)`).bind(who.email).first<{ email: string }>();
    if (!isAdmin && !invite) throw new HttpError('not_invited');
    user = { id: crypto.randomUUID() };
    statements.push(
      env.DB.prepare('INSERT INTO users (id, sub, email, name, invite_email, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(user.id, who.sub, who.email, who.name, invite?.email ?? null, now),
      env.DB.prepare('INSERT INTO plan_state (user_id) VALUES (?)').bind(user.id));
  }
  const token = randomToken();
  statements.push(env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), user.id, now, now + SESSION_MS));
  await env.DB.batch(statements);
  return `${SESSION_COOKIE}=${token}; ${COOKIE}; Max-Age=${SESSION_MS / 1000}`;
}

/** Local development only; the caller has checked devLoginAllowed. */
async function devLogin(url: URL, env: Env, now: number): Promise<Response> {
  const name = url.searchParams.get('user') ?? 'user';
  if (!/^[a-z]{1,20}$/.test(name)) throw new HttpError('bad_request');
  const email = `${name}@example.test`;
  await env.DB.prepare('INSERT OR IGNORE INTO invites (email, created_at) VALUES (?, ?)').bind(email, now).run();
  return redirect('/', [await openSession({ sub: `dev:${name}`, email, name }, env, now)]);
}
