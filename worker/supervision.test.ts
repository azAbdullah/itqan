import { describe, expect, it } from 'vitest';
import type { AdminOverview } from '../src/shared/api';
import type { User } from './authorize';
import { requireSupervises } from './supervision';
import { CONFIG, World, type Client } from './testing/harness';

/** The admin, a student with a wird, and an account with nothing set up yet. */
async function three() {
  const w = new World(), boss = await w.user('boss', 'admin-sub'), omar = await w.user('omar'), abu = await w.user('abu');
  await omar.setup(CONFIG, []);
  const role = (who: Client, r: string) => boss.post('/api/admin/role', { userId: who.id, role: r, reason: 'متابعة' });
  const link = (student: Client, sup: Client, action = 'link') =>
    boss.post('/api/admin/supervise', { studentId: student.id, supervisorId: sup.id, action, reason: 'متابعة' });
  const reads = (sup: Client, student: Client) => {
    const row = w.sql('SELECT role FROM users WHERE id = ?', sup.id)[0];
    return requireSupervises(w.env, { id: sup.id, role: row.role } as User, student.id).then(() => true, (e: { code: string }) => e.code);
  };
  return { w, boss, omar, abu, role, link, reads };
}

describe('roles, set by the admin', () => {
  it('every account starts as a student; the admin alone changes it', async () => {
    const { omar, abu, role } = await three();
    expect((await omar.me()).role).toBe('student');
    expect((await omar.post('/api/admin/role', { userId: abu.id, role: 'supervisor', reason: 'x' })).body).toEqual({ error: 'forbidden' });
    expect((await role(abu, 'supervisor')).status).toBe(200);
    expect((await abu.me()).role).toBe('supervisor');
    expect((await role(abu, 'supervisor')).body).toEqual({ error: 'conflict' });
    expect((await role(abu, 'pilot')).body).toEqual({ error: 'bad_request' });
  });

  it('an account with a wird cannot become a follower only, but may be both', async () => {
    const { omar, role } = await three();
    expect((await role(omar, 'supervisor')).body).toEqual({ error: 'has_wird' });
    expect((await role(omar, 'both')).status).toBe(200);
    expect((await omar.me()).role).toBe('both');
  });

  it('a follower only has no wird: setup is refused', async () => {
    const { abu, role } = await three();
    await role(abu, 'supervisor');
    expect((await abu.post('/api/setup', { config: CONFIG, prior: [] })).body).toEqual({ error: 'bad_request' });
    expect((await abu.me()).state).toBe('setup');
  });

  it('every change is in the audit log with its reason', async () => {
    const { w, abu, role } = await three();
    await role(abu, 'supervisor');
    expect(w.sql(`SELECT action, target_id, reason, data FROM admin_actions WHERE action = 'role'`))
      .toEqual([{ action: 'role', target_id: abu.id, reason: 'متابعة', data: '{"role":"supervisor"}' }]);
  });
});

describe('links set by the admin', () => {
  it('start at once, and only a follower can follow and only a student be followed', async () => {
    const { omar, abu, role, link, reads } = await three();
    expect((await link(omar, abu)).body).toEqual({ error: 'conflict' }); // abu is still a student
    await role(abu, 'supervisor');
    expect((await link(abu, omar)).body).toEqual({ error: 'conflict' }); // a follower only is not followed
    expect((await link(omar, abu)).status).toBe(200);
    expect(await reads(abu, omar)).toBe(true);
    expect((await link(omar, abu)).body).toEqual({ error: 'conflict' }); // already linked
    expect(await reads(omar, abu)).toBe('not_found');
  });

  it('end with unlink, and the follower then sees nothing; the old row stays', async () => {
    const { w, omar, abu, role, link, reads } = await three();
    await role(abu, 'supervisor');
    await link(omar, abu);
    expect((await link(omar, abu, 'unlink')).status).toBe(200);
    expect(await reads(abu, omar)).toBe('not_found');
    expect((await link(omar, abu, 'unlink')).body).toEqual({ error: 'conflict' });
    expect(w.sql('SELECT by, status, ended_at IS NOT NULL AS ended FROM supervision')).toEqual([{ by: 'admin', status: 'active', ended: 1 }]);
  });

  it('end when the follower is made a student again', async () => {
    const { omar, abu, role, link, reads } = await three();
    await role(abu, 'supervisor');
    await link(omar, abu);
    await role(abu, 'student');
    expect(await reads(abu, omar)).toBe('not_found');
    await role(abu, 'both');
    expect(await reads(abu, omar)).toBe('not_found'); // a new role does not bring an old link back
  });

  it('show in the admin overview with the role', async () => {
    const { boss, omar, abu, role, link } = await three();
    await abu.post('/api/name', { name: 'أبو أحمد' });
    await role(abu, 'supervisor');
    await link(omar, abu);
    const o = (await boss.get('/api/admin/overview')).body as AdminOverview;
    expect(o.users.find((u) => u.id === omar.id)).toMatchObject({ role: 'student', supervisors: [{ id: abu.id, name: 'أبو أحمد', by: 'admin', status: 'active' }] });
    expect(o.users.find((u) => u.id === abu.id)).toMatchObject({ role: 'supervisor', supervisors: [] });
  });
});

describe('the guard', () => {
  it('a student never reads, whatever is in the table', async () => {
    const { w, omar, abu, reads } = await three();
    w.sql(`INSERT INTO supervision (student_id, supervisor_id, by, status, created_at) VALUES (?, ?, 'admin', 'active', 1)`, omar.id, abu.id);
    expect(await reads(abu, omar)).toBe('not_found'); // abu's role is student
  });

  it('a pending link reads nothing', async () => {
    const { w, omar, abu, role, reads } = await three();
    await role(abu, 'supervisor');
    w.sql(`INSERT INTO supervision (student_id, supervisor_id, by, status, created_at) VALUES (?, ?, 'student', 'pending', 1)`, omar.id, abu.id);
    expect(await reads(abu, omar)).toBe('not_found');
  });
});

describe('the database keeps the history', () => {
  it('links and notes cannot be deleted, reopened or rewritten', async () => {
    const { w, omar, abu } = await three();
    w.sql(`INSERT INTO supervision (student_id, supervisor_id, by, status, created_at, ended_at) VALUES (?, ?, 'admin', 'active', 1, 2)`, omar.id, abu.id);
    expect(() => w.sql('DELETE FROM supervision')).toThrow(/append_only/);
    expect(() => w.sql('UPDATE supervision SET ended_at = NULL')).toThrow(/supervision_fixed/);
    expect(() => w.sql(`INSERT INTO supervision (student_id, supervisor_id, by, status, created_at) VALUES (?, ?, 'admin', 'active', 3)`, omar.id, omar.id)).toThrow();
    w.sql(`INSERT INTO notes (supervisor_id, student_id, text, created_at) VALUES (?, ?, 'أحسنت', 1)`, abu.id, omar.id);
    expect(() => w.sql(`UPDATE notes SET text = 'x'`)).toThrow(/notes_fixed/);
    expect(() => w.sql('DELETE FROM notes')).toThrow(/append_only/);
    expect(() => w.sql(`INSERT INTO notes (supervisor_id, student_id, text, created_at) VALUES (?, ?, '', 1)`, abu.id, omar.id)).toThrow();
  });

  it('two live links between the same people are refused', async () => {
    const { w, omar, abu } = await three();
    w.sql(`INSERT INTO supervision (student_id, supervisor_id, by, status, created_at) VALUES (?, ?, 'admin', 'active', 1)`, omar.id, abu.id);
    expect(() => w.sql(`INSERT INTO supervision (student_id, supervisor_id, by, status, created_at) VALUES (?, ?, 'student', 'pending', 2)`, omar.id, abu.id)).toThrow();
  });
});
