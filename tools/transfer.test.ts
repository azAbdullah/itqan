import { expect, it } from 'vitest';
// @ts-expect-error plain script
import { buildTransfer } from './transfer.mjs';
import { CONFIG, World } from '../worker/testing/harness';

const strip = (rows: any[]) => rows.map(({ user_id: _u, id: _i, ...r }) => r);

it('moves one account to an empty published database, and only there', async () => {
  const local = new World(), u = await local.user('a');
  await u.setup(CONFIG, [{ fromPage: 1, toPage: 20 }]);
  await u.post('/api/focus', { focus: { kind: 'surah', number: 67 } });
  await u.finish();
  local.now += 24 * 3_600_000;
  await u.me();
  const sql: string = buildTransfer((q: string) => local.sql(q), 'a@x.test', 'b@x.test');

  const remote = new World();
  remote.now = local.now;
  const apply = () => { remote.db.sqlite.exec('BEGIN'); try { remote.db.sqlite.exec(sql); remote.db.sqlite.exec('COMMIT'); } catch (e) { remote.db.sqlite.exec('ROLLBACK'); throw e; } };
  expect(apply).toThrow();
  const v = await remote.user('b'), other = await remote.user('c');
  apply();
  for (const t of ['days', 'configs', 'memorized', 'events', 'legacy']) {
    expect(strip(remote.sql(`SELECT * FROM ${t} WHERE user_id = ?`, v.id))).toEqual(strip(local.sql(`SELECT * FROM ${t} WHERE user_id = ?`, u.id)));
  }
  const a = await u.me(), b = await v.me();
  expect([b.state, b.today, b.memorizedUnits, b.focus]).toEqual([a.state, a.today, a.memorizedUnits, a.focus]);
  expect((await other.me()).state).toBe('setup');
  expect((await v.finish()).status).toBe(200);
  expect(apply).toThrow();
});
