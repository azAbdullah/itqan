import type { Method } from '../src/domain/clock';
import type { Day } from '../src/domain/dates';
import { JUZ_START, SURAHS, type Focus } from '../src/domain/quran';
import { MAX_READING, MIN_READING, requiredReading } from '../src/domain/reading';
import { lateExcuse, WIRDS, type WirdKind } from '../src/domain/verdict';
import { PAGES, type Unit } from '../src/domain/wird';
import { DAILY_UNITS, RABT_OPTIONS, STRONG_RABT, type AccountState, type HifzKind, type RabtOption, type StrongRabt, type Config, type DailyUnits, type ExcuseKind, type HifzTarget, type LegacyRow, type LogDay, type LogVerdict, type PriorRange } from '../src/shared/api';
import * as admin from './admin';
import { authorize, exactFields, requireState, type Authorized, type Route } from './authorize';
import { cityById } from './cities';
import { HttpError, json, sha256, type Deps, type Env } from './env';
import { pageHistory, pageOf, stats, statsOf } from './stats';
import { isRetryable, parseDay, toExcuse, UserState, type DayRecord, type ExcuseRecord } from './state';
import * as supervision from './supervision';

const CITY_INTERVAL = 7 * 86_400_000;
const LOG_PAGE = 30;
const EXPORT_PAGE = 300;
const ATTEMPTS = 4;
export const NAME_MAX = 50;

const EXCUSES: readonly ExcuseKind[] = ['illness', 'travel', 'exams', 'other'];
const READERS: AccountState[] = ['setup', 'active', 'suspended', 'awaiting_approval'];
const EVERYONE: AccountState[] = [...READERS, 'revoked'];

type Action = (state: UserState, body: Record<string, unknown>, now: number, user: Authorized['session']['user'], env: Env) => Promise<void> | void;
interface Endpoint extends Route {
  action?: Action;
  handle?: (env: Env, auth: Authorized, url: URL, now: number) => Promise<Response>;
}

export const ENDPOINTS: Endpoint[] = [
  { method: 'GET', path: '/api/me', states: EVERYONE },
  { method: 'GET', path: '/api/log', states: READERS, query: ['before'], handle: log },
  { method: 'GET', path: '/api/stats', states: READERS, handle: stats },
  { method: 'GET', path: '/api/page', states: READERS, query: ['n'], handle: pageHistory },
  {
    // The only name kept is the one the user writes; Google's is never asked for.
    method: 'POST', path: '/api/name', states: READERS, fields: ['name'], keyed: true,
    action: (s, b, now, user) => s.rename(user, parseReason(b.name, NAME_MAX), now),
  },
  { method: 'GET', path: '/api/export', states: EVERYONE, limit: 'export', handle: exportAll },
  {
    method: 'POST', path: '/api/setup', states: ['setup'], fields: ['config', 'prior'], keyed: true,
    action: (s, b, now, user, env) => {
      const prior = parsePrior(b.prior);
      // Everyone starts from nothing memorized (owner's decision, Dec 4); only the admin may bring pages in.
      // TEST_PRIOR exists only in the tests' environment, where scenarios start from known pages.
      if (prior.length && !user.isAdmin && env.TEST_PRIOR !== 'allow') throw new HttpError('bad_request');
      // A follower only has no wird of their own.
      if (!supervision.studies(user.role)) throw new HttpError('bad_request');
      return s.setup(parseConfig(b.config), prior, now);
    },
  },
  { method: 'GET', path: '/api/legacy', states: READERS, handle: legacy },
  {
    method: 'POST', path: '/api/import', states: ['setup'], fields: ['config', 'source', 'rows'], keyed: true,
    admin: true, maxBody: 512 * 1024,
    action: async (s, b, now) => {
      const rows = parseRows(b.rows);
      s.importRecord(parseConfig(b.config), parseSource(b.source), rows, await sha256(JSON.stringify(rows)), now);
    },
  },
  {
    method: 'POST', path: '/api/config', states: ['active'], keyed: true, fields: CONFIG_FIELDS(),
    action: (s, b, now) => s.changeConfig(parseConfig(b), now, CITY_INTERVAL),
  },
  {
    method: 'POST', path: '/api/done', states: ['active'], fields: ['day', 'wird'], optional: ['extra'], keyed: true,
    action: (s, b, now) => s.done(parseDayField(b.day), parseWird(b.wird), now, b.extra === undefined ? 0 : integer(b.extra, 0, MAX_READING)),
  },
  {
    method: 'POST', path: '/api/reading', states: ['active'], fields: ['daily', 'min'], keyed: true,
    action: (s, b, now) => s.setReading(integer(b.daily, 0, MAX_READING), integer(b.min, MIN_READING, MAX_READING), now),
  },
  {
    method: 'POST', path: '/api/reading-extra', states: ['active'], fields: ['day', 'extra'], keyed: true,
    action: (s, b, now) => s.addReadingExtra(parseDayField(b.day), integer(b.extra, 1, MAX_READING), now),
  },
  {
    method: 'POST', path: '/api/reading-excuse', states: ['active'], fields: ['day', 'reason'], keyed: true,
    action: (s, b, now) => s.readingExcuse(parseDayField(b.day), parseReason(b.reason), now),
  },
  {
    method: 'POST', path: '/api/excuse', states: ['active'], fields: ['day', 'reason'], keyed: true,
    action: (s, b, now) => s.excuse(parseDayField(b.day), parseReason(b.reason), now),
  },
  {
    method: 'POST', path: '/api/complete', states: ['active'], fields: ['day'], keyed: true,
    action: (s, b, now) => s.complete(parseDayField(b.day), now),
  },
  {
    method: 'POST', path: '/api/finish', states: ['active'], fields: ['day', 'hifz', 'target'], optional: ['hifzOn', 'times'], keyed: true,
    action: (s, b, now) => {
      if (typeof b.hifz !== 'boolean') throw new HttpError('bad_request');
      if (b.hifzOn !== undefined && b.hifzOn !== 'yesterday' && b.hifzOn !== 'today') throw new HttpError('bad_request');
      return s.finish(parseDayField(b.day), b.hifz, parseTarget(b.target), now, b.hifzOn ?? 'today', parseTimes(b.times));
    },
  },
  {
    method: 'POST', path: '/api/undo', states: ['active'], fields: ['day'], keyed: true,
    action: (s, b, now) => s.undo(parseDayField(b.day), now),
  },
  { method: 'GET', path: '/api/excuses', states: READERS, handle: excuses },
  {
    method: 'POST', path: '/api/review-days', states: ['active'], fields: ['days'], keyed: true,
    action: (s, b, now) => {
      if (b.days !== 6 && b.days !== 7) throw new HttpError('bad_request');
      return s.setReviewDays(b.days, now);
    },
  },
  {
    method: 'POST', path: '/api/rabt', states: ['active'], fields: ['rabtDays', 'strongRabt', 'split'], keyed: true,
    action: (s, b, now) => {
      if (!(RABT_OPTIONS as readonly unknown[]).includes(b.rabtDays)
        || !(RABT_OPTIONS as readonly unknown[]).includes(b.strongRabt)
        || typeof b.split !== 'boolean') throw new HttpError('bad_request');
      return s.setRabt(b.rabtDays as RabtOption, b.strongRabt as RabtOption, b.split, now);
    },
  },
  {
    method: 'POST', path: '/api/strong-rabt', states: ['active'], fields: ['days'], keyed: true,
    action: (s, b, now) => {
      if (!(STRONG_RABT as readonly unknown[]).includes(b.days)) throw new HttpError('bad_request');
      return s.setStrongRabt(b.days as StrongRabt, now);
    },
  },
  {
    method: 'POST', path: '/api/excuses', states: ['active'], fields: ['from', 'to', 'kind', 'details'], keyed: true,
    action: (s, b, now) => s.excuseRange(parseDayField(b.from), parseDayField(b.to),
      oneOf(b.kind, EXCUSES), parseReason(b.details, 280), now),
  },
  {
    method: 'POST', path: '/api/excuses/end', states: ['active'], fields: ['id'], keyed: true,
    action: (s, b, now) => {
      if (typeof b.id !== 'string') throw new HttpError('bad_request');
      return s.endExcuse(b.id, now);
    },
  },
  {
    method: 'POST', path: '/api/focus', states: ['active'], fields: ['focus'], keyed: true,
    action: (s, b, now) => s.chooseFocus(parseFocus(b.focus), now),
  },
  {
    method: 'POST', path: '/api/rest', states: ['active'], fields: ['extend'], keyed: true,
    action: (s, b, now) => {
      if (b.extend !== true) throw new HttpError('bad_request');
      s.extendRest(now);
    },
  },
  {
    method: 'POST', path: '/api/pledge', states: ['suspended', 'awaiting_approval'], fields: ['version'], keyed: true,
    action: (s, b, now) => s.pledge(integer(b.version, 1, 1e9), now),
  },
  // A follower's reads: each passes the guard first, with the student named by `id`.
  { method: 'GET', path: '/api/students', states: READERS, handle: supervision.students },
  { method: 'GET', path: '/api/students/log', states: READERS, query: ['id', 'before'], handle: studentLog },
  { method: 'GET', path: '/api/students/stats', states: READERS, query: ['id'], handle: studentStats },
  { method: 'GET', path: '/api/students/page', states: READERS, query: ['id', 'n'], handle: studentPage },
  { method: 'GET', path: '/api/students/notes', states: READERS, query: ['id'], handle: supervision.sentNotes },
  { method: 'GET', path: '/api/supervision', states: READERS, handle: supervision.overviewOf },
  { method: 'POST', path: '/api/role', states: READERS, keyed: true, fields: ['role'], handle: supervision.chooseRole },
  { method: 'POST', path: '/api/supervisors/invite', states: READERS, keyed: true, fields: ['email'], handle: supervision.invite },
  { method: 'POST', path: '/api/supervisors/cancel', states: READERS, keyed: true, fields: ['supervisorId'], handle: supervision.cancel },
  { method: 'POST', path: '/api/supervision/answer', states: READERS, keyed: true, fields: ['studentId', 'accept'], handle: supervision.answer },
  { method: 'POST', path: '/api/share-reasons', states: READERS, keyed: true, fields: ['share'], handle: supervision.shareReasons },
  { method: 'POST', path: '/api/notes', states: READERS, keyed: true, fields: ['studentId', 'text'], handle: supervision.sendNote },
  { method: 'POST', path: '/api/notes/read', states: READERS, keyed: true, fields: ['id'], handle: supervision.readNote },
  { method: 'GET', path: '/api/admin/overview', states: EVERYONE, admin: true, handle: admin.overview },
  { method: 'POST', path: '/api/admin/invite', states: EVERYONE, admin: true, keyed: true, fields: ['email', 'action', 'reason'], handle: admin.invite },
  { method: 'POST', path: '/api/admin/user', states: EVERYONE, admin: true, keyed: true, fields: ['userId', 'action', 'reason'], handle: admin.user },
  { method: 'POST', path: '/api/admin/cancel', states: EVERYONE, admin: true, keyed: true, fields: ['userId', 'day', 'reason'], handle: admin.cancelMiss },
  { method: 'POST', path: '/api/admin/publish', states: EVERYONE, admin: true, keyed: true, fields: ['kind', 'value', 'reason'], handle: admin.publish },
  { method: 'POST', path: '/api/admin/role', states: EVERYONE, admin: true, keyed: true, fields: ['userId', 'role', 'reason'], handle: supervision.setRole },
  {
    method: 'POST', path: '/api/admin/supervise', states: EVERYONE, admin: true, keyed: true,
    fields: ['studentId', 'supervisorId', 'action', 'reason'], handle: supervision.supervise,
  },
];

function CONFIG_FIELDS(): string[] {
  return ['cityId', 'method', 'fajrAdjust', 'dhuhrAdjust', 'dailyUnits'];
}

export async function handleApi(request: Request, url: URL, env: Env, deps: Deps): Promise<Response> {
  const endpoint = ENDPOINTS.find((e) => e.path === url.pathname && e.method === request.method);
  if (!endpoint) throw new HttpError('bad_request', ENDPOINTS.some((e) => e.path === url.pathname) ? 405 : 404);
  const auth = await authorize(request, env, endpoint, deps.now());
  if (endpoint.handle) return endpoint.handle(env, auth, url, deps.now());
  return run(env, deps, endpoint, auth);
}

/** Settles, acts and writes in one guarded batch; starts over when another writer came first. */
async function run(env: Env, deps: Deps, endpoint: Endpoint, { session, body, key }: Authorized): Promise<Response> {
  const { user, csrf } = session;
  const hash = endpoint.action ? await sha256(JSON.stringify([endpoint.path, body])) : '';
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const now = deps.now();
    const state = await UserState.load(env.DB, user.id, key);
    if (!state) throw new HttpError('unauthenticated');
    if (endpoint.action && state.remembered) {
      if (state.remembered.request_hash !== hash) throw new HttpError('conflict');
      return reply(state.remembered.response, state.remembered.status, csrf);
    }
    if (!user.revoked) await state.settle(now);
    let status = 200, response: string;
    try {
      requireState(endpoint, state.state(user, now));
      await endpoint.action?.(state, body, now, user, env);
      // A catch-up opens the next day, and setup the first one, in the same batch.
      if (endpoint.action) await state.settle(now);
      response = JSON.stringify(state.me(user, '', now));
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      status = e.status;
      response = JSON.stringify({ error: e.code });
    }
    try {
      // What changed nothing writes nothing: repeating it is harmless and costs no quota.
      if (state.changed) await state.commit(endpoint.action && status === 200 ? { key, hash, status, response, at: now } : undefined);
      return reply(response, status, csrf);
    } catch (e) {
      if (!isRetryable(e)) throw e;
    }
  }
  throw new HttpError('conflict');
}

/** The CSRF token belongs to the session, so it is never stored with a remembered reply. */
function reply(response: string, status: number, csrf: string): Response {
  return json(status === 200 ? response.replace('"csrf":""', () => `"csrf":${JSON.stringify(csrf)}`) : response, status);
}

// --- input ---

function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new HttpError('bad_request');
  return value;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new HttpError('bad_request');
  return value as T;
}
export function parseDayField(value: unknown): Day {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError('bad_request');
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw new HttpError('bad_request');
  return value;
}
const parseWird = (value: unknown): WirdKind => oneOf(value, WIRDS);

const METHODS: Method[] = ['MuslimWorldLeague', 'Egyptian', 'Karachi', 'UmmAlQura', 'Dubai', 'Qatar', 'Kuwait',
  'MoonsightingCommittee', 'Singapore', 'Turkey', 'NorthAmerica'];

function parseConfig(value: unknown): Config {
  const c = exactFields(value, CONFIG_FIELDS());
  if (typeof c.cityId !== 'string' || !cityById.has(c.cityId)) throw new HttpError('bad_request');
  if (!(DAILY_UNITS as readonly unknown[]).includes(c.dailyUnits)) throw new HttpError('bad_request');
  return {
    cityId: c.cityId, method: oneOf(c.method, METHODS),
    fajrAdjust: integer(c.fajrAdjust, -30, 30), dhuhrAdjust: integer(c.dhuhrAdjust, -30, 30),
    dailyUnits: c.dailyUnits as DailyUnits,
  };
}

function parseFocus(value: unknown): Focus | null {
  if (value === null) return null;
  const f = exactFields(value, ['kind', 'number']);
  const kind = oneOf(f.kind, ['surah', 'juz'] as const);
  return { kind, number: integer(f.number, 1, kind === 'surah' ? SURAHS.length : JUZ_START.length) };
}

function parseRange(value: unknown): PriorRange {
  const range = exactFields(value, ['fromPage', 'toPage']);
  const fromPage = integer(range.fromPage, 1, PAGES);
  return { fromPage, toPage: integer(range.toPage, fromPage, PAGES) };
}

/** 30 or 40 for the whole day from an older app, or the kind of each page in order. */
function parseTarget(value: unknown): HifzTarget | HifzKind[] | null {
  if (Array.isArray(value)) {
    if (value.length < 1 || value.length > 12 || !value.every((k) => k === 'new' || k === 'weak' || k === 'strong')) throw new HttpError('bad_request');
    return value as HifzKind[];
  }
  if (value !== null && value !== 30 && value !== 40) throw new HttpError('bad_request');
  return value;
}

/** When the device saw each wird marked «تم»: a whole number of ms per wird, any of the four. */
function parseTimes(value: unknown): Partial<Record<WirdKind, number>> {
  if (value === undefined) return {};
  const t = exactFields(value, [], WIRDS);
  for (const v of Object.values(t)) integer(v, 1, 9e15);
  return t as Partial<Record<WirdKind, number>>;
}

function parseReason(value: unknown, max = 300): string {
  if (typeof value !== 'string') throw new HttpError('bad_request');
  if (value.includes(' ')) throw new HttpError('bad_request'); // SQLite's length() stops there
  const reason = value.replace(/\s+/g, ' ').trim();
  if (reason.length < 1 || reason.length > max) throw new HttpError('bad_request');
  return reason;
}

function parseSource(value: unknown): string {
  if (typeof value !== 'string' || !/^[\p{L}\p{N} ._-]{1,60}$/u.test(value)) throw new HttpError('bad_request');
  return value;
}

const ROW_FIELDS = ['day', 'status', 'programDay', 'time', 'hifz', 'rabt', 'review', 'repeat', 'detailsRead', 'dateInferred'];
function parsePages(value: unknown): [number, number] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length !== 2) throw new HttpError('bad_request');
  const from = integer(value[0], 1, PAGES);
  return [from, integer(value[1], from, PAGES)];
}
/** Days strictly ascending; a done day may have no new pages, the others never have any. */
function parseRows(value: unknown): LegacyRow[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 2000) throw new HttpError('bad_request');
  let before = '';
  return value.map((item): LegacyRow => {
    const r = exactFields(item, ROW_FIELDS);
    const day = parseDayField(r.day), status = oneOf(r.status, ['done', 'excused', 'missed'] as const);
    if (day <= before) throw new HttpError('bad_request');
    before = day;
    const hifz = parsePages(r.hifz);
    if (hifz && status !== 'done') throw new HttpError('bad_request');
    if (r.time !== null && (typeof r.time !== 'string' || !/^([01]\d|2[0-3])(:[0-5]\d){2}$/.test(r.time))) throw new HttpError('bad_request');
    if (typeof r.detailsRead !== 'boolean' || typeof r.dateInferred !== 'boolean') throw new HttpError('bad_request');
    return {
      day, status, programDay: r.programDay === null ? null : integer(r.programDay, 1, 100_000), time: r.time as string | null,
      hifz, rabt: parsePages(r.rabt), review: parsePages(r.review),
      repeat: r.repeat === null ? null : integer(r.repeat, 0, 1000), detailsRead: r.detailsRead, dateInferred: r.dateInferred,
    };
  });
}

function parsePrior(value: unknown): Unit[] {
  if (!Array.isArray(value) || value.length > 200) throw new HttpError('bad_request');
  const units = new Set<Unit>();
  for (const item of value) {
    const { fromPage, toPage } = parseRange(item);
    for (let p = fromPage; p <= toPage; p++) units.add(p * 2 - 1).add(p * 2);
  }
  return [...units];
}

// --- reading ---

/** The one student named in the query, if this account follows them; else 404. */
function studentOf(env: Env, auth: Authorized, url: URL): Promise<string> {
  const ids = url.searchParams.getAll('id');
  return supervision.requireSupervises(env, auth.session.user, ids.length === 1 ? ids[0] : null);
}
async function studentLog(env: Env, auth: Authorized, url: URL): Promise<Response> {
  const id = await studentOf(env, auth, url);
  return logOf(env, id, url, await supervision.sharesReasons(env, id) ? (r) => r : supervision.kindOnly);
}
async function studentStats(env: Env, auth: Authorized, url: URL): Promise<Response> {
  return statsOf(env, await studentOf(env, auth, url));
}
async function studentPage(env: Env, auth: Authorized, url: URL): Promise<Response> {
  return pageOf(env, await studentOf(env, auth, url), url);
}

async function legacy(env: Env, { session }: Authorized): Promise<Response> {
  const { results } = await env.DB.prepare('SELECT data FROM legacy WHERE user_id = ? ORDER BY day DESC').bind(session.user.id).all<{ data: string }>();
  return json(`{"rows":[${results.map((r) => r.data).join(',')}]}`);
}

async function excuses(env: Env, { session }: Authorized): Promise<Response> {
  const { results } = await env.DB.prepare('SELECT * FROM excuses WHERE user_id = ? ORDER BY from_day DESC, created_at DESC LIMIT 200')
    .bind(session.user.id).all<ExcuseRecord>();
  return json({ excuses: results.map(toExcuse) });
}

function log(env: Env, { session }: Authorized, url: URL): Promise<Response> { return logOf(env, session.user.id, url, (r) => r); }

/** One page of closed days; a follower gets them through `reason`, which may hide what the student keeps to himself. */
export async function logOf(env: Env, id: string, url: URL, reason: (text: string | null) => string | null): Promise<Response> {
  const raw = url.searchParams.getAll('before');
  if (raw.length > 1) throw new HttpError('bad_request');
  const before = raw.length ? parseDayField(raw[0]) : '9999-12-31';
  const [days, cancelled] = await env.DB.batch<DayRecord>([
    env.DB.prepare('SELECT * FROM days WHERE user_id = ? AND verdict IS NOT NULL AND day < ? ORDER BY day DESC LIMIT ?')
      .bind(id, before, LOG_PAGE + 1),
    env.DB.prepare(`SELECT day FROM events INDEXED BY events_standing WHERE user_id = ? AND kind IN ('missed', 'suspended', 'reopened', 'miss_cancelled')
        AND kind = 'miss_cancelled'`).bind(id),
  ]);
  const gone = new Set(cancelled!.results.map((r) => r.day));
  const page: LogDay[] = days!.results.slice(0, LOG_PAGE).map((r) => {
    const d = parseDay(r);
    return {
      day: d.day, verdict: d.verdict as LogVerdict, cancelledMiss: d.verdict === 'missed' && gone.has(d.day),
      isRepeat: d.isRepeat, ...d.assignment,
      readingRequired: requiredReading(d.assignment.reading ?? [], d.readingExcuseAt != null ? d.readingMin ?? null : null).length,
      readingExcuseReason: reason(d.readingExcuseReason ?? null), readingExtra: d.readingExtra ?? 0, doneAt: d.doneAt, reportedAt: d.reportedAt ?? {}, excuseAt: d.excuseAt, excuseReason: reason(d.excuseReason), completedAt: d.completedAt,
      hifzTarget: d.hifzTarget, hifzKinds: d.hifzKinds, lateExcuse: lateExcuse(d.verdict, d.completedAt, d.bounds?.fajr),
    };
  });
  return json({ days: page, next: days!.results.length > LOG_PAGE ? page[page.length - 1]!.day : null });
}

/** SQLite builds the JSON, page by page, so a long history costs the Worker little CPU. */
async function exportAll(env: Env, { session }: Authorized, _url: URL, now: number): Promise<Response> {
  const id = session.user.id;
  const list = (inner: string, fields: string) =>
    `SELECT json_group_array(json_object(${fields})) AS j, count(*) AS n, max(cursor) AS c FROM (${inner})`;
  const sections: [string, string][] = [
    ['configs', list('SELECT *, effective_day AS cursor FROM configs WHERE user_id = ?1 AND effective_day > ?2 ORDER BY effective_day LIMIT ?3',
      `'effectiveDay', effective_day, 'config', json(config), 'createdAt', created_at`)],
    ['memorized', list('SELECT *, unit AS cursor FROM memorized WHERE user_id = ?1 AND unit > CAST(?2 AS INTEGER) ORDER BY unit LIMIT ?3 * 5',
      `'unit', unit, 'onDay', on_day`)],
    ['days', list('SELECT *, day AS cursor FROM days WHERE user_id = ?1 AND day > ?2 ORDER BY day LIMIT ?3',
      `'day', day, 'start', start_at, 'fajr', fajr_at, 'dhuhr', dhuhr_at, 'isRepeat', is_repeat, 'assignment', json(assignment),
       'doneAt', json(done_at), 'excuseAt', excuse_at, 'excuseReason', excuse_reason, 'completedAt', completed_at, 'verdict', verdict, 'closedAt', closed_at,
       'hifzTarget', hifz_target, 'hifzKinds', json(hifz_kinds), 'reportedAt', json(reported_at),
       'readingExcuseAt', reading_excuse_at, 'readingExcuseReason', reading_excuse_reason, 'readingMin', reading_min, 'readingExtra', reading_extra`)],
    ['excuses', list('SELECT *, id AS cursor FROM excuses WHERE user_id = ?1 AND id > ?2 ORDER BY id LIMIT ?3',
      `'id', id, 'from', from_day, 'to', to_day, 'last', last_day, 'kind', kind, 'details', details, 'createdAt', created_at, 'endedAt', ended_at`)],
    ['events', list('SELECT *, id AS cursor FROM events WHERE user_id = ?1 AND id > CAST(?2 AS INTEGER) ORDER BY id LIMIT ?3 * 5',
      `'at', at, 'kind', kind, 'day', day, 'data', json(data)`)],
    ['imports', list('SELECT *, id AS cursor FROM imports WHERE user_id = ?1 AND id > ?2 ORDER BY id LIMIT ?3',
      `'id', id, 'source', source, 'status', status, 'createdAt', created_at`)],
    ['legacy', list(`SELECT *, rowkey AS cursor FROM (SELECT *, import_id || printf(':%09d', row_no) AS rowkey FROM legacy WHERE user_id = ?1)
        WHERE rowkey > ?2 ORDER BY rowkey LIMIT ?3`,
      `'importId', import_id, 'row', row_no, 'day', day, 'data', json(data)`)],
    ['sessions', list('SELECT *, rowid AS cursor FROM sessions WHERE user_id = ?1 AND rowid > CAST(?2 AS INTEGER) ORDER BY rowid LIMIT ?3',
      `'createdAt', created_at, 'expiresAt', expires_at`)],
  ];
  const head = JSON.stringify({
    format: 1, exportedAt: now, name: session.user.name, email: session.user.email, invitedAs: session.user.inviteEmail,
  }).slice(0, -1);

  async function* parts(): AsyncGenerator<string> {
    yield head;
    for (const [name, sql] of sections) {
      const size = EXPORT_PAGE;
      let cursor: string | number = '', first = true;
      yield `,"${name}":[`;
      for (;;) {
        const row: { j: string; n: number; c: string | number | null } | null =
          await env.DB.prepare(sql).bind(id, cursor, size).first();
        if (!row || !row.n || row.c === null) break;
        yield (first ? '' : ',') + row.j.slice(1, -1);
        first = false;
        cursor = row.c;
        if (row.n < size) break;
      }
      yield ']';
    }
    // Only a download that reached its end counts as a kept copy.
    await env.DB.prepare('UPDATE users SET exported_at = ? WHERE id = ?').bind(now, id).run();
    yield '}';
  }
  const encoder = new TextEncoder(), source = parts();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await source.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (e) {
        // The download fails visibly instead of looking complete.
        controller.error(e);
      }
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="export.json"',
    },
  });
}
