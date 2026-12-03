// Writes private/transfer.sql: one local account, to be applied to the published database after
// its owner has signed in there once and before setup. Usage:
//   node tools/transfer.mjs <local email> <published email>
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TABLES = {
  configs: ['effective_day', 'config', 'created_at'],
  days: ['day', 'start_at', 'fajr_at', 'dhuhr_at', 'is_repeat', 'assignment', 'done_at', 'excuse_at', 'excuse_reason', 'completed_at', 'verdict', 'closed_at'],
  memorized: ['unit', 'on_day'],
  events: ['at', 'kind', 'day', 'data'],
  imports: ['id', 'source', 'fingerprint', 'status', 'created_at'],
  legacy: ['import_id', 'row_no', 'day', 'data'],
};
const ORDER = { configs: 'effective_day', days: 'day', memorized: 'unit', events: 'id', imports: 'id', legacy: 'import_id, row_no' };
const PLAN = ['version', 'memorized_count', 'pending_repeat', 'cycle', 'city_changed_at', 'pledge_for', 'next_due',
  'focus', 'focus_started', 'focus_left', 'next_focus', 'half_page', 'rest_until', 'restart_on'];

const lit = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

/** query(sql) returns rows. The SQL fails as a whole when the target has already begun. */
export function buildTransfer(query, from, to) {
  const user = query(`SELECT id FROM users WHERE email = ${lit(from)}`);
  if (user.length !== 1) throw new Error(`No local account ${from}`);
  const id = lit(user[0].id), target = `(SELECT id FROM users WHERE email = ${lit(to)})`;
  const out = [
    // NOT NULL on user_id stops everything when the published account does not exist.
    `INSERT INTO configs (user_id, effective_day, config, created_at) SELECT NULL, '', '{}', 0 WHERE (SELECT count(*) FROM users WHERE email = ${lit(to)}) <> 1
       OR EXISTS (SELECT 1 FROM configs WHERE user_id = ${target}) OR EXISTS (SELECT 1 FROM days WHERE user_id = ${target});`,
  ];
  const [plan] = query(`SELECT ${PLAN.join(', ')} FROM plan_state WHERE user_id = ${id}`);
  out.push(`UPDATE plan_state SET ${PLAN.map((c) => `${c} = ${lit(plan[c])}`).join(', ')} WHERE user_id = ${target};`);
  for (const [table, columns] of Object.entries(TABLES)) {
    for (const row of query(`SELECT ${columns.join(', ')} FROM ${table} WHERE user_id = ${id} ORDER BY ${ORDER[table]}`)) {
      out.push(`INSERT INTO ${table} (user_id, ${columns.join(', ')}) VALUES (${target}, ${columns.map((c) => lit(row[c])).join(', ')});`);
    }
  }
  return out.join('\n') + '\n';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) throw new Error('Usage: node tools/transfer.mjs <local email> <published email>');
  const query = (sql) => JSON.parse(execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'itqan',
    '--local', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }))[0].results;
  const sql = buildTransfer(query, from, to.toLowerCase());
  writeFileSync('private/transfer.sql', sql);
  console.log(`private/transfer.sql: ${sql.split('\n').length - 1} lines`);
}
