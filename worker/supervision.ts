import type { Link, Role } from '../src/shared/api';
import { audit, once, text } from './admin';
import type { Authorized, User } from './authorize';
import { HttpError, type Env } from './env';

/** A follower and a student, from the view of the side that reads it. */
export interface LinkRow { student_id: string; supervisor_id: string; by: Link['by']; status: Link['status']; name: string }

export const ROLES: readonly Role[] = ['student', 'supervisor', 'both'];
/** Whether the account may follow others. */
export const follows = (role: Role): boolean => role !== 'student';
/** Whether the account has, or may have, a wird of its own. */
export const studies = (role: Role): boolean => role !== 'supervisor';

/**
 * Every read of a student by a follower passes here: a live, accepted link, from an account that may follow.
 * Anything else is 404 and not 403, so a follower cannot tell an unknown account from one not shared with them.
 */
export async function requireSupervises(env: Env, supervisor: User, studentId: unknown): Promise<string> {
  if (typeof studentId !== 'string' || studentId.length > 64 || !follows(supervisor.role)) throw new HttpError('not_found');
  const row = await env.DB.prepare(`SELECT 1 FROM supervision WHERE student_id = ? AND supervisor_id = ?
      AND status = 'active' AND ended_at IS NULL`).bind(studentId, supervisor.id).first();
  if (!row) throw new HttpError('not_found');
  return studentId;
}

const endLinks = (env: Env, column: 'student_id' | 'supervisor_id', id: string, now: number): D1PreparedStatement =>
  env.DB.prepare(`UPDATE supervision SET ended_at = ? WHERE ${column} = ? AND ended_at IS NULL`).bind(now, id);

/**
 * POST /api/admin/role {userId, role, reason}. An account with a wird cannot become a follower only,
 * or its days would turn into misses with no screen to see them (owner, Dec 6): it becomes «both».
 * Back to student, its links as a follower end, pending ones too (owner, Dec 6).
 */
export const setRole = (env: Env, auth: Authorized, url: URL, now: number): Promise<Response> => once(env, auth, url.pathname, now, async (remember) => {
  const id = text(auth.body.userId, 64), role = auth.body.role as Role;
  if (!ROLES.includes(role)) throw new HttpError('bad_request');
  const row = await env.DB.prepare(`SELECT role, EXISTS (SELECT 1 FROM configs WHERE user_id = ?1) AS has_wird FROM users WHERE id = ?1`)
    .bind(id).first<{ role: Role; has_wird: number }>();
  if (!row) throw new HttpError('bad_request');
  if (row.role === role) throw new HttpError('conflict');
  if (role === 'supervisor' && row.has_wird) throw new HttpError('has_wird');
  const statements = [env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(role, id)];
  if (!follows(role)) statements.push(endLinks(env, 'supervisor_id', id, now));
  await env.DB.batch([...statements, audit(env, auth, now, 'role', id, { role }), remember]);
});

/**
 * POST /api/admin/supervise {studentId, supervisorId, action, reason}: the admin links at once, or ends any link.
 * A student's pending invitation to the same follower gives way to the admin's link.
 */
export const supervise = (env: Env, auth: Authorized, url: URL, now: number): Promise<Response> => once(env, auth, url.pathname, now, async (remember) => {
  const studentId = text(auth.body.studentId, 64), supervisorId = text(auth.body.supervisorId, 64), action = auth.body.action;
  if (action !== 'link' && action !== 'unlink') throw new HttpError('bad_request');
  if (studentId === supervisorId) throw new HttpError('bad_request');
  const [people, live] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare('SELECT id, role FROM users WHERE id IN (?, ?)').bind(studentId, supervisorId),
    env.DB.prepare('SELECT status FROM supervision WHERE student_id = ? AND supervisor_id = ? AND ended_at IS NULL').bind(studentId, supervisorId),
  ]);
  const roleOf = new Map((people!.results as { id: string; role: Role }[]).map((p) => [p.id, p.role]));
  const studentRole = roleOf.get(studentId), supervisorRole = roleOf.get(supervisorId);
  if (!studentRole || !supervisorRole) throw new HttpError('bad_request');
  const current = (live!.results[0] as { status: Link['status'] } | undefined)?.status;
  const end = env.DB.prepare('UPDATE supervision SET ended_at = ? WHERE student_id = ? AND supervisor_id = ? AND ended_at IS NULL')
    .bind(now, studentId, supervisorId);
  const statements: D1PreparedStatement[] = [];
  if (action === 'link') {
    if (!studies(studentRole) || !follows(supervisorRole) || current === 'active') throw new HttpError('conflict');
    if (current === 'pending') statements.push(end);
    statements.push(env.DB.prepare(`INSERT INTO supervision (student_id, supervisor_id, by, status, created_at) VALUES (?, ?, 'admin', 'active', ?)`)
      .bind(studentId, supervisorId, now));
  } else {
    if (!current) throw new HttpError('conflict');
    statements.push(end);
  }
  await env.DB.batch([...statements, audit(env, auth, now, `supervise_${action}`, studentId, { supervisorId }), remember]);
});

/** Live links of many accounts at once, for the admin's list: who follows each student. */
export async function followersOf(env: Env): Promise<Map<string, Link[]>> {
  const { results } = await env.DB.prepare(`SELECT s.student_id, s.supervisor_id, s.by, s.status, u.name FROM supervision s
      JOIN users u ON u.id = s.supervisor_id WHERE s.ended_at IS NULL ORDER BY s.created_at`).all<LinkRow>();
  const out = new Map<string, Link[]>();
  for (const r of results) {
    const list = out.get(r.student_id) ?? [];
    list.push({ id: r.supervisor_id, name: r.name, by: r.by, status: r.status });
    out.set(r.student_id, list);
  }
  return out;
}
