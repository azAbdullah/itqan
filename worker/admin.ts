import { programDay } from '../src/domain/clock';
import type { Day } from '../src/domain/dates';
import { standing } from '../src/domain/standing';
import type { AdminOverview, AdminUser, Config, LogVerdict, Role } from '../src/shared/api';
import type { Authorized } from './authorize';
import { HttpError, json, sha256, type Env } from './env';
import { isRetryable, monthOf, placeOf, toStanding, UserState, type EventRecord } from './state';
import { followersOf } from './supervision';

type Body = Record<string, unknown>;
type Statements = D1PreparedStatement[];

interface UserRow {
  id: string; email: string; name: string; sub: string; created_at: number; memorized_count: number; pledge_for: Day | null; role: Role;
  revoked: number; config: string | null; last_day: Day | null; last_verdict: LogVerdict | null; last_at: number | null;
}

/** One query per table, not per user: D1 limits the queries of one request. */
export async function overview(env: Env, _auth: Authorized, _url: URL, now: number): Promise<Response> {
  const [users, events, invites, notes, pledges, settings, actions] = (await env.DB.batch<unknown>([
    env.DB.prepare(`SELECT u.id, u.email, u.name, u.sub, u.created_at, u.role, p.memorized_count, p.pledge_for,
        (u.sub IS NOT ?1 AND (i.email IS NULL OR i.revoked_at IS NOT NULL)) AS revoked,
        (SELECT config FROM configs c WHERE c.user_id = u.id ORDER BY effective_day DESC LIMIT 1) AS config,
        (SELECT day FROM days d WHERE d.user_id = u.id AND verdict IS NOT NULL ORDER BY day DESC LIMIT 1) AS last_day,
        (SELECT verdict FROM days d WHERE d.user_id = u.id AND verdict IS NOT NULL ORDER BY day DESC LIMIT 1) AS last_verdict,
        (SELECT at FROM events e WHERE e.user_id = u.id AND kind IN ('setup', 'config', 'done', 'excused', 'completed', 'pledged', 'focus_asked')
          ORDER BY id DESC LIMIT 1) AS last_at
      FROM users u JOIN plan_state p ON p.user_id = u.id LEFT JOIN invites i ON i.email = u.invite_email
      ORDER BY u.created_at LIMIT 200`).bind(env.ADMIN_SUB ?? ''),
    env.DB.prepare(`SELECT user_id, kind, day FROM events INDEXED BY events_standing WHERE kind IN ('missed', 'suspended', 'reopened', 'miss_cancelled') ORDER BY id`),
    env.DB.prepare(`SELECT i.email, i.revoked_at, EXISTS (SELECT 1 FROM users WHERE invite_email = i.email) AS used FROM invites i ORDER BY i.created_at DESC LIMIT 500`),
    env.DB.prepare('SELECT text FROM announcements WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'),
    env.DB.prepare('SELECT version, text FROM pledge_texts ORDER BY version DESC LIMIT 1'),
    env.DB.prepare(`SELECT value FROM settings WHERE key = 'hijri_shift'`),
    env.DB.prepare('SELECT at, action, target_id, reason, data FROM admin_actions ORDER BY id DESC LIMIT 50'),
  ])).map((r) => r.results);
  const followers = await followersOf(env);
  const raw = Number((settings![0] as { value: string } | undefined)?.value ?? 0);
  const shift: -1 | 0 | 1 = raw === 1 || raw === -1 ? raw : 0;
  const byUser = new Map<string, EventRecord[]>();
  for (const e of events as (EventRecord & { user_id: string })[]) {
    const list = byUser.get(e.user_id) ?? [];
    list.push(e);
    byUser.set(e.user_id, list);
  }
  const list = (users as UserRow[]).map((u): AdminUser => {
    const day = u.config ? programDay(now, placeOf(JSON.parse(u.config) as Config)) : null;
    const s = day ? standing(toStanding(byUser.get(u.id) ?? []), day, (d) => monthOf(d, shift)) : null;
    const since = s?.suspendedSince ?? null;
    return {
      id: u.id, name: u.name, email: u.email, isAdmin: u.sub === env.ADMIN_SUB, role: u.role, supervisors: followers.get(u.id) ?? [],
      state: u.revoked ? 'revoked' : !day ? 'setup' : since === null ? 'active' : u.pledge_for === since ? 'awaiting_approval' : 'suspended',
      lastDay: u.last_day, lastVerdict: u.last_verdict, lastActivity: u.last_at,
      misses: s?.misses ?? [], chancesLeft: s?.chancesLeft ?? 0, suspendedSince: since, memorizedPages: u.memorized_count / 2,
    };
  });
  const names = new Map((users as UserRow[]).map((u) => [u.id, u.email]));
  const body: AdminOverview = {
    users: list,
    invites: (invites as { email: string; revoked_at: number | null; used: number }[]).map((i) => ({ email: i.email, revoked: i.revoked_at !== null, used: i.used === 1 })),
    announcement: (notes![0] as { text: string } | undefined)?.text ?? null,
    pledge: pledges![0] as { version: number; text: string }, hijriShift: shift,
    actions: (actions as { at: number; action: string; target_id: string | null; reason: string }[]).map((a) => ({
      at: a.at, action: a.action, target: a.target_id === null ? null : names.get(a.target_id) ?? null, reason: a.reason,
    })),
  };
  return json(body);
}

export const text = (value: unknown, max: number): string => {
  if (typeof value !== 'string') throw new HttpError('bad_request');
  const t = value.trim();
  if (!t || t.length > max) throw new HttpError('bad_request');
  return t;
};

export function audit(env: Env, auth: Authorized, now: number, action: string, target: string | null, data: unknown = {}): D1PreparedStatement {
  return env.DB.prepare('INSERT INTO admin_actions (at, admin_id, target_id, action, reason, data) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(now, auth.session.user.id, target, action, text(auth.body.reason, 300), JSON.stringify(data));
}

/** A repeated key is answered as the first time, without acting again. */
export async function once(env: Env, auth: Authorized, path: string, now: number, act: (remember: D1PreparedStatement) => Promise<void>): Promise<Response> {
  const hash = await sha256(JSON.stringify([path, auth.body])), id = auth.session.user.id;
  const old = await env.DB.prepare('SELECT request_hash FROM idempotency WHERE user_id = ? AND key = ?').bind(id, auth.key).first<{ request_hash: string }>();
  if (old) {
    if (old.request_hash !== hash) throw new HttpError('conflict');
    return json({ ok: true });
  }
  await act(env.DB.prepare('INSERT INTO idempotency (user_id, key, request_hash, status, response, created_at) VALUES (?, ?, ?, 200, ?, ?)')
    .bind(id, auth.key, hash, '{"ok":true}', now));
  return json({ ok: true });
}

export const invite = (env: Env, auth: Authorized, url: URL, now: number): Promise<Response> => once(env, auth, url.pathname, now, async (remember) => {
  const email = text(auth.body.email, 254).toLowerCase(), action = auth.body.action;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError('bad_request');
  const row = await env.DB.prepare('SELECT revoked_at FROM invites WHERE email = ?').bind(email).first<{ revoked_at: number | null }>();
  let change: D1PreparedStatement;
  if (action === 'add' && !row) {
    change = env.DB.prepare('INSERT INTO invites (email, created_at, created_by) VALUES (?, ?, ?)').bind(email, now, auth.session.user.id);
  } else if (action === 'revoke' && row && row.revoked_at === null) {
    change = env.DB.prepare('UPDATE invites SET revoked_at = ?, restored_at = NULL WHERE email = ? AND revoked_at IS NULL').bind(now, email);
  } else if (action === 'restore' && row && row.revoked_at !== null) {
    change = env.DB.prepare('UPDATE invites SET revoked_at = NULL, restored_at = ? WHERE email = ? AND revoked_at IS NOT NULL').bind(now, email);
  } else throw new HttpError('conflict');
  await env.DB.batch([change, audit(env, auth, now, `invite_${action}`, null, { email }), remember]);
});

/** Acts on a user through the same guarded state as the user's own requests. */
async function onUser(env: Env, auth: Authorized, now: number, action: string, remember: D1PreparedStatement, act: (s: UserState) => void, data: unknown = {}): Promise<void> {
  const id = text(auth.body.userId, 64);
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = await UserState.load(env.DB, id, '');
    if (!state) throw new HttpError('bad_request');
    await state.settle(now);
    act(state);
    await state.settle(now);
    const extra: Statements = [audit(env, auth, now, action, id, data), remember];
    try { return await state.commit(undefined, extra); } catch (e) { if (!isRetryable(e)) throw e; }
  }
  throw new HttpError('conflict');
}

export const user = (env: Env, auth: Authorized, url: URL, now: number): Promise<Response> => once(env, auth, url.pathname, now, (remember) => {
  const action = auth.body.action;
  if (action !== 'suspend' && action !== 'reopen') throw new HttpError('bad_request');
  return onUser(env, auth, now, action, remember, (s) => (action === 'suspend' ? s.adminSuspend(now) : s.adminReopen(now)));
});

export const cancelMiss = (env: Env, auth: Authorized, url: URL, now: number): Promise<Response> => once(env, auth, url.pathname, now, (remember) => {
  const day = auth.body.day;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError('bad_request');
  return onUser(env, auth, now, 'cancel_miss', remember, (s) => s.adminCancelMiss(day, now), { day });
});

/** Announcement, pledge text and Hijri correction; exactly one of them at a time. */
export const publish = (env: Env, auth: Authorized, url: URL, now: number): Promise<Response> => once(env, auth, url.pathname, now, async (remember) => {
  const { kind, value } = auth.body as Body;
  const statements: Statements = [];
  if (kind === 'announcement') {
    statements.push(env.DB.prepare('UPDATE announcements SET ended_at = ? WHERE ended_at IS NULL').bind(now));
    if (value !== null) statements.push(env.DB.prepare('INSERT INTO announcements (text, created_at) VALUES (?, ?)').bind(text(value, 1000), now));
  } else if (kind === 'pledge') {
    statements.push(env.DB.prepare('INSERT INTO pledge_texts (version, text, created_at) SELECT max(version) + 1, ?, ? FROM pledge_texts').bind(text(value, 1000), now));
  } else if (kind === 'hijri') {
    if (value !== -1 && value !== 0 && value !== 1) throw new HttpError('bad_request');
    statements.push(env.DB.prepare(`UPDATE settings SET value = ? WHERE key = 'hijri_shift'`).bind(String(value)));
  } else throw new HttpError('bad_request');
  await env.DB.batch([...statements, audit(env, auth, now, `publish_${kind}`, null, { value }), remember]);
});
