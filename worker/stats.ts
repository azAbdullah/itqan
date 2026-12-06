import { addDays, type Day } from '../src/domain/dates';
import { UNITS } from '../src/domain/wird';
import type { PageHistory, Stats, WeekStats } from '../src/shared/api';
import type { Authorized } from './authorize';
import { HttpError, json, type Env } from './env';

/** Closed verdicts, imported ones too, oldest first. */
export interface VerdictRow { day: Day; verdict: string }

const HISTORY_DAYS = 800;
const empty = (): WeekStats => ({ done: 0, caught_up: 0, excused: 0, missed: 0, pages: 0 });

/** The last seven closed days, and the seven before them. Pages count memorized halves / 2. */
export function weeks(rows: VerdictRow[], memorizedOn: (Day | null)[], last: Day | null): { week: WeekStats; prevWeek: WeekStats } {
  const week = empty(), prevWeek = empty();
  if (!last) return { week, prevWeek };
  const from = addDays(last, -6), prevFrom = addDays(last, -13);
  const bucket = (day: Day) => (day >= from && day <= last ? week : day >= prevFrom && day < from ? prevWeek : null);
  for (const r of rows) {
    const b = bucket(r.day);
    if (b && (r.verdict === 'done' || r.verdict === 'caught_up' || r.verdict === 'excused' || r.verdict === 'missed')) b[r.verdict]++;
  }
  for (const on of memorizedOn) { const b = on ? bucket(on) : null; if (b) b.pages += 0.5; }
  return { week, prevWeek };
}

/** Days without a miss in a row: the current run ends at the last closed day. A suspended day breaks it. */
export function streaks(rows: VerdictRow[]): { current: number; longest: number } {
  let run = 0, longest = 0;
  for (const r of rows) {
    run = r.verdict === 'missed' || r.verdict === 'suspended' ? 0 : run + 1;
    longest = Math.max(longest, run);
  }
  return { current: run, longest };
}

export const stats = (env: Env, { session }: Authorized): Promise<Response> => statsOf(env, session.user.id);

/** The statistics of one account: its own, or a student's for a follower the guard let through. */
export async function statsOf(env: Env, id: string): Promise<Response> {
  const [days, legacy, memorized] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare('SELECT day, verdict FROM days WHERE user_id = ? AND verdict IS NOT NULL ORDER BY day').bind(id),
    env.DB.prepare(`SELECT day, json_extract(data, '$.status') AS verdict FROM legacy WHERE user_id = ? ORDER BY day`).bind(id),
    env.DB.prepare('SELECT unit, on_day, strong FROM memorized WHERE user_id = ?').bind(id),
  ]);
  const rows = [...legacy!.results, ...days!.results] as unknown as VerdictRow[];
  rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const last = rows.length ? rows[rows.length - 1]!.day : null;
  const mem = memorized!.results as unknown as { unit: number; on_day: Day | null; strong: number }[];
  // One character per half page: 0 not memorized, 1 memorized, 2 an old strong page.
  const units = Array<string>(UNITS).fill('0');
  for (const m of mem) units[m.unit - 1] = m.strong === 1 ? '2' : '1';
  // Of the last 30 closed days, how many recorded new pages: the pace of the forecast.
  const since = last ? addDays(last, -29) : null;
  const hifzDays = new Set(mem.filter((m) => m.on_day !== null && since !== null && m.on_day >= since).map((m) => m.on_day));
  const pagesOn = new Map<Day, number>();
  for (const m of mem) if (m.on_day) pagesOn.set(m.on_day, (pagesOn.get(m.on_day) ?? 0) + 0.5);
  const body: Stats = {
    ...weeks(rows, mem.map((m) => m.on_day), last), streak: streaks(rows), units: units.join(''),
    // Every closed day of the last 800, for weekly and monthly tables on the device.
    history: rows.slice(-HISTORY_DAYS).map((r) => [r.day, r.verdict, pagesOn.get(r.day) ?? 0]),
    days30: since ? rows.filter((r) => r.day >= since).length : 0, hifzDays30: hifzDays.size,
  };
  return json(body);
}

/** Where one page appeared: memorized when and how, and the days it was in each wird. Last 400 days. */
export const pageHistory = (env: Env, { session }: Authorized, url: URL): Promise<Response> => pageOf(env, session.user.id, url);

export async function pageOf(env: Env, id: string, url: URL): Promise<Response> {
  const raw = url.searchParams.getAll('n');
  const n = raw.length === 1 ? Number(raw[0]) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > UNITS / 2) throw new HttpError('bad_request');
  const a = n * 2 - 1, b = n * 2;
  const [mem, found] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare('SELECT unit, on_day, strong FROM memorized WHERE user_id = ? AND unit IN (?, ?)').bind(id, a, b),
    // SQLite filters the lists, so the Worker parses no assignment.
    env.DB.prepare(`SELECT day, verdict,
        EXISTS (SELECT 1 FROM json_each(assignment, '$.repeat') WHERE value IN (?2, ?3)) AS repeat,
        EXISTS (SELECT 1 FROM json_each(assignment, '$.rabt') WHERE value IN (?2, ?3)) AS rabt,
        EXISTS (SELECT 1 FROM json_each(assignment, '$.review') WHERE json_extract(value, '$.unit') IN (?2, ?3)) AS review
      FROM (SELECT day, verdict, assignment FROM days WHERE user_id = ?1 ORDER BY day DESC LIMIT 400)
      WHERE repeat OR rabt OR review ORDER BY day`).bind(id, a, b),
  ]);
  const m = mem!.results as unknown as { unit: number; on_day: Day | null; strong: number }[];
  const on = m.map((x) => x.on_day).filter((d): d is Day => d !== null).sort()[0] ?? null;
  const body: PageHistory = {
    page: n, memorized: m.length > 0, on, strong: m.some((x) => x.strong === 1),
    days: (found!.results as unknown as { day: Day; verdict: string | null; repeat: number; rabt: number; review: number }[]).map((r) => ({
      day: r.day, verdict: r.verdict, wird: r.repeat ? 'repeat' : r.rabt ? 'rabt' : 'review',
    })),
  };
  return json(body);
}
