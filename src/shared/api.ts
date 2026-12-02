import type { Day } from '../domain/dates';
import type { Method } from '../domain/clock';
import type { Verdict, WirdKind } from '../domain/verdict';
import type { ReviewItem, Unit } from '../domain/wird';

/**
 * The server clock and session decide everything. No request carries a user id,
 * time, verdict or list. Every write needs the X-CSRF-Token header and an
 * Idempotency-Key (UUID); the same key always returns the first response.
 */
export interface Config {
  cityId: string; method: Method; fajrAdjust: number; dhuhrAdjust: number;
  /** 1, 2 or 4 half pages. */
  dailyUnits: 1 | 2 | 4;
  /** Pages to memorize first, such as a surah or juz; then page order from 1 to 604 resumes. */
  focus: PriorRange | null;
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
  doneAt: Partial<Record<WirdKind, number>>;
  excuseAt: number | null;
  canExcuse: boolean;
  canComplete: boolean;
}

export type AccountState = 'setup' | 'active' | 'suspended' | 'awaiting_approval' | 'revoked';

export interface Me {
  serverNow: number;
  csrf: string;
  name: string; email: string; isAdmin: boolean;
  state: AccountState;
  config: Config | null;
  /** Null unless active. */
  today: Today | null;
  misses: Day[]; chancesLeft: number; suspendedSince: Day | null;
  pledge: { version: number; text: string } | null;
  announcement: string | null;
  memorizedUnits: number;
}

export type LogVerdict = 'done' | 'caught_up' | 'excused' | 'missed' | 'suspended';
export interface LogDay {
  day: Day; verdict: LogVerdict; cancelledMiss: boolean; isRepeat: boolean;
  repeat: Unit[]; rabt: Unit[]; review: ReviewItem[]; hifz: Unit[];
  doneAt: Partial<Record<WirdKind, number>>; excuseAt: number | null; completedAt: number | null;
}

export type ErrorCode = 'unauthenticated' | 'not_invited' | 'forbidden' | 'bad_request'
  | 'suspended' | 'closed' | 'excuse_not_allowed' | 'not_complete' | 'conflict' | 'rate_limited' | 'too_large' | 'server';
export interface ApiError { error: ErrorCode }

/**
 * GET    /api/me                         -> Me (settles expired days first)
 * POST   /api/setup    {config, prior}   -> Me (once)
 * POST   /api/config   Config            -> Me (from the next program day)
 * POST   /api/done     {day, wird}       -> Me (day must be the open one, else closed)
 * POST   /api/excuse   {day}             -> Me (marks hifz excused; does not close the day)
 * POST   /api/complete {day}             -> Me (the only call that closes a day)
 * POST   /api/pledge   {version}         -> Me (awaits admin approval)
 * GET    /api/log?before=YYYY-MM-DD      -> {days: LogDay[], next: Day | null}
 * GET    /api/export                     -> JSON file of everything the user owns
 * GET    /auth/login, GET /auth/callback, POST /auth/logout
 *
 * The time of /api/complete decides done or caught_up; a finished day without it is
 * missed at dhuhr. After a catch-up, today in the reply is the new day.
 */
export interface DoneBody { day: Day; wird: WirdKind }
export interface ExcuseBody { day: Day }
export interface CompleteBody { day: Day }
export interface PledgeBody { version: number }
export interface SetupBody { config: Config; prior: PriorRange[] }
