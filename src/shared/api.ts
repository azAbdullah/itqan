import type { Day } from '../domain/dates';
import type { Method } from '../domain/clock';
import type { Focus } from '../domain/quran';
import type { Verdict, WirdKind } from '../domain/verdict';
import type { ReviewItem, Unit } from '../domain/wird';

/**
 * The server clock and session decide everything. No request carries a user id,
 * time, verdict or list. Every write needs the X-CSRF-Token header and an
 * Idempotency-Key (UUID); the same key always returns the first response.
 */
export const DAILY_UNITS = [1, 2, 4, 6, 8, 10, 12] as const;
export type DailyUnits = typeof DAILY_UNITS[number];

export interface Config {
  cityId: string; method: Method; fajrAdjust: number; dhuhrAdjust: number;
  /** Half pages: half a page up to six pages. A change reaches the open day (see ALGORITHM 13ج). */
  dailyUnits: DailyUnits;
}

/** Pages known before the app; they go to review only. Inclusive page range. */
export interface PriorRange { fromPage: number; toPage: number }

export interface Today {
  day: Day;
  verdict: Verdict;
  /** True when an unfinished earlier day is in its fajr-dhuhr grace window. */
  isGrace: boolean;
  isRepeat: boolean;
  fajr: number; dhuhr: number;
  repeat: Unit[]; rabt: Unit[]; review: ReviewItem[]; hifz: Unit[];
  /** The reading wird's pages, when it is on; pages wholly in its rabt or review are passed over. */
  reading?: number[];
  /** How many of the reading's pages are required: all, or the minimum after a reading excuse. */
  readingRequired?: number;
  readingExcuseAt?: number | null;
  readingExcuseReason?: string | null;
  /** Pages read beyond the wird, sent with its tick. */
  readingExtra?: number;
  canReadingExcuse?: boolean;
  doneAt: Partial<Record<WirdKind, number>>;
  excuseAt: number | null;
  excuseReason: string | null;
  canExcuse: boolean;
  canComplete: boolean;
  /** Completed before its fajr and nothing opened since: it can be opened again. */
  canUndo: boolean;
}

/** One day of another program, kept exactly as it was there. */
export interface LegacyRow {
  day: Day; status: 'done' | 'excused' | 'missed';
  programDay: number | null; time: string | null;
  /** Inclusive page ranges; null means none, or not read. */
  hifz: [number, number] | null; rabt: [number, number] | null; review: [number, number] | null;
  repeat: number | null; detailsRead: boolean; dateInferred: boolean;
}

/** A summary the server computes; the admin never sees the wirds themselves. */
export interface AdminUser {
  id: string; name: string; email: string; isAdmin: boolean; state: AccountState; role: Role;
  /** Who follows this account now, invited or set by the admin. */
  supervisors: Link[];
  lastDay: Day | null; lastVerdict: LogVerdict | null; lastActivity: number | null;
  misses: Day[]; chancesLeft: number; suspendedSince: Day | null; memorizedPages: number;
}
export interface AdminOverview {
  users: AdminUser[];
  invites: { email: string; revoked: boolean; used: boolean }[];
  announcement: string | null;
  pledge: { version: number; text: string };
  hijriShift: -1 | 0 | 1;
  actions: { at: number; action: string; target: string | null; reason: string }[];
}

/** After a long suspension hifz is paused before `until`; it can be doubled once. */
export interface RestState { until: Day; daysLeft: number; canExtend: boolean }

export interface FocusState {
  current: Focus | null;
  /** Pages of the choice still to memorize. */
  leftPages: number;
  /** A choice waiting for the next fresh day. */
  next: { focus: Focus | null } | null;
  /** The page with only one half memorized; it must be completed first. */
  halfPage: number | null;
  canChange: boolean;
}

export type ExcuseKind = 'illness' | 'travel' | 'exams' | 'other';
/** Lifts hifz only, from one day to another, both included. */
export interface Excuse {
  id: string; from: Day; to: Day;
  /** The last day it covers; earlier than `to` when it was ended early. */
  last: Day;
  kind: ExcuseKind; details: string; endedAt: number | null;
}
/** 40 repetitions for a new page, 30 for an old weak one. */
export type HifzTarget = 30 | 40;
/** Per page: new (40), old weak (30), old strong (20, one session, its own rabt period). */
export type HifzKind = 'new' | 'weak' | 'strong';
/** 0 means enter review on the cycle after next; positive values are days in rabt (memorization day included). */
export const RABT_OPTIONS = [0, 10, 15, 20, 25, 30, 35, 40] as const;
export type RabtOption = typeof RABT_OPTIONS[number];
export const STRONG_RABT = RABT_OPTIONS;
export type StrongRabt = RabtOption;
export type ReviewDays = 6 | 7;

export type AccountState = 'setup' | 'active' | 'suspended' | 'awaiting_approval' | 'revoked';

/** Set by the admin only. A supervisor alone has no wird of their own. */
export type Role = 'student' | 'supervisor' | 'both';
/** A live link between a student and a follower, seen from the other side. */
export interface Link { id: string; name: string; by: 'admin' | 'student'; status: 'pending' | 'active' }
/** A one-way note from a follower, shown until the student marks it read. */
export interface Note { id: number; from: string; text: string; at: number }
/** One recent day of a student, for a follower's list: the open day has no verdict yet. */
export interface StudentDay { day: Day; verdict: LogVerdict | null; completedAt: number | null; fajr: number | null; dhuhr: number | null }
/** GET /api/students: each student a follower may see, in one request. */
export interface StudentSummary {
  id: string; name: string;
  /** The student's own clock, for times on screen; null before setup. */
  timeZone: string | null;
  chancesLeft: number; suspended: boolean; streak: number; memorizedUnits: number; dailyUnits: number;
  /** The last 8 days, oldest first: seven closed and the open one. */
  days: StudentDay[];
}
/** A note this follower sent, and whether the student has read it. */
export interface SentNote { id: number; text: string; at: number; readAt: number | null }
/** GET /api/supervision: both sides of the account's links. */
export interface Supervision {
  /** Followers see the written reason of an excuse only when the student allows it. */
  shareReasons: boolean;
  /** Who follows me, and whom I invited but who has not answered. */
  supervisors: Link[];
  /** Unread notes to me. */
  notes: Note[];
  /** Students who invited me and wait for my answer. */
  invitations: Link[];
}

export interface Me {
  serverNow: number;
  csrf: string;
  name: string; email: string; isAdmin: boolean; role: Role;
  /** False until the account picks what it is, once; then only the admin changes it. */
  roleChosen?: boolean;
  /** The reading wird: pages a day (0 is off), the minimum after a reading excuse, and the next page. */
  reading?: { daily: number; min: number; next: number };
  /** Days in rabt for new and old weak pages (or all pages when splitRabt is false). */
  rabtDays: RabtOption;
  /** Days in rabt for old strong pages (default 30, like every other page). */
  strongRabt: RabtOption;
  /** Whether old strong pages use strongRabt separately from rabtDays. */
  splitRabt: boolean;
  /** Days of a review cycle (6 like Tikrar, or 7), from the next cycle. */
  reviewDays: ReviewDays;
  /** Seven days since the last full download of the record: suggest keeping a copy. */
  exportDue: boolean;
  state: AccountState;
  config: Config | null;
  /** Null unless active. */
  today: Today | null;
  misses: Day[]; chancesLeft: number; suspendedSince: Day | null;
  pledge: { version: number; text: string } | null;
  announcement: string | null;
  memorizedUnits: number;
  focus: FocusState;
  rest: RestState | null;
  /** Running and coming excuses. */
  excuses: Excuse[];
  /** For the clock and the dates on screen; null before setup. */
  timeZone: string | null;
  hijriShift: -1 | 0 | 1;
}

export type LogVerdict = 'done' | 'caught_up' | 'excused' | 'missed' | 'suspended';
export interface WeekStats { done: number; caught_up: number; excused: number; missed: number; pages: number }
/** GET /api/stats: the last 7 closed days against the 7 before, streaks, and every half page's state. */
export interface Stats {
  week: WeekStats; prevWeek: WeekStats;
  streak: { current: number; longest: number };
  /** 1208 characters, one per half page: 0 not memorized, 1 memorized, 2 an old strong page. */
  units: string;
  /** Of the last 30 closed days, how many recorded new pages. */
  days30: number; hifzDays30: number;
  /** Each closed day, oldest first: [day, verdict, pages memorized that day]. At most 800. */
  history: [Day, string, number][];
}
/** GET /api/page?n=: one page's history over the last 400 days. */
export interface PageHistory {
  page: number; memorized: boolean; on: Day | null; strong: boolean;
  days: { day: Day; verdict: string | null; wird: 'repeat' | 'rabt' | 'review' }[];
}

export interface LogDay {
  day: Day; verdict: LogVerdict; cancelledMiss: boolean; isRepeat: boolean;
  repeat: Unit[]; rabt: Unit[]; review: ReviewItem[]; hifz: Unit[]; reading?: number[];
  readingRequired?: number; readingExcuseReason?: string | null; readingExtra?: number;
  doneAt: Partial<Record<WirdKind, number>>; excuseAt: number | null; excuseReason: string | null; completedAt: number | null;
  /** When the student's phone saw each wird marked «تم»; sent with «إتمام», empty on older days. */
  reportedAt?: Partial<Record<WirdKind, number>>;
  hifzTarget: HifzTarget | null;
  /** The kind of each page of the day's hifz, in order; null on older days. */
  hifzKinds: HifzKind[] | null;
  /** Excused and completed after its fajr (before dhuhr): «بعذر + استدراك». Display only. */
  lateExcuse: boolean;
}

export type ErrorCode = 'unauthenticated' | 'not_invited' | 'forbidden' | 'bad_request'
  | 'suspended' | 'closed' | 'excuse_not_allowed' | 'not_complete' | 'focus_locked' | 'conflict' | 'rate_limited' | 'name_limit' | 'amount_limit' | 'too_large' | 'server'
  | 'not_found' | 'has_wird';
export interface ApiError { error: ErrorCode }

/**
 * GET    /api/me                         -> Me (settles expired days first)
 * POST   /api/setup    {config, prior}   -> Me (once)
 * POST   /api/config   Config            -> Me (from the next program day)
 * POST   /api/done     {day, wird}       -> Me (day must be the open one, else closed)
 * POST   /api/excuse   {day, reason}     -> Me (marks hifz excused; does not close the day)
 * POST   /api/reading  {daily, min}      -> Me (the reading wird in pages, 0 is off; reaches the open day while its reading is untouched)
 * POST   /api/reading-excuse {day, reason} -> Me (today's reading down to the minimum)
 * POST   /api/reading-extra {day, extra} -> Me (more pages read after the reading was recorded; only up, until the next day opens)
 * POST   /api/finish   {day, hifz, target} -> Me (records every wird left and closes the day in one call;
 *        hifz is false only on an excused day, target is 30 or 40 with hifz and null without)
 * GET    /api/stats                      -> Stats (week, streaks, every half page's state)
 * GET    /api/page?n=                    -> PageHistory (one page over the last 400 days)
 * POST   /api/review-days {days}         -> Me (6 or 7 days a review cycle, from the next cycle)
 * POST   /api/rabt {rabtDays, strongRabt, split} -> Me (rabt duration for all or split pages, from the next cycle)
 * POST   /api/strong-rabt {days}          -> Me (kept for older clients; updates strongRabt)
 * POST   /api/name     {name}            -> Me (1-50 characters; the only name kept, Google's is never taken)
 * POST   /api/undo     {day}             -> Me (before fajr: the day is open again, as if complete was never pressed)
 * POST   /api/complete {day}             -> Me (the same for a day whose wirds are recorded; kept for older pages)
 * POST   /api/excuses  {from, to, kind, details} -> Me (from the open day on; lifts hifz only)
 * POST   /api/excuses/end {id}           -> Me (the open day and those after it are no longer excused; id "today" is an excuse without a range)
 * GET    /api/excuses                    -> {excuses: Excuse[]} (newest first)
 * GET    /api/cities                     -> the cities (public)
 * POST   /api/focus    {focus}          -> Me (from the next fresh day; null is page order)
 * POST   /api/rest     {extend: true}   -> Me (seven more days without hifz)
 * POST   /api/pledge   {version}         -> Me (awaits admin approval)
 * GET    /api/log?before=YYYY-MM-DD      -> {days: LogDay[], next: Day | null}
 * GET    /api/legacy                     -> {rows: LegacyRow[]} (newest first)
 * POST   /api/import   {config, source, rows} -> Me (admin, instead of setup; keeps real memorization days)
 * GET    /api/export                     -> JSON file of everything the user owns
 * Admin only; every write carries a reason and is kept in the audit log:
 * GET    /api/admin/overview             -> AdminOverview
 * POST   /api/admin/invite   {email, action: add|revoke|restore, reason}
 * POST   /api/admin/user     {userId, action: suspend|reopen, reason}
 * POST   /api/admin/cancel   {userId, day, reason}
 * POST   /api/admin/publish  {kind: announcement|pledge|hijri, value, reason}
 * GET    /auth/login, GET /auth/callback, POST /auth/logout
 *
 * The time of /api/complete decides done or caught_up; a finished day without it is
 * missed at dhuhr. After a catch-up, today in the reply is the new day.
 */
/** extra: pages read beyond the reading wird, only with it. */
export interface DoneBody { day: Day; wird: WirdKind; extra?: number }
/** daily 0 turns the reading wird off; min is 1 up to daily. */
export interface ReadingBody { daily: number; min: number }
export interface ReadingExcuseBody { day: Day; reason: string }
export interface ExcuseBody { day: Day; reason: string }
export interface CompleteBody { day: Day }
/** When catching up a day with hifz: memorized on the day itself, or only now. */
export type HifzOn = 'yesterday' | 'today';
export interface FinishBody { day: Day; hifz: boolean; target: HifzTarget | null; hifzOn?: HifzOn; times?: Partial<Record<WirdKind, number>> }
export interface ExcusesBody { from: Day; to: Day; kind: ExcuseKind; details: string }
export interface ImportBody { config: Config; source: string; rows: LegacyRow[] }
export interface FocusBody { focus: Focus | null }
export interface PledgeBody { version: number }
export interface SetupBody { config: Config; prior: PriorRange[] }
