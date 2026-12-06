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
  const pick = (who: Client, r: string) => who.post('/api/role', { role: r });
  return { w, boss, omar, abu, role, pick, link, reads };
}

describe('roles, set by the admin', () => {
  it('every account starts as a student; the admin alone changes it', async () => {
    const { omar, abu, role } = await three();
    expect((await omar.me()).role).toBe('student');
    expect((await omar.post('/api/admin/role', { userId: abu.id, role: 'both', reason: 'x' })).body).toEqual({ error: 'forbidden' });
    expect((await role(abu, 'both')).status).toBe(200);
    expect((await abu.me()).role).toBe('both');
    expect((await role(abu, 'both')).body).toEqual({ error: 'conflict' });
    expect((await role(abu, 'pilot')).body).toEqual({ error: 'bad_request' });
  });

  it('the admin never makes an account follower only; a follower may become both or student', async () => {
    const { omar, abu, role, pick } = await three();
    expect((await role(abu, 'supervisor')).body).toEqual({ error: 'conflict' });
    expect((await role(omar, 'supervisor')).body).toEqual({ error: 'conflict' });
    await pick(abu, 'supervisor');
    expect((await role(abu, 'both')).status).toBe(200);
    expect((await role(abu, 'supervisor')).body).toEqual({ error: 'conflict' });
    expect((await role(abu, 'student')).status).toBe(200);
    expect((await role(abu, 'supervisor')).body).toEqual({ error: 'conflict' });
    expect((await abu.me()).role).toBe('student');
    expect((await role(omar, 'both')).status).toBe(200);
    expect((await omar.me()).role).toBe('both');
  });

  it('a follower only has no wird: setup is refused', async () => {
    const { abu, role, pick } = await three();
    await pick(abu, 'supervisor');
    expect((await abu.post('/api/setup', { config: CONFIG, prior: [] })).body).toEqual({ error: 'bad_request' });
    expect((await abu.me()).state).toBe('setup');
  });

  it('every change is in the audit log with its reason', async () => {
    const { w, abu, role } = await three();
    await role(abu, 'both');
    expect(w.sql(`SELECT action, target_id, reason, data FROM admin_actions WHERE action = 'role'`))
      .toEqual([{ action: 'role', target_id: abu.id, reason: 'متابعة', data: '{"role":"both"}' }]);
  });
});

describe('links set by the admin', () => {
  it('start at once, and only a follower can follow and only a student be followed', async () => {
    const { omar, abu, link, reads, pick } = await three();
    expect((await link(omar, abu)).body).toEqual({ error: 'conflict' }); // abu is still a student
    await pick(abu, 'supervisor');
    expect((await link(abu, omar)).body).toEqual({ error: 'conflict' }); // a follower only is not followed
    expect((await link(omar, abu)).status).toBe(200);
    expect(await reads(abu, omar)).toBe(true);
    expect((await link(omar, abu)).body).toEqual({ error: 'conflict' }); // already linked
    expect(await reads(omar, abu)).toBe('not_found');
  });

  it('end with unlink, and the follower then sees nothing; the old row stays', async () => {
    const { w, omar, abu, role, link, reads, pick } = await three();
    await pick(abu, 'supervisor');
    await link(omar, abu);
    expect((await link(omar, abu, 'unlink')).status).toBe(200);
    expect(await reads(abu, omar)).toBe('not_found');
    expect((await link(omar, abu, 'unlink')).body).toEqual({ error: 'conflict' });
    expect(w.sql('SELECT by, status, ended_at IS NOT NULL AS ended FROM supervision')).toEqual([{ by: 'admin', status: 'active', ended: 1 }]);
  });

  it('end when the follower is made a student again', async () => {
    const { omar, abu, role, link, reads, pick } = await three();
    await pick(abu, 'supervisor');
    await link(omar, abu);
    await role(abu, 'student');
    expect(await reads(abu, omar)).toBe('not_found');
    await role(abu, 'both');
    expect(await reads(abu, omar)).toBe('not_found'); // a new role does not bring an old link back
  });

  it('show in the admin overview with the role', async () => {
    const { boss, omar, abu, link, pick } = await three();
    await abu.post('/api/name', { name: 'أبو أحمد' });
    await pick(abu, 'supervisor');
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
    const { w, omar, abu, role, reads, pick } = await three();
    await pick(abu, 'supervisor');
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

describe('what a follower reads', () => {
  async function linked() {
    const t = await three();
    await t.pick(t.abu, 'supervisor');
    await t.link(t.omar, t.abu);
    return t;
  }
  const D = '2026-12-02';

  it('lists the students it follows, with the recent days and the standing', async () => {
    const { omar, abu, boss } = await linked();
    await omar.post('/api/name', { name: 'عمر' });
    await omar.finish();
    const list = (await abu.get('/api/students')).body.students;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: omar.id, name: 'عمر', timeZone: 'Africa/Cairo', chancesLeft: 4, suspended: false, streak: 1 });
    expect(list[0].days.map((d: { day: string; verdict: string | null }) => [d.day, d.verdict])).toEqual([[D, 'done']]);
    expect((await omar.get('/api/students')).body).toEqual({ students: [] }); // a student follows nobody
    expect((await boss.get('/api/students')).body).toEqual({ students: [] });
  });

  it('reads the log, stats and pages of a linked student only', async () => {
    const { w, omar, abu, boss, link } = await linked();
    await omar.finish();
    for (const p of [`/api/students/log?id=${omar.id}`, `/api/students/stats?id=${omar.id}`, `/api/students/page?id=${omar.id}&n=1`]) {
      expect((await abu.get(p)).status).toBe(200);
      expect((await boss.get(p)).body).toEqual({ error: 'not_found' }); // even the admin, without a link
      expect((await abu.get(p.replace(omar.id, boss.id))).body).toEqual({ error: 'not_found' });
      expect((await abu.get(p.replace(omar.id, 'nobody'))).body).toEqual({ error: 'not_found' });
      expect((await abu.get(p.replace(`id=${omar.id}`, `id=${omar.id}&id=${omar.id}`))).body).toEqual({ error: 'not_found' });
      expect((await abu.get(p.replace(`id=${omar.id}`, `userId=${omar.id}`))).status).toBe(400);
    }
    expect((await abu.get(`/api/students/log?id=${omar.id}`)).body.days).toHaveLength(1);
    await link(omar, abu, 'unlink');
    expect((await abu.get(`/api/students/log?id=${omar.id}`)).body).toEqual({ error: 'not_found' });
    w.now += 1;
  });

  it('sees the kind of an excuse, and its written reason only when the student shares it', async () => {
    const { w, omar, abu } = await linked();
    await omar.post('/api/excuse', { day: D, reason: 'زيارة أهلي' });
    await omar.post('/api/complete', { day: await omar.doAll(false) });
    const reason = async () => (await abu.get(`/api/students/log?id=${omar.id}`)).body.days[0].excuseReason;
    expect(await reason()).toBeNull();
    expect((await omar.get('/api/log')).body.days[0].excuseReason).toBe('زيارة أهلي');
    w.sql('UPDATE plan_state SET share_reasons = 1 WHERE user_id = ?', omar.id);
    expect(await reason()).toBe('زيارة أهلي');
  });

  it('keeps only the kind of a range excuse', async () => {
    const { kindOnly } = await import('./supervision');
    expect(kindOnly('مرض: حمى شديدة')).toBe('مرض');
    expect(kindOnly('سفر: إلى عمّان')).toBe('سفر');
    expect(kindOnly('مرضى كثير')).toBeNull();
    expect(kindOnly(null)).toBeNull();
  });

  it('changes nothing of the student by reading', async () => {
    const { w, omar, abu } = await linked();
    await omar.finish();
    const before = w.sql('SELECT * FROM plan_state WHERE user_id = ?', omar.id);
    await abu.get('/api/students');
    await abu.get(`/api/students/log?id=${omar.id}`);
    await abu.get(`/api/students/stats?id=${omar.id}`);
    expect(w.sql('SELECT * FROM plan_state WHERE user_id = ?', omar.id)).toEqual(before);
  });
});

describe('the student invites, the follower answers', () => {
  async function ready() {
    const t = await three();
    await t.pick(t.abu, 'supervisor');
    return t;
  }
  const sup = async (c: Client) => (await c.get('/api/supervision')).body;

  it('invite, wait, accept, read, cancel, and then nothing', async () => {
    const { omar, abu, reads } = await ready();
    expect((await omar.post('/api/supervisors/invite', { email: 'ABU@x.test' })).status).toBe(200);
    expect((await sup(omar)).supervisors).toEqual([{ id: abu.id, name: '', by: 'student', status: 'pending' }]);
    expect(await reads(abu, omar)).toBe('not_found'); // not before the answer
    expect((await sup(abu)).invitations).toEqual([{ id: omar.id, name: '', by: 'student', status: 'pending' }]);
    expect((await abu.post('/api/supervision/answer', { studentId: omar.id, accept: true })).status).toBe(200);
    expect(await reads(abu, omar)).toBe(true);
    expect((await sup(abu)).invitations).toEqual([]);
    expect((await omar.post('/api/supervisors/cancel', { supervisorId: abu.id })).status).toBe(200);
    expect(await reads(abu, omar)).toBe('not_found');
    expect((await sup(omar)).supervisors).toEqual([]);
  });

  it('a refused invitation ends, and the student may ask again', async () => {
    const { w, omar, abu } = await ready();
    await omar.post('/api/supervisors/invite', { email: 'abu@x.test' });
    expect((await abu.post('/api/supervision/answer', { studentId: omar.id, accept: false })).status).toBe(200);
    expect((await sup(omar)).supervisors).toEqual([]);
    expect((await abu.post('/api/supervision/answer', { studentId: omar.id, accept: true })).body).toEqual({ error: 'not_found' });
    w.now += 1000;
    expect((await omar.post('/api/supervisors/invite', { email: 'abu@x.test' })).status).toBe(200);
  });

  it('an address that is no follower, or unknown, or oneself, gets the same answer', async () => {
    const { omar, boss } = await ready();
    for (const email of ['boss@x.test', 'nobody@x.test', 'omar@x.test']) {
      expect((await omar.post('/api/supervisors/invite', { email })).body).toEqual({ error: 'not_found' });
    }
    expect(boss).toBeTruthy();
  });

  it('the student cannot end what the admin set, and cannot invite twice', async () => {
    const { omar, abu, link } = await ready();
    await link(omar, abu);
    expect((await sup(omar)).supervisors).toEqual([{ id: abu.id, name: '', by: 'admin', status: 'active' }]);
    expect((await omar.post('/api/supervisors/cancel', { supervisorId: abu.id })).body).toEqual({ error: 'forbidden' });
    expect((await omar.post('/api/supervisors/invite', { email: 'abu@x.test' })).body).toEqual({ error: 'conflict' });
  });

  it('a follower only invites nobody, and a student answers nothing', async () => {
    const { omar, abu } = await ready();
    expect((await abu.post('/api/supervisors/invite', { email: 'omar@x.test' })).body).toEqual({ error: 'bad_request' });
    expect((await omar.post('/api/supervision/answer', { studentId: abu.id, accept: true })).body).toEqual({ error: 'not_found' });
  });
});

describe('reasons and notes', () => {
  async function linked() {
    const t = await three();
    await t.pick(t.abu, 'supervisor');
    await t.link(t.omar, t.abu);
    return t;
  }

  it('the student switches the reasons on and off', async () => {
    const { omar, abu } = await linked();
    await omar.post('/api/excuse', { day: '2026-12-02', reason: 'زيارة أهلي' });
    await omar.post('/api/complete', { day: await omar.doAll(false) });
    const seen = async () => (await abu.get(`/api/students/log?id=${omar.id}`)).body.days[0].excuseReason;
    expect((await omar.get('/api/supervision')).body.shareReasons).toBe(false);
    await omar.post('/api/share-reasons', { share: true });
    expect(await seen()).toBe('زيارة أهلي');
    await omar.post('/api/share-reasons', { share: false });
    expect(await seen()).toBeNull();
    expect((await omar.post('/api/share-reasons', { share: 'yes' })).body).toEqual({ error: 'bad_request' });
  });

  it('a note goes one way, shows until read, and the follower sees that it was read', async () => {
    const { omar, abu, boss } = await linked();
    await abu.post('/api/name', { name: 'أبو أحمد' });
    expect((await abu.post('/api/notes', { studentId: omar.id, text: '  أحسنت، واصل  ' })).status).toBe(200);
    const notes = (await omar.get('/api/supervision')).body.notes;
    expect(notes).toEqual([{ id: notes[0].id, from: 'أبو أحمد', text: 'أحسنت، واصل', at: expect.any(Number) }]);
    expect((await abu.get(`/api/students/notes?id=${omar.id}`)).body.notes[0]).toMatchObject({ text: 'أحسنت، واصل', readAt: null });
    expect((await boss.post('/api/notes/read', { id: notes[0].id })).body).toEqual({ error: 'not_found' }); // not boss's note
    expect((await omar.post('/api/notes/read', { id: notes[0].id })).status).toBe(200);
    expect((await omar.get('/api/supervision')).body.notes).toEqual([]);
    expect((await abu.get(`/api/students/notes?id=${omar.id}`)).body.notes[0].readAt).toEqual(expect.any(Number));
    expect((await omar.post('/api/notes/read', { id: notes[0].id })).body).toEqual({ error: 'not_found' });
  });

  it('a note needs a link and 1 to 500 characters; a student cannot send one', async () => {
    const { omar, abu, boss, link } = await linked();
    expect((await abu.post('/api/notes', { studentId: omar.id, text: '' })).body).toEqual({ error: 'bad_request' });
    expect((await abu.post('/api/notes', { studentId: omar.id, text: 'x'.repeat(501) })).body).toEqual({ error: 'bad_request' });
    expect((await abu.post('/api/notes', { studentId: omar.id, text: 'x'.repeat(500) })).status).toBe(200);
    expect((await omar.post('/api/notes', { studentId: abu.id, text: 'x' })).body).toEqual({ error: 'not_found' });
    expect((await abu.post('/api/notes', { studentId: boss.id, text: 'x' })).body).toEqual({ error: 'not_found' });
    await link(omar, abu, 'unlink');
    expect((await abu.post('/api/notes', { studentId: omar.id, text: 'x' })).body).toEqual({ error: 'not_found' });
    expect((await abu.get(`/api/students/notes?id=${omar.id}`)).body).toEqual({ error: 'not_found' });
  });
});

describe('the account picks what it is, once', () => {
  it('a new account picks any of the three; after that only the admin changes it', async () => {
    const { abu, role } = await three();
    expect((await abu.me()).roleChosen).toBe(false);
    expect((await abu.post('/api/role', { role: 'supervisor' })).status).toBe(200);
    expect(await abu.me()).toMatchObject({ role: 'supervisor', roleChosen: true });
    expect((await abu.post('/api/role', { role: 'student' })).body).toEqual({ error: 'conflict' });
    expect((await role(abu, 'both')).status).toBe(200);
  });

  it('an account with a wird picks student or both, never follower only', async () => {
    const { omar } = await three();
    expect((await omar.post('/api/role', { role: 'supervisor' })).body).toEqual({ error: 'has_wird' });
    expect((await omar.post('/api/role', { role: 'both' })).status).toBe(200);
    expect(await omar.me()).toMatchObject({ role: 'both', roleChosen: true });
  });

  it("the admin's change counts as chosen", async () => {
    const { abu, role } = await three();
    await role(abu, 'both');
    expect((await abu.me()).roleChosen).toBe(true);
    expect((await abu.post('/api/role', { role: 'both' })).body).toEqual({ error: 'conflict' });
  });
});
