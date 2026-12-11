import { boundsOf, hijriMonth, programDay, type Bounds, type Place } from '../src/domain/clock';
import { addDays, daysBetween, type Day } from '../src/domain/dates';
import { focusPages, type Focus } from '../src/domain/quran';
import { LONG_SUSPENSION_DAYS, REST_DAYS, standing, type Standing, type StandingEvent } from '../src/domain/standing';
import { canComplete, canExcuse, canReadingExcuse, judge, required, type Progress, type Verdict, type WirdKind } from '../src/domain/verdict';
import { afterReading, coveredPages, readingFor, readingPages, requiredReading, wrapPage } from '../src/domain/reading';
import { freshAssignment, memorize, nextHifz, repeatAssignment, pageOf, type Assignment, type Cycle, type Plan, type Unit } from '../src/domain/wird';
import type { AccountState, Config, Excuse, ExcuseKind, FocusState, HifzKind, HifzOn, HifzTarget, LegacyRow, LogVerdict, Me, RabtOption, RestState, ReviewDays, StrongRabt, Today } from '../src/shared/api';
import type { User } from './authorize';
import { cityById } from './cities';
import { HttpError } from './env';

/** Days added by one request or cron run, so that a long absence cannot use up its CPU time. */
const MAX_STEPS = 60;

/** How far ahead of the server a phone's reported time may be. */
const CLOCK_SLACK_MS = 2 * 60_000;

export interface DayRow {
  day: Day;
  bounds: Bounds | null;
  isRepeat: boolean;
  assignment: Assignment;
  doneAt: Partial<Record<WirdKind, number>>;
  excuseAt: number | null;
  excuseReason: string | null;
  completedAt: number | null;
  verdict: LogVerdict | null;
  closedAt: number | null;
  hifzTarget: HifzTarget | null;
  hifzKinds: HifzKind[] | null;
  /** When the student's device saw each wird marked «تم»; reported, not the server's clock. */
  reportedAt?: Partial<Record<WirdKind, number>>;
  /** The reading excuse: when, why, and the minimum it left; and the pages read beyond the wird. */
  readingExcuseAt?: number | null;
  readingExcuseReason?: string | null;
  readingMin?: number | null;
  readingExtra?: number;
}

export interface DayRecord {
  day: Day; start_at: number | null; fajr_at: number | null; dhuhr_at: number | null; is_repeat: number;
  assignment: string; done_at: string; excuse_at: number | null; excuse_reason: string | null; completed_at: number | null;
  verdict: LogVerdict | null; closed_at: number | null; hifz_target: HifzTarget | null; hifz_kinds: string | null; reported_at?: string;
  reading_excuse_at?: number | null; reading_excuse_reason?: string | null; reading_min?: number | null; reading_extra?: number;
}
export interface ExcuseRecord {
  id: string; from_day: Day; to_day: Day; last_day: Day; kind: ExcuseKind; details: string; ended_at: number | null;
}
interface PlanRecord {
  version: number; memorized_count: number; pending_repeat: string; cycle: string | null;
  city_changed_at: number | null; pledge_for: Day | null; next_due: number | null;
  focus: string | null; focus_started: number; focus_left: number; next_focus: string | null; half_page: number | null;
  rest_until: Day | null; restart_on: Day | null; excuses: string; undo: string | null; rabt_days: RabtOption; strong_rabt: StrongRabt; split_rabt: number; review_days: ReviewDays;
  reading_daily: number; reading_min: number; reading_next: number;
}
/** The plan as it was before a day was completed. */
interface Undo {
  day: Day; memorized_count: number; pending_repeat: string; focus: string | null; focus_started: number;
  focus_left: number; next_focus: string | null; half_page: number | null; units: Unit[]; nextAfter?: string | null; readingNext?: number;
}
export interface EventRecord { kind: string; day: Day }
type EventKind = 'setup' | 'config' | 'done' | 'excused' | 'completed' | 'missed' | 'suspension_started' | 'pledged'
  | 'suspended' | 'reopened' | 'miss_cancelled' | 'focus_asked' | 'focus_started' | 'focus_dropped' | 'focus_finished'
  | 'rest_started' | 'rest_extended';
interface NewEvent { at: number; kind: EventKind; day: Day; data: unknown }
export interface Remembered { request_hash: string; status: number; response: string }

export const toExcuse = (r: ExcuseRecord): Excuse => ({
  id: r.id, from: r.from_day, to: r.to_day, last: r.last_day, kind: r.kind, details: r.details, endedAt: r.ended_at,
});
export const EXCUSE_NAME: Record<ExcuseKind, string> = { illness: 'مرض', travel: 'سفر', exams: 'اختبارات', other: 'أخرى' };
const reasonOf = (e: Excuse): string => `${EXCUSE_NAME[e.kind]}: ${e.details}`;

const months = new Map<string, string>();
export function monthOf(day: Day, shift: -1 | 0 | 1): string {
  const key = `${day}${shift}`;
  let month = months.get(key);
  if (!month) {
    if (months.size > 2000) months.clear();
    months.set(key, month = hijriMonth(day, shift));
  }
  return month;
}

export function placeOf(config: Config): Place {
  const city = cityById.get(config.cityId);
  if (!city) throw new Error('unknown_city');
  return {
    latitude: city.latitude, longitude: city.longitude, timeZone: city.timeZone,
    method: config.method, fajrAdjust: config.fajrAdjust, dhuhrAdjust: config.dhuhrAdjust,
  };
}

export function parseDay(r: DayRecord): DayRow {
  return {
    day: r.day, isRepeat: r.is_repeat === 1, assignment: parseAssignment(r.assignment), doneAt: JSON.parse(r.done_at),
    bounds: r.start_at === null || r.fajr_at === null || r.dhuhr_at === null ? null
      : { start: r.start_at, fajr: r.fajr_at, dhuhr: r.dhuhr_at },
    excuseAt: r.excuse_at, excuseReason: r.excuse_reason, completedAt: r.completed_at, verdict: r.verdict, closedAt: r.closed_at,
    hifzTarget: r.hifz_target, hifzKinds: r.hifz_kinds === null || r.hifz_kinds === undefined ? null : JSON.parse(r.hifz_kinds) as HifzKind[],
    reportedAt: r.reported_at ? JSON.parse(r.reported_at) as Partial<Record<WirdKind, number>> : {},
    readingExcuseAt: r.reading_excuse_at ?? null, readingExcuseReason: r.reading_excuse_reason ?? null,
    readingMin: r.reading_min ?? null, readingExtra: r.reading_extra ?? 0,
  };
}

/** A day of the first version kept its reading in quarters: it is left out (owner, Dec 7: pages instead). */
function parseAssignment(text: string): Assignment {
  const a = JSON.parse(text) as Assignment & { reading?: unknown };
  const { reading, ...rest } = a, pages = readingPages(reading);
  return pages ? { ...rest, reading: pages } : rest;
}

export function isRetryable(e: unknown): boolean {
  return e instanceof Error && /stale_version|UNIQUE constraint failed/.test(e.message);
}

/**
 * One user's state in memory. settle() and the action methods change it; commit() writes all
 * the changes in one batch guarded by the version that was read.
 */
export const NAME_CHANGES = 2, NAME_WINDOW_MS = 30 * 86_400_000, AMOUNT_CHANGES = 5, EXPORT_EVERY_MS = 7 * 86_400_000;

export class UserState {
  private dirty = false;
  /** The name the user wrote, saved with the next commit; Google's name is never taken. */
  private newName: string | null = null;
  private nameChanges: number[] = [];
  private stepsLeft = MAX_STEPS;
  private newDays: DayRow[] = [];
  private changedDay: DayRow | null = null;
  private newEvents: NewEvent[] = [];
  private newMemorized: { unit: Unit; on: Day | null; strong?: 1 }[] = [];
  private strongUnits: Set<Unit> | null = null;
  private newConfig: { effective: Day; config: Config; at: number } | null = null;
  private memorizedMap: Map<Unit, Day | null> | null = null;
  private newImport: { id: string; source: string; fingerprint: string; at: number; rows: LegacyRow[] } | null = null;

  private forgotten: Unit[] = [];
  private newExcuse: Excuse | null = null;
  private newExcuseAt = 0;
  private endedExcuse: Excuse | null = null;

  private constructor(
    private readonly db: D1Database, private readonly userId: string, private readonly plan: PlanRecord,
    public last: DayRow | null, private readonly configs: { effective: Day; config: Config }[],
    private events: StandingEvent[], private readonly shift: -1 | 0 | 1,
    private readonly pauses: { started_at: number; ended_at: number | null }[],
    private readonly announcement: string | null, private readonly pledgeText: { version: number; text: string } | null,
    public readonly remembered: Remembered | null, private readonly excuses: Excuse[],
  ) {}

  /** Null when the account no longer exists. */
  static async load(db: D1Database, userId: string, key: string): Promise<UserState | null> {
    const q = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args);
    const rows = (await db.batch<unknown>([
      // The running and coming excuses come with it: a query of their own would pass the cron's limit.
      q(`SELECT *, (SELECT json_group_array(json_object('id', id, 'from', from_day, 'to', to_day, 'last', last_day,
             'kind', kind, 'details', details, 'endedAt', ended_at)) FROM excuses WHERE user_id = ?1 AND last_day >=
             ifnull((SELECT max(day) FROM days WHERE user_id = ?1), '')) AS excuses
           FROM plan_state WHERE user_id = ?1`, userId),
      q('SELECT * FROM days WHERE user_id = ? ORDER BY day DESC LIMIT 1', userId),
      // Every config from the one in force on the last settled day.
      q(`SELECT effective_day, config FROM configs WHERE user_id = ?1 AND effective_day >= ifnull(
           (SELECT max(effective_day) FROM configs WHERE user_id = ?1 AND effective_day <=
             (SELECT max(day) FROM days WHERE user_id = ?1)), '') ORDER BY effective_day`, userId),
      q(`SELECT kind, day FROM events INDEXED BY events_standing WHERE user_id = ?
           AND kind IN ('missed', 'suspended', 'reopened', 'miss_cancelled') ORDER BY id`, userId),
      q('SELECT text FROM announcements WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'),
      q('SELECT version, text FROM pledge_texts ORDER BY version DESC LIMIT 1'),
      q(`SELECT value FROM settings WHERE key = 'hijri_shift'`),
      q('SELECT request_hash, status, response FROM idempotency WHERE user_id = ? AND key = ?', userId, key),
      q('SELECT started_at, ended_at FROM pauses WHERE user_id = ?', userId),
    ])).map((r) => r.results);
    const plan = rows[0]![0] as PlanRecord | undefined;
    if (!plan) return null;
    const last = rows[1]![0] as DayRecord | undefined;
    const events = rows[3] as EventRecord[];
    const shift = Number((rows[6]![0] as { value: string } | undefined)?.value ?? 0);
    return new UserState(db, userId, plan, last ? parseDay(last) : null,
      (rows[2] as { effective_day: Day; config: string }[]).map((c) => ({ effective: c.effective_day, config: JSON.parse(c.config) })),
      toStanding(events),
      shift === 1 || shift === -1 ? shift : 0,
      rows[8] as { started_at: number; ended_at: number | null }[],
      (rows[4]![0] as { text: string } | undefined)?.text ?? null,
      (rows[5]![0] as { version: number; text: string } | undefined) ?? null,
      (rows[7]![0] as Remembered | undefined) ?? null, (JSON.parse(plan.excuses) as Excuse[]).sort((a, b) => (a.from < b.from ? -1 : 1)));
  }

  // --- time and standing ---

  private configOn(day: Day): Config {
    let found = this.configs[0];
    for (const c of this.configs) if (c.effective <= day) found = c;
    if (!found) throw new Error('no_config');
    return found.config;
  }
  private place(day: Day): Place { return placeOf(this.configOn(day)); }
  private startOf(day: Day): number { return boundsOf(day, this.place(day)).start; }

  /** The program day now, with the config in force on it. */
  programDay(now: number): Day {
    let day = programDay(now, placeOf(this.configs[this.configs.length - 1]!.config));
    while (this.startOf(day) > now) day = addDays(day, -1);
    while (this.startOf(addDays(day, 1)) <= now) day = addDays(day, 1);
    return day;
  }

  private standingOn(day: Day): Standing {
    return standing(this.events.filter((e) => e.day <= day), day, (d) => monthOf(d, this.shift));
  }

  state(user: User, now: number): AccountState {
    if (user.revoked) return 'revoked';
    if (!this.configs.length) return 'setup';
    const since = this.currentStanding(now).suspendedSince;
    if (since === null) return 'active';
    return this.plan.pledge_for === since ? 'awaiting_approval' : 'suspended';
  }

  private currentStanding(now: number): Standing {
    if (!this.configs.length) return standing([], '2000-01-01', () => '');
    const today = this.programDay(now);
    return this.standingOn(this.last && this.last.day > today ? this.last.day : today);
  }

  // --- settling ---

  /** Closes every expired day and opens the current one. Requests and the cron share it. */
  async settle(now: number): Promise<void> {
    if (!this.configs.length) return;
    // An open day whose reading was in quarters (or none) while the wird is on gets its pages, once.
    const open = this.last;
    if (open && open.verdict === null && open.bounds && !open.assignment.reading && open.doneAt.reading === undefined && this.plan.reading_daily) {
      const withPages = this.withReading(open.assignment);
      if (withPages.reading) { open.assignment = withPages; this.touch(open); }
    }
    let today: Day | null = null;
    while (this.stepsLeft > 0) {
      const last = this.last;
      if (last && last.verdict === null) {
        if (this.standingOn(last.day).suspendedSince !== null) {
          // Suspended by the admin while open: no verdict, the same wird waits.
          this.close(last, 'suspended', now);
        } else if (this.verdictOf(last, now) === 'missed' && this.paused(last.bounds!)) {
          // The invite was revoked during it: not a miss, the same wird waits.
          this.close(last, 'suspended', now);
        } else if (this.verdictOf(last, now) === 'missed') {
          this.close(last, 'missed', now);
          this.events.push({ type: 'missed', day: last.day });
          this.record(now, 'missed', last.day);
          if (this.standingOn(last.day).suspendedSince === last.day) this.record(now, 'suspension_started', last.day);
        } else return;
        continue;
      }
      today ??= this.programDay(now);
      const next: Day = last ? addDays(last.day, 1) : today;
      if (next > today) return;
      if (last && this.standingOn(next).suspendedSince !== null) {
        // The current day stays unrecorded: it opens if the account is reopened during it.
        if (next === today) return;
        this.append(await this.suspendedDay(last, next, now));
      } else {
        this.append(await this.openDay(last, next, now));
      }
      this.stepsLeft--;
    }
  }

  private paused(b: Bounds): boolean {
    return this.pauses.some((p) => p.started_at < b.dhuhr && (p.ended_at === null || p.ended_at > b.start));
  }

  /** Progress as the domain sees it. */
  private progress(row: DayRow): Progress {
    const p: Progress = { doneAt: row.doneAt };
    if (row.excuseAt !== null) p.excuseAt = row.excuseAt;
    if (row.completedAt !== null) p.completedAt = row.completedAt;
    return p;
  }
  private verdictOf(row: DayRow, now: number): Verdict {
    return judge(row.assignment, this.progress(row), row.bounds!, now);
  }

  private async openDay(last: DayRow | null, day: Day, now: number): Promise<DayRow> {
    const isRepeat = last !== null && this.leavesWird(last);
    let assignment: Assignment;
    if (last && isRepeat) {
      assignment = await this.waiting(last);
      if (this.plan.rest_until !== null && day < this.plan.rest_until) assignment = { ...assignment, hifz: [] };
    } else {
      const config = this.configOn(day);
      const memorized = await this.allMemorized();
      this.applyFocus(memorized, day, now);
      const fresh = freshAssignment({
        focus: this.focusNow(), dailyUnits: config.dailyUnits, memorized, rabtDays: this.plan.rabt_days,
        strong: this.strongUnits ?? new Set(), strongRabt: this.plan.split_rabt ? this.plan.strong_rabt : this.plan.rabt_days, reviewDays: this.plan.review_days,
        restUntil: this.plan.rest_until,
        pendingRepeat: this.pending(), cycle: this.plan.cycle === null ? null : JSON.parse(this.plan.cycle) as Cycle,
      } satisfies Plan, day);
      assignment = fresh.assignment;
      this.plan.pending_repeat = JSON.stringify([...fresh.plan.pendingRepeat]);
      this.plan.cycle = JSON.stringify(fresh.plan.cycle);
    }
    // Unread reading comes again from the same page; read reading has already moved the pointer on.
    assignment = this.withReading(assignment);
    const bounds = boundsOf(day, this.place(day));
    const excuse = assignment.hifz.length ? this.excuses.find((e) => e.from <= day && day <= e.last) : undefined;
    return {
      day, bounds, isRepeat, assignment, doneAt: {}, excuseAt: excuse ? bounds.start : null,
      excuseReason: excuse ? reasonOf(excuse) : null, completedAt: null, verdict: null, closedAt: null, hifzTarget: null, hifzKinds: null,
    };
  }

  private async waiting(last: DayRow): Promise<Assignment> {
    // Read once however many days wait: one query a day would pass D1's limit.
    return repeatAssignment(last.assignment, await this.allMemorized());
  }

  /** A missed day repeats, and so does one that the admin stopped while it was open. */
  private leavesWird(last: DayRow): boolean {
    return last.verdict === 'missed' || (last.verdict === 'suspended' && (last.bounds !== null || last.isRepeat));
  }

  private async suspendedDay(last: DayRow, day: Day, now: number): Promise<DayRow> {
    const isRepeat = this.leavesWird(last);
    return {
      day, bounds: null, isRepeat, assignment: isRepeat ? await this.waiting(last) : { repeat: [], rabt: [], review: [], hifz: [] },
      doneAt: {}, excuseAt: null, excuseReason: null, completedAt: null, verdict: 'suspended', closedAt: now, hifzTarget: null, hifzKinds: null,
    };
  }

  private append(row: DayRow): void {
    this.newDays.push(row);
    this.last = row;
    this.dirty = true;
  }
  private touch(row: DayRow): void {
    if (!this.newDays.includes(row)) this.changedDay = row;
    this.dirty = true;
  }
  private close(row: DayRow, verdict: LogVerdict, now: number): void {
    row.verdict = verdict;
    row.closedAt = now;
    this.touch(row);
  }
  private record(at: number, kind: EventKind, day: Day, data: unknown = {}): void {
    this.newEvents.push({ at, kind, day, data });
    this.dirty = true;
  }

  // --- the reading wird ---

  /** The day's wirds with today's reading from the pointer, or none while it is off. */
  private withReading(a: Assignment): Assignment {
    const { reading: _old, ...rest } = a;
    const reading = this.plan.reading_daily
      ? readingFor(this.plan.reading_next, this.plan.reading_daily, coveredPages(rest.rabt, rest.review)) : [];
    return reading.length ? { ...rest, reading } : rest;
  }

  /** The pages the day requires: all of them, or the minimum its reading excuse left. */
  private readingRequired(row: DayRow): number[] {
    return requiredReading(row.assignment.reading ?? [], row.readingExcuseAt != null ? row.readingMin ?? null : null);
  }

  /** On, off (0), and the amounts; it reaches the open day at once while its reading is untouched (owner, Dec 7). */
  async setReading(daily: number, min: number, now: number): Promise<void> {
    if (daily !== 0 && min > daily) throw new HttpError('bad_request');
    if (daily === this.plan.reading_daily && min === this.plan.reading_min) return;
    await this.limitChanges('config', now);
    this.plan.reading_daily = daily;
    this.plan.reading_min = min;
    this.dirty = true;
    const open = this.last;
    if (open && open.verdict === null && open.bounds && open.doneAt.reading === undefined && open.readingExcuseAt == null) {
      open.assignment = this.withReading(open.assignment);
      this.touch(open);
    }
    this.record(now, 'config', open?.day ?? this.programDay(now), { reading: { daily, min } });
  }

  /**
   * More pages read after the reading was recorded: the extra only goes up, and only until the next day
   * opens, even once the day is completed (owner, Dec 7). The next reading moves on by the difference.
   */
  addReadingExtra(day: Day, extra: number, now: number): void {
    const row = this.last;
    if (!row || row.day !== day || this.programDay(now) !== day || row.doneAt.reading === undefined) throw new HttpError('closed');
    const before = row.readingExtra ?? 0;
    if (extra <= before) throw new HttpError('bad_request');
    row.readingExtra = extra;
    this.plan.reading_next = wrapPage(this.plan.reading_next + extra - before);
    this.dirty = true;
    this.touch(row);
    this.record(now, 'done', day, { wird: 'reading', extra, more: true });
  }

  /** Today's reading goes down to the student's minimum; it needs a reason and uses no monthly chance. */
  readingExcuse(day: Day, reason: string, now: number): void {
    const row = this.openRow(day);
    if (row.readingExcuseAt != null) return;
    if (!canReadingExcuse(row.assignment, this.progress(row), row.bounds!, now, this.plan.reading_min)) throw new HttpError('excuse_not_allowed');
    row.readingExcuseAt = now;
    row.readingExcuseReason = reason;
    row.readingMin = this.plan.reading_min;
    this.touch(row);
    this.record(now, 'excused', day, { reading: true, reason });
  }

  // --- plan ---

  private pending(): Set<Unit> { return new Set(JSON.parse(this.plan.pending_repeat) as Unit[]); }

  private async allMemorized(): Promise<Map<Unit, Day | null>> {
    if (!this.memorizedMap) {
      const { results } = await this.db.prepare('SELECT unit, on_day, strong FROM memorized WHERE user_id = ?')
        .bind(this.userId).all<{ unit: Unit; on_day: Day | null; strong: number }>();
      this.memorizedMap = new Map(results.map((r) => [r.unit, r.on_day]));
      this.strongUnits = new Set(results.filter((r) => r.strong === 1).map((r) => r.unit));
      for (const m of this.newMemorized) {
        this.memorizedMap.set(m.unit, m.on);
        if (m.strong) this.strongUnits.add(m.unit);
      }
    }
    return this.memorizedMap;
  }

  private async memorizedAmong(units: Unit[]): Promise<Map<Unit, Day | null>> {
    if (this.memorizedMap || !units.length) return this.memorizedMap ?? new Map();
    const { results } = await this.db.prepare(
      'SELECT unit, on_day FROM memorized WHERE user_id = ? AND unit IN (SELECT value FROM json_each(?))')
      .bind(this.userId, JSON.stringify(units)).all<{ unit: Unit; on_day: Day | null }>();
    const found = new Map(results.map((r) => [r.unit, r.on_day]));
    for (const m of this.newMemorized) found.set(m.unit, m.on);
    return found;
  }

  // --- actions; each validates before changing anything ---

  setup(config: Config, prior: Unit[], now: number): void {
    const day = programDay(now, placeOf(config));
    this.newConfig = { effective: day, config, at: now };
    this.configs.push({ effective: day, config });
    this.newMemorized = prior.map((unit) => ({ unit, on: null }));
    this.memorizedMap = new Map(prior.map((unit) => [unit, null]));
    this.plan.memorized_count = prior.length;
    this.record(now, 'setup', day, { config, prior: prior.length });
  }

  /** Like setup, with the days the pages were really memorized on elsewhere. */
  importRecord(config: Config, source: string, rows: LegacyRow[], fingerprint: string, now: number): void {
    const today = programDay(now, placeOf(config));
    if (rows.some((r) => r.day >= today)) throw new HttpError('bad_request');
    // Everything is checked before anything changes: a refusal is committed too.
    const seen = new Map<Unit, Day>();
    for (const r of rows) {
      if (r.status !== 'done' || !r.hifz) continue;
      for (let u = r.hifz[0] * 2 - 1; u <= r.hifz[1] * 2; u++) {
        if (seen.has(u)) throw new HttpError('bad_request');
        seen.set(u, r.day);
      }
    }
    this.setup(config, [], now);
    this.newMemorized = [...seen].map(([unit, on]) => ({ unit, on }));
    this.memorizedMap = new Map(seen);
    this.plan.memorized_count = seen.size;
    // Only the last day's pages still wait for their repeat.
    const last = rows[rows.length - 1]!;
    this.plan.pending_repeat = JSON.stringify(last.status === 'done' ? [...seen].filter(([, on]) => on === last.day).map(([u]) => u) : []);
    this.newImport = { id: crypto.randomUUID(), source, fingerprint, at: now, rows };
  }

  async changeConfig(config: Config, now: number, cityInterval: number): Promise<void> {
    const latest = this.configs[this.configs.length - 1]!.config;
    if ((Object.keys(config) as (keyof Config)[]).every((k) => config[k] === latest[k])) return;
    await this.limitChanges('config', now);
    if (config.cityId !== latest.cityId) {
      if (this.plan.city_changed_at !== null && now - this.plan.city_changed_at < cityInterval) throw new HttpError('conflict');
      this.plan.city_changed_at = now;
    }
    const today = this.programDay(now);
    const amount = config.dailyUnits !== latest.dailyUnits;
    if (amount) await this.limitAmount(today, now);
    const effective = addDays(this.last && this.last.day > today ? this.last.day : today, 1);
    // The open day takes the new amount at once, unless it is excused, repeated, resting or its hifz is recorded.
    const open = this.last;
    const sameDay = amount && open !== null && open.day === today && open.verdict === null && !open.isRepeat
      && open.excuseAt === null && open.doneAt.hifz === undefined && open.assignment.hifz.length > 0;
    if (sameDay) {
      open.assignment = { ...open.assignment, hifz: nextHifz(await this.allMemorized(), this.focusNow(), config.dailyUnits) };
      this.touch(open);
    }
    this.newConfig = { effective, config, at: now };
    const pending = this.configs.find((c) => c.effective === effective);
    if (pending) pending.config = config;
    else this.configs.push({ effective, config });
    this.record(now, 'config', effective, amount ? { config, amount: true, sameDay } : { config });
  }

  /** How long old strong pages stay in rabt; it reaches every strong page, earlier ones too. */
  async setStrongRabt(days: StrongRabt, now: number): Promise<void> {
    const split = days !== this.plan.rabt_days ? 1 : this.plan.split_rabt;
    if (days === this.plan.strong_rabt && split === this.plan.split_rabt) return;
    await this.limitChanges('config', now);
    this.plan.strong_rabt = days;
    this.plan.split_rabt = split;
    this.dirty = true;
    this.record(now, 'config', this.last?.day ?? this.programDay(now), { strongRabt: days });
  }

  /** Rabt duration for all pages (split = false) or split between new/weak and old strong pages. */
  async setRabt(rabtDays: RabtOption, strongRabt: RabtOption, split: boolean, now: number): Promise<void> {
    const splitInt = split ? 1 : 0;
    if (rabtDays === this.plan.rabt_days && strongRabt === this.plan.strong_rabt && splitInt === this.plan.split_rabt) return;
    await this.limitChanges('config', now);
    this.plan.rabt_days = rabtDays;
    this.plan.strong_rabt = strongRabt;
    this.plan.split_rabt = splitInt;
    this.dirty = true;
    this.record(now, 'config', this.last?.day ?? this.programDay(now), { rabtDays, strongRabt, split });
  }

  /** Days of the review cycle; the running cycle finishes as it is. */
  async setReviewDays(days: ReviewDays, now: number): Promise<void> {
    if (days === this.plan.review_days) return;
    await this.limitChanges('config', now);
    this.plan.review_days = days;
    this.dirty = true;
    this.record(now, 'config', this.last?.day ?? this.programDay(now), { reviewDays: days });
  }

  /** The daily amount changes at most five times in a program day. */
  private async limitAmount(today: Day, now: number): Promise<void> {
    const start = boundsOf(today, this.place(today)).start;
    const row = await this.db.prepare(`SELECT count(*) AS n FROM
        (SELECT kind, at, data FROM events WHERE user_id = ? ORDER BY id DESC LIMIT 60)
        WHERE kind = 'config' AND at >= ? AND json_extract(data, '$.amount') = 1`)
      .bind(this.userId, start).first<{ n: number }>();
    if (row!.n >= AMOUNT_CHANGES) throw new HttpError('amount_limit');
  }

  /** Writes are a shared daily quota, so what can be changed back and forth is bounded. */
  private async limitChanges(kind: EventKind, now: number, most = 10): Promise<void> {
    const row = await this.db.prepare(`SELECT count(*) AS n FROM
        (SELECT kind, at FROM events WHERE user_id = ? ORDER BY id DESC LIMIT 60) WHERE kind = ? AND at > ?`)
      .bind(this.userId, kind, now - 86_400_000).first<{ n: number }>();
    if (row!.n >= most) throw new HttpError('rate_limited');
  }

  // --- the chosen surah or juz ---

  private focusNow(): Focus | null { return this.plan.focus === null ? null : JSON.parse(this.plan.focus) as Focus; }
  private nextFocus(): { focus: Focus | null } | null {
    return this.plan.next_focus === null ? null : JSON.parse(this.plan.next_focus) as { focus: Focus | null };
  }
  private canChangeFocus(): boolean {
    return this.plan.half_page === null && (this.plan.focus === null || this.plan.focus_started === 0);
  }
  private clearFocus(): void {
    this.plan.focus = null;
    this.plan.focus_started = 0;
    this.plan.focus_left = 0;
  }

  async chooseFocus(focus: Focus | null, now: number): Promise<void> {
    const text = JSON.stringify(focus);
    if (text === JSON.stringify(this.focusNow())) {
      if (this.plan.next_focus === null) return;
      await this.limitChanges('focus_asked', now);
      this.plan.next_focus = null;
    } else {
      if (!this.canChangeFocus()) throw new HttpError('focus_locked');
      if (focus && await this.countLeft(focus) === 0) throw new HttpError('bad_request');
      if (this.plan.next_focus === JSON.stringify({ focus })) return;
      await this.limitChanges('focus_asked', now);
      this.plan.next_focus = JSON.stringify({ focus });
    }
    this.record(now, 'focus_asked', this.last?.day ?? this.programDay(now), { focus });
  }

  private async countLeft(focus: Focus): Promise<number> {
    const { fromPage, toPage } = focusPages(focus);
    const row = await this.db.prepare('SELECT count(*) AS n FROM memorized WHERE user_id = ? AND unit BETWEEN ? AND ?')
      .bind(this.userId, fromPage * 2 - 1, toPage * 2).first<{ n: number }>();
    return (toPage - fromPage + 1) * 2 - row!.n;
  }

  /** A fresh day is when a waiting choice takes effect. */
  private applyFocus(memorized: Map<Unit, Day | null>, day: Day, now: number): void {
    const next = this.nextFocus();
    if (!next) return;
    this.plan.next_focus = null;
    this.clearFocus();
    if (!next.focus) return;
    const { fromPage, toPage } = focusPages(next.focus);
    let left = 0;
    for (let u = fromPage * 2 - 1; u <= toPage * 2; u++) if (!memorized.has(u)) left++;
    if (left === 0) return this.record(now, 'focus_dropped', day, { focus: next.focus });
    this.plan.focus = JSON.stringify(next.focus);
    this.plan.focus_left = left;
    this.record(now, 'focus_started', day, { focus: next.focus });
  }

  /** Called with the units that have just been memorized. */
  private advanceFocus(units: Unit[], day: Day, now: number): void {
    for (const page of new Set(units.map(pageOf))) {
      const both = units.filter((u) => pageOf(u) === page).length === 2;
      if (this.plan.half_page === page) this.plan.half_page = null;
      else if (!both) this.plan.half_page = page;
    }
    const focus = this.focusNow();
    if (!focus) return;
    const { fromPage, toPage } = focusPages(focus);
    const inside = units.filter((u) => pageOf(u) >= fromPage && pageOf(u) <= toPage).length;
    if (inside === 0) return;
    this.plan.focus_started = 1;
    this.plan.focus_left -= inside;
    if (this.plan.focus_left <= 0) {
      this.clearFocus();
      this.record(now, 'focus_finished', day, { focus });
    } else if (this.plan.next_focus !== null) {
      // It was started before the change took effect, so it is kept.
      this.record(now, 'focus_dropped', day, this.nextFocus());
      this.plan.next_focus = null;
    }
  }

  private focusState(): FocusState {
    return {
      current: this.focusNow(), leftPages: this.plan.focus_left / 2, next: this.nextFocus(),
      halfPage: this.plan.half_page, canChange: this.canChangeFocus(),
    };
  }

  private openRow(day: Day): DayRow {
    if (!this.last || this.last.day !== day || this.last.verdict !== null) throw new HttpError('closed');
    return this.last;
  }

  /** extra: pages read beyond the reading wird; only with it. */
  async done(day: Day, wird: WirdKind, now: number, extra = 0): Promise<void> {
    const row = this.openRow(day);
    if (!row.assignment[wird]?.length || (extra !== 0 && wird !== 'reading')) throw new HttpError('bad_request');
    if (row.doneAt[wird] !== undefined) return;
    if (wird === 'reading') row.readingExtra = extra;
    this.record(now, 'done', day, extra ? { wird, extra } : { wird });
    await this.mark(row, wird, now);
  }

  /** onDay: the day the hifz is dated; by default the program day of the press. */
  private async mark(row: DayRow, wird: WirdKind, now: number, strongPages: ReadonlySet<number> = new Set(), onDay?: Day): Promise<void> {
    row.doneAt = { ...row.doneAt, [wird]: now };
    this.touch(row);
    // Read on any day, even one missed later: the next reading goes on after it (owner, Dec 7).
    if (wird === 'reading') this.plan.reading_next = afterReading(this.readingRequired(row), row.readingExtra ?? 0, this.plan.reading_next);
    if (wird !== 'hifz') return;
    const on = onDay ?? this.programDay(now);
    const known = await this.memorizedAmong(row.assignment.hifz);
    const units = row.assignment.hifz.filter((u) => !known.has(u));
    const after = memorize({
      focus: null, dailyUnits: 0, memorized: known, pendingRepeat: this.pending(), cycle: null,
    }, units, on);
    this.plan.pending_repeat = JSON.stringify([...after.pendingRepeat]);
    this.plan.memorized_count += units.length;
    for (const unit of units) {
      const strong = strongPages.has(pageOf(unit));
      this.newMemorized.push(strong ? { unit, on, strong: 1 } : { unit, on });
      this.memorizedMap?.set(unit, on);
      if (strong) this.strongUnits?.add(unit);
    }
    this.advanceFocus(units, row.day, now);
  }

  /** The marks are kept on the device until now: this records all of them and closes the day. */
  /** target is 30 or 40 for the whole day (an older app), or the kind of each page in order. */
  /**
   * hifzOn 'yesterday' (only when catching up, with hifz): the student memorized on the day itself
   * and only pressed later, so the pages are dated that day and repeat on the catch-up day.
   */
  async finish(day: Day, hifz: boolean, target: HifzTarget | HifzKind[] | null, now: number, hifzOn: HifzOn = 'today',
    times: Partial<Record<WirdKind, number>> = {}): Promise<void> {
    const row = this.openRow(day);
    // Each time inside the day so far, and only for a wird the day has. A phone a little ahead of
    // the server (its clock is corrected, not exact) is brought back to now rather than refused.
    for (const [k, t] of Object.entries(times) as [WirdKind, number][]) {
      const list = row.assignment[k] ?? [];
      if (!list.length || t < row.bounds!.start || t > now + CLOCK_SLACK_MS) throw new HttpError('bad_request');
      times[k] = Math.min(t, now);
    }
    const left = required(row.assignment).filter((k) => row.doneAt[k] === undefined);
    const withHifz = hifz && left.includes('hifz');
    if (hifz !== withHifz || (target !== null) !== withHifz) throw new HttpError('bad_request');
    const catchingUp = row.bounds !== null && now >= row.bounds.fajr && now < row.bounds.dhuhr;
    if (hifzOn === 'yesterday' && !(withHifz && catchingUp)) throw new HttpError('bad_request');
    const pages = [...new Set(row.assignment.hifz.map(pageOf))].sort((a, b) => a - b);
    if (Array.isArray(target) && target.length !== pages.length) throw new HttpError('bad_request');
    const strongPages = new Set(Array.isArray(target) ? pages.filter((_, i) => target[i] === 'strong') : []);
    const kinds = left.filter((k) => k !== 'hifz' || hifz);
    const doneAt = { ...row.doneAt, ...Object.fromEntries(kinds.map((k) => [k, now])) };
    if (!canComplete(row.assignment, { ...this.progress(row), doneAt }, row.bounds!, now)) throw new HttpError('not_complete');
    const undo = this.snapshot(day);
    const before = this.newMemorized.length;
    for (const k of kinds) await this.mark(row, k, now, strongPages, hifzOn === 'yesterday' ? row.day : undefined);
    if (withHifz && Array.isArray(target)) row.hifzKinds = target;
    else if (withHifz) row.hifzTarget = target as HifzTarget;
    undo.units = this.newMemorized.slice(before).map((m) => m.unit);
    row.reportedAt = times;
    this.complete(day, now, undo, withHifz && catchingUp ? { hifzOn } : {});
  }

  private snapshot(day: Day): Undo {
    const p = this.plan;
    return {
      day, memorized_count: p.memorized_count, pending_repeat: p.pending_repeat, focus: p.focus, focus_started: p.focus_started,
      focus_left: p.focus_left, next_focus: p.next_focus, half_page: p.half_page, units: [], readingNext: p.reading_next,
    };
  }

  private canUndo(now: number): boolean {
    const row = this.last;
    return row !== null && row.bounds !== null && (row.verdict === 'done' || row.verdict === 'excused') && now < row.bounds.fajr &&
      this.plan.undo !== null && (JSON.parse(this.plan.undo) as Undo).day === row.day;
  }

  /** As if complete was never pressed: what it recorded is taken back, and the day's own limits go on. */
  async undo(day: Day, now: number): Promise<void> {
    const row = this.last;
    if (!row || row.day !== day || !this.canUndo(now)) throw new HttpError('closed');
    await this.limitChanges('completed', now, 20);
    const u = JSON.parse(this.plan.undo!) as Undo, p = this.plan;
    // A choice made after completing is kept when the restored plan allows it.
    const asked = p.next_focus !== (u.nextAfter ?? null) ? p.next_focus : null;
    Object.assign(p, {
      memorized_count: u.memorized_count, pending_repeat: u.pending_repeat, focus: u.focus, focus_started: u.focus_started,
      focus_left: u.focus_left, next_focus: u.next_focus, half_page: u.half_page, undo: null,
    });
    // Reading marked by complete itself goes back too; one sent earlier with its own tick stays.
    if (u.readingNext !== undefined && row.doneAt.reading === row.completedAt) { p.reading_next = u.readingNext; row.readingExtra = 0; }
    if (asked !== null && this.canChangeFocus()) p.next_focus = asked;
    this.forgotten = u.units;
    for (const unit of u.units) this.memorizedMap?.delete(unit);
    // Only what complete itself recorded; an older page may have recorded some wirds before it.
    row.doneAt = Object.fromEntries(Object.entries(row.doneAt).filter(([, at]) => at !== row.completedAt)) as DayRow['doneAt'];
    row.completedAt = null;
    row.reportedAt = {};
    row.hifzTarget = null;
    row.hifzKinds = null;
    row.verdict = null;
    row.closedAt = null;
    this.touch(row);
    this.record(now, 'completed', day, { undone: true });
  }

  /** From the open day, or the next one, to any later day; never for a closed day. */
  private notBehind(now: number): void {
    const last = this.last;
    if (last && (last.verdict === null ? now >= last.bounds!.dhuhr : addDays(last.day, 1) < this.programDay(now))) throw new HttpError('conflict');
  }

  async excuseRange(from: Day, to: Day, kind: ExcuseKind, details: string, now: number): Promise<void> {
    this.notBehind(now);
    const open = this.last && this.last.verdict === null ? this.last : null;
    const first = open ? open.day : this.last ? addDays(this.last.day, 1) : this.programDay(now);
    if (to < from || from < first) throw new HttpError('bad_request');
    if (this.excuses.some((e) => e.from <= e.last && e.from <= to && from <= e.last)) throw new HttpError('conflict');
    const marks = open !== null && open.day === from && canExcuse(open.assignment, this.progress(open), open.bounds!, now);
    // An excuse for today alone must change something.
    if (open?.day === from && from === to && !marks) throw new HttpError('excuse_not_allowed');
    await this.limitChanges('excused', now);
    const excuse: Excuse = { id: crypto.randomUUID(), from, to, last: to, kind, details, endedAt: null };
    this.newExcuse = excuse;
    this.newExcuseAt = now;
    this.excuses.push(excuse);
    if (marks) {
      open.excuseAt = now;
      open.excuseReason = reasonOf(excuse);
      this.touch(open);
    }
    this.record(now, 'excused', from, { from, to, kind, details });
  }

  async endExcuse(id: string, now: number): Promise<void> {
    this.notBehind(now);
    const open = this.last && this.last.verdict === null && this.last.excuseAt !== null && this.last.doneAt.hifz === undefined ? this.last : null;
    const excuse = this.excuses.find((e) => e.id === id);
    if (id === 'today' ? !open || this.excuses.some((e) => e.from <= open.day && open.day <= e.last) : !excuse || excuse.endedAt !== null) throw new HttpError('conflict');
    const frees = open !== null && (!excuse || (excuse.from <= open.day && open.day <= excuse.last)) ? open : null;
    // Closed days keep their excuse; the open one is ordinary again, hifz included.
    const kept = frees ? addDays(frees.day, -1) : this.last ? this.last.day : addDays(this.programDay(now), -1);
    const last = !excuse ? kept : kept < excuse.from ? addDays(excuse.from, -1) : kept;
    if (excuse && last >= excuse.last) throw new HttpError('conflict');
    await this.limitChanges('excused', now);
    if (frees) {
      frees.excuseAt = null;
      frees.excuseReason = null;
      this.touch(frees);
    }
    if (excuse) {
      excuse.last = last;
      excuse.endedAt = now;
      this.endedExcuse = excuse;
    }
    this.record(now, 'excused', this.last?.day ?? this.programDay(now), { ended: id, last });
  }

  excuse(day: Day, reason: string, now: number): void {
    const row = this.openRow(day);
    if (row.excuseAt !== null) return;
    if (!canExcuse(row.assignment, this.progress(row), row.bounds!, now)) throw new HttpError('excuse_not_allowed');
    row.excuseAt = now;
    row.excuseReason = reason;
    this.touch(row);
    this.record(now, 'excused', day, { reason });
  }

  complete(day: Day, now: number, undo: Undo = this.snapshot(day), detail: { hifzOn?: HifzOn } = {}): void {
    const row = this.openRow(day);
    if (!canComplete(row.assignment, this.progress(row), row.bounds!, now)) throw new HttpError('not_complete');
    row.completedAt = now;
    const verdict = this.verdictOf(row, now);
    if (verdict !== 'done' && verdict !== 'caught_up' && verdict !== 'excused') throw new Error('bad_verdict');
    this.close(row, verdict, now);
    this.plan.undo = JSON.stringify({ ...undo, nextAfter: this.plan.next_focus } satisfies Undo);
    this.record(now, 'completed', day, { verdict, ...detail });
  }

  pledge(version: number, now: number): void {
    if (version !== this.pledgeText?.version) throw new HttpError('conflict');
    const since = this.currentStanding(now).suspendedSince;
    if (since === null || this.plan.pledge_for === since) return;
    this.plan.pledge_for = since;
    this.record(now, 'pledged', this.programDay(now), { version, since });
  }

  private rest(now: number): RestState | null {
    const until = this.plan.rest_until;
    if (!until || !this.configs.length) return null;
    const today = this.programDay(now);
    if (today >= until) return null;
    const daysLeft = daysBetween(today, until);
    return { until, daysLeft, canExtend: until === addDays(this.plan.restart_on ?? until, REST_DAYS) };
  }

  extendRest(now: number): void {
    const rest = this.rest(now);
    if (!rest || !rest.canExtend) throw new HttpError('conflict');
    this.plan.rest_until = addDays(rest.until, REST_DAYS);
    this.record(now, 'rest_extended', this.programDay(now), { until: this.plan.rest_until });
  }

  // --- the admin ---

  adminSuspend(now: number): void {
    if (!this.configs.length || this.currentStanding(now).suspendedSince !== null) throw new HttpError('conflict');
    // An open day is stopped too, so it can never become a miss.
    const day = this.last?.verdict === null ? this.last.day : this.programDay(now);
    this.events.push({ type: 'suspended', day });
    this.record(now, 'suspended', day);
  }

  adminReopen(now: number): void {
    if (this.currentStanding(now).suspendedSince === null) throw new HttpError('conflict');
    const day = this.programDay(now), since = this.currentStanding(now).suspendedSince!;
    this.events.push({ type: 'reopened', day });
    this.plan.pledge_for = null;
    this.record(now, 'reopened', day);
    if (daysBetween(since, day) <= LONG_SUSPENSION_DAYS) return;
    // It continues where it stopped; only new memorization waits.
    this.plan.rest_until = addDays(day, REST_DAYS);
    this.plan.restart_on = day;
    this.record(now, 'rest_started', day, { since, until: this.plan.rest_until });
  }

  /** The miss stays in the log; only the count of misses forgets it. */
  adminCancelMiss(day: Day, now: number): void {
    const kept = this.events.filter((e) => e.type !== 'missed' || e.day !== day);
    if (kept.length === this.events.length) throw new HttpError('conflict');
    this.events = kept;
    this.record(now, 'miss_cancelled', day);
  }

  // --- reading ---

  private today(now: number): Today | null {
    const row = this.last;
    if (!row || !row.bounds) return null;
    // Still behind after a long absence: the next request continues settling.
    if (row.verdict !== null && addDays(row.day, 1) <= this.programDay(now)) return null;
    const verdict = row.verdict === null || row.verdict === 'suspended' ? this.verdictOf(row, now) : row.verdict;
    const open = row.verdict === null;
    const p = this.progress(row);
    return {
      day: row.day, verdict, isGrace: verdict === 'grace', isRepeat: row.isRepeat,
      fajr: row.bounds.fajr, dhuhr: row.bounds.dhuhr, ...row.assignment,
      doneAt: row.doneAt, excuseAt: row.excuseAt, excuseReason: row.excuseReason,
      canExcuse: open && canExcuse(row.assignment, p, row.bounds, now),
      canComplete: open && canComplete(row.assignment, p, row.bounds, now), canUndo: this.canUndo(now),
      readingRequired: this.readingRequired(row).length, readingExcuseAt: row.readingExcuseAt ?? null,
      readingExcuseReason: row.readingExcuseReason ?? null, readingExtra: row.readingExtra ?? 0,
      canReadingExcuse: open && row.readingExcuseAt == null && canReadingExcuse(row.assignment, p, row.bounds, now, this.plan.reading_min),
    };
  }

  me(user: User, csrf: string, now: number): Me {
    const state = this.state(user, now), s = this.currentStanding(now);
    const stopped = state === 'suspended' || state === 'awaiting_approval';
    return {
      serverNow: now, csrf, name: this.newName ?? user.name, rabtDays: this.plan.rabt_days, strongRabt: this.plan.strong_rabt, splitRabt: this.plan.split_rabt === 1, reviewDays: this.plan.review_days,
      reading: { daily: this.plan.reading_daily, min: this.plan.reading_min, next: this.plan.reading_next },
      // A week after the last full download (or the account's start), keeping a copy is suggested.
      exportDue: now - (user.exportedAt ?? user.createdAt) >= EXPORT_EVERY_MS, email: user.email, isAdmin: user.isAdmin, role: user.role, roleChosen: user.roleChosen, state,
      config: this.configs[this.configs.length - 1]?.config ?? null,
      today: state === 'active' ? this.today(now) : null,
      misses: s.misses, chancesLeft: s.chancesLeft, suspendedSince: s.suspendedSince,
      pledge: stopped ? this.pledgeText : null,
      announcement: this.announcement, memorizedUnits: this.plan.memorized_count, focus: this.focusState(), rest: this.rest(now),
      excuses: this.excuses.filter((e) => e.from <= e.last && (!this.last || e.last >= this.last.day)),
      timeZone: this.configs.length ? this.place(this.last?.day ?? this.programDay(now)).timeZone : null, hijriShift: this.shift,
    };
  }

  // --- writing ---

  get changed(): boolean { return this.dirty || this.newName !== null; }

  /** Writes nothing when the name is the same. */
  rename(user: User, name: string, now: number): void {
    if (name === user.name) return;
    // The first name written is free; then two changes in any 30 days.
    const recent = user.nameChanges.filter((t) => t > now - NAME_WINDOW_MS);
    if (user.name !== '') {
      if (recent.length >= NAME_CHANGES) throw new HttpError('name_limit');
      recent.push(now);
    }
    this.newName = name;
    this.nameChanges = recent;
  }

  /** When the cron next has work: the open day's dhuhr, or the moment the next day begins. */
  private nextDue(): number | null {
    if (!this.configs.length || !this.last) return null;
    if (this.last.verdict === null) return this.last.bounds!.dhuhr;
    const next = addDays(this.last.day, 1);
    // A suspended day is written once it is over.
    return this.startOf(this.standingOn(next).suspendedSince === null ? next : addDays(next, 1));
  }

  /** Throws an error that isRetryable() accepts when another writer came first. */
  async commit(remember?: { key: string; hash: string; status: number; response: string; at: number }, extra: D1PreparedStatement[] = []): Promise<void> {
    const q = (sql: string, ...args: unknown[]) => this.db.prepare(sql).bind(...args);
    const id = this.userId;
    const batch = [q('INSERT INTO version_guard (user_id, expected) VALUES (?, ?)', id, this.plan.version)];
    if (this.dirty) {
      batch.push(q(`UPDATE plan_state SET version = version + 1, memorized_count = ?, pending_repeat = ?, cycle = ?,
          city_changed_at = ?, pledge_for = ?, next_due = ?, focus = ?, focus_started = ?, focus_left = ?,
          next_focus = ?, half_page = ?, rest_until = ?, restart_on = ?, undo = ?, rabt_days = ?, strong_rabt = ?, split_rabt = ?, review_days = ?,
          reading_daily = ?, reading_min = ?, reading_next = ? WHERE user_id = ?`,
        this.plan.memorized_count, this.plan.pending_repeat, this.plan.cycle,
        this.plan.city_changed_at, this.plan.pledge_for, this.nextDue(), this.plan.focus, this.plan.focus_started,
        this.plan.focus_left, this.plan.next_focus, this.plan.half_page, this.plan.rest_until, this.plan.restart_on, this.plan.undo, this.plan.rabt_days, this.plan.strong_rabt, this.plan.split_rabt, this.plan.review_days,
        this.plan.reading_daily, this.plan.reading_min, this.plan.reading_next, id));
    }
    const row = this.changedDay;
    if (row) {
      batch.push(q(`UPDATE days SET assignment = ?, done_at = ?, excuse_at = ?, excuse_reason = ?, completed_at = ?, verdict = ?, closed_at = ?, hifz_target = ?,
          hifz_kinds = ?, reported_at = ?, reading_excuse_at = ?, reading_excuse_reason = ?, reading_min = ?, reading_extra = ?
          WHERE user_id = ? AND day = ?`,
        JSON.stringify(row.assignment), JSON.stringify(row.doneAt), row.excuseAt, row.excuseReason, row.completedAt, row.verdict, row.closedAt, row.hifzTarget,
        row.hifzKinds === null ? null : JSON.stringify(row.hifzKinds), JSON.stringify(row.reportedAt ?? {}),
        row.readingExcuseAt ?? null, row.readingExcuseReason ?? null, row.readingMin ?? null, row.readingExtra ?? 0, id, row.day));
    }
    // One statement per table, however many rows: D1 limits the queries of one invocation.
    if (this.newDays.length) {
      batch.push(q(`INSERT INTO days (user_id, day, start_at, fajr_at, dhuhr_at, is_repeat, assignment, done_at,
            excuse_at, excuse_reason, completed_at, verdict, closed_at, hifz_target, hifz_kinds)
          SELECT ?, json_extract(value, '$.day'), json_extract(value, '$.bounds.start'), json_extract(value, '$.bounds.fajr'),
            json_extract(value, '$.bounds.dhuhr'), json_extract(value, '$.isRepeat'), json_extract(value, '$.assignment'),
            json_extract(value, '$.doneAt'), json_extract(value, '$.excuseAt'), json_extract(value, '$.excuseReason'), json_extract(value, '$.completedAt'),
            json_extract(value, '$.verdict'), json_extract(value, '$.closedAt'), json_extract(value, '$.hifzTarget'),
            json(json_extract(value, '$.hifzKinds')) FROM json_each(?)`,
        id, JSON.stringify(this.newDays)));
    }
    if (this.newEvents.length) {
      batch.push(q(`INSERT INTO events (user_id, at, kind, day, data)
          SELECT ?, json_extract(value, '$.at'), json_extract(value, '$.kind'), json_extract(value, '$.day'),
            json_extract(value, '$.data') FROM json_each(?) ORDER BY key`,
        id, JSON.stringify(this.newEvents)));
    }
    if (this.forgotten.length) {
      batch.push(q('DELETE FROM memorized WHERE user_id = ? AND unit IN (SELECT value FROM json_each(?))', id, JSON.stringify(this.forgotten)));
    }
    if (this.newMemorized.length) {
      batch.push(q(`INSERT INTO memorized (user_id, unit, on_day, strong)
          SELECT ?, json_extract(value, '$.unit'), json_extract(value, '$.on'), ifnull(json_extract(value, '$.strong'), 0) FROM json_each(?)`,
        id, JSON.stringify(this.newMemorized)));
    }
    if (this.newImport) {
      const i = this.newImport;
      batch.push(q(`INSERT INTO imports (id, user_id, source, fingerprint, status, created_at) VALUES (?, ?, ?, ?, 'approved', ?)`,
        i.id, id, i.source, i.fingerprint, i.at));
      batch.push(q(`INSERT INTO legacy (import_id, row_no, user_id, day, data)
          SELECT ?, key, ?, json_extract(value, '$.day'), value FROM json_each(?)`, i.id, id, JSON.stringify(i.rows)));
    }
    if (this.newExcuse) {
      const e = this.newExcuse;
      batch.push(q(`INSERT INTO excuses (id, user_id, from_day, to_day, last_day, kind, details, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        e.id, id, e.from, e.to, e.last, e.kind, e.details, this.newExcuseAt));
    }
    if (this.endedExcuse) {
      batch.push(q('UPDATE excuses SET last_day = ?, ended_at = ? WHERE id = ? AND user_id = ?',
        this.endedExcuse.last, this.endedExcuse.endedAt, this.endedExcuse.id, id));
    }
    if (this.newConfig) {
      batch.push(q(`INSERT INTO configs (user_id, effective_day, config, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT (user_id, effective_day) DO UPDATE SET config = excluded.config, created_at = excluded.created_at`,
        id, this.newConfig.effective, JSON.stringify(this.newConfig.config), this.newConfig.at));
    }
    if (this.newName !== null) batch.push(q('UPDATE users SET name = ?, name_changes = ? WHERE id = ?', this.newName, JSON.stringify(this.nameChanges), id));
    if (remember) {
      batch.push(q(`INSERT INTO idempotency (user_id, key, request_hash, status, response, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
        id, remember.key, remember.hash, remember.status, remember.response, remember.at));
    }
    await this.db.batch([...batch, ...extra]);
  }

  /** For a cron run that found nothing to do, so it does not return at once. */
  async postpone(): Promise<void> {
    await this.db.prepare('UPDATE plan_state SET next_due = ? WHERE user_id = ? AND version = ?')
      .bind(this.nextDue(), this.userId, this.plan.version).run();
  }
}

/** Events in the order they happened; cancelled misses are left out. */
export function toStanding(events: EventRecord[]): StandingEvent[] {
  const cancelled = new Set(events.filter((e) => e.kind === 'miss_cancelled').map((e) => e.day));
  const out: StandingEvent[] = [];
  for (const e of events) {
    if (e.kind === 'missed' && !cancelled.has(e.day)) out.push({ type: 'missed', day: e.day });
    else if (e.kind === 'reopened' || e.kind === 'suspended') out.push({ type: e.kind, day: e.day });
  }
  return out;
}
