import { addDays, type Day } from './dates';
import { focusPages, type Focus } from './quran';

/** Half a mushaf page: page p is units 2p-1 and 2p (604-page Madani mushaf). */
export type Unit = number;
export const PAGES = 604;
export const UNITS = PAGES * 2;
export const RABT_DAYS = 30;
/** Length of a review cycle before khatm; after it the ahzab of the Companions take seven days. */
export const REVIEW_DAYS = 6;
export const TAHZIB_DAYS = 7;
export const pageOf = (unit: Unit): number => Math.ceil(unit / 2);

/** A page two ahzab share is read only up to, or only from, the surah boundary. */
export interface ReviewItem { unit: Unit; segment?: 'before' | 'after' }

/** reading: its pages, there only while the student has the reading wird on. */
export interface Assignment { repeat: Unit[]; rabt: Unit[]; review: ReviewItem[]; hifz: Unit[]; reading?: number[] }

/** Even parts are fixed for the whole cycle. */
export type Cycle =
  | { kind: 'even'; next: number; parts: Unit[][]; started?: Day; prevStarted?: Day }
  | { kind: 'tahzib'; next: number; started?: Day; prevStarted?: Day };

export interface Plan {
  /** The chosen surah or juz; null means page order. */
  focus: Focus | null;
  dailyUnits: number;
  /** Days in rabt for non-strong pages (or 0 to enter review on the cycle after next); default RABT_DAYS. */
  rabtDays?: number;
  /** Old strong pages and their rabt period; every other page uses rabtDays. */
  strong?: ReadonlySet<Unit>;
  strongRabt?: number;
  /** Days of a review cycle, 6 or 7; a new cycle takes it, a running one keeps its parts. */
  reviewDays?: number;
  /** Actual memorization day; null means memorized before using the app. */
  memorized: Map<Unit, Day | null>;
  /** Memorized units whose repeat wird has not been assigned yet. */
  pendingRepeat: Set<Unit>;
  cycle: Cycle | null;
  /** Before this day nothing new is memorized. */
  restUntil?: Day | null;
}

/** First page of each hizb of the Companions, Fatiha joined to the first. */
const HIZB_START = [1, 106, 208, 282, 367, 446, 518];
/** Page 106 ends an-Nisa and begins al-Ma'ida; every other hizb starts on a fresh page. */
const SHARED_PAGE = 106;

export function tahzib(index: number): ReviewItem[] {
  if (!Number.isInteger(index) || index < 0 || index >= TAHZIB_DAYS) throw new Error('Invalid hizb');
  const from = HIZB_START[index]!;
  const to = index === TAHZIB_DAYS - 1 ? PAGES : HIZB_START[index + 1]! - 1;
  const items: ReviewItem[] = [];
  const add = (page: number, segment?: 'before' | 'after') => {
    for (const unit of [page * 2 - 1, page * 2]) items.push(segment ? { unit, segment } : { unit });
  };
  for (let p = from; p <= to; p++) add(p, p === SHARED_PAGE ? 'after' : undefined);
  if (index === 0) add(SHARED_PAGE, 'before');
  return items;
}

/** Splits into near-equal parts without splitting a page across days. */
export function splitEvenly(units: Unit[], days: number = REVIEW_DAYS): Unit[][] {
  const sorted = [...units].sort((a, b) => a - b);
  const pages = [...new Set(sorted.map(pageOf))];
  const base = Math.floor(pages.length / days), extra = pages.length % days;
  let at = 0;
  return Array.from({ length: days }, (_, i) => {
    const chosen = new Set(pages.slice(at, at += base + (i < extra ? 1 : 0)));
    return sorted.filter((u) => chosen.has(pageOf(u)));
  });
}

/**
 * A half-memorized page comes first and alone, so no page stays incomplete. Then the chosen
 * surah or juz, never mixed with what follows it on the same day, then page order.
 */
export function nextHifz(memorized: Plan['memorized'], focus: Focus | null, dailyUnits: number): Unit[] {
  for (let page = 1; page <= PAGES; page++) {
    const first = memorized.has(page * 2 - 1);
    if (first !== memorized.has(page * 2)) return [first ? page * 2 : page * 2 - 1];
  }
  const missing = (fromPage: number, toPage: number): Unit[] => {
    const units: Unit[] = [];
    for (let u = fromPage * 2 - 1; u <= toPage * 2; u++) if (!memorized.has(u)) units.push(u);
    return units;
  };
  if (focus) {
    const { fromPage, toPage } = focusPages(focus);
    const units = missing(fromPage, toPage);
    if (units.length) return units.slice(0, dailyUnits);
  }
  return missing(1, PAGES).slice(0, dailyUnits);
}

/** Builds day D's fixed lists, with the plan to keep after it. The input is not changed. */
export function freshAssignment(plan: Plan, day: Day): { assignment: Assignment; plan: Plan } {
  const asc = (a: Unit, b: Unit) => a - b;
  // Pages memorized this very day (a morning catch-up) wait until tomorrow.
  const ready = (u: Unit) => { const on = plan.memorized.get(u); return on == null || on < day; };
  const repeat = [...plan.pendingRepeat].filter(ready).sort(asc);
  const repeating = new Set(repeat);
  const waiting = new Set([...plan.pendingRepeat].filter((u) => !repeating.has(u)));
  const prevCycle = plan.cycle;
  const prevLen = prevCycle ? (prevCycle.kind === 'even' ? prevCycle.parts.length : TAHZIB_DAYS) : 0;
  const startingCycle = !prevCycle || prevCycle.next >= prevLen;
  const cycleCutoff: Day = startingCycle
    ? (prevCycle ? (prevCycle.started ?? addDays(day, -prevLen)) : day)
    : (prevCycle.prevStarted ?? prevCycle.started ?? addDays(day, -prevLen));

  const baseDays = plan.rabtDays ?? RABT_DAYS;
  const linked: Unit[] = [], old: Unit[] = [];
  for (const [u, on] of plan.memorized) {
    if (repeating.has(u) || waiting.has(u)) continue;
    if (on !== null && on >= day) continue;
    const days = plan.strong?.has(u) ? (plan.strongRabt ?? baseDays) : baseDays;
    // Thirty days (or custom days), the day of memorization included; 0 waits for the cycle after next.
    // Days compare as text, which is far cheaper than parsing up to 1208 dates.
    const isLinked = on !== null && (days === 0 ? on >= cycleCutoff : on > addDays(day, 1 - days));
    (isLinked ? linked : old).push(u);
  }

  const complete = plan.memorized.size === UNITS;
  const cycle: Cycle = !prevCycle || prevCycle.next >= prevLen
    ? (complete
      ? { kind: 'tahzib', next: 0, started: day, prevStarted: cycleCutoff }
      : { kind: 'even', next: 0, parts: splitEvenly(old, plan.reviewDays ?? REVIEW_DAYS), started: day, prevStarted: cycleCutoff })
    : prevCycle;
  // Pages move from rabt to review together when a cycle starts; until then they stay in
  // rabt, so no page is ever in neither.
  const reviewed = new Set(cycle.kind === 'even' ? cycle.parts.flat() : old);
  const rabt = [...linked, ...old].filter((u) => !reviewed.has(u)).sort(asc);
  const review: ReviewItem[] = cycle.kind === 'even'
    ? cycle.parts[cycle.next]!.map((unit) => ({ unit }))
    : tahzib(cycle.next).filter((i) => reviewed.has(i.unit));

  const hifz = plan.restUntil && day < plan.restUntil ? [] : nextHifz(plan.memorized, plan.focus, plan.dailyUnits);
  return {
    assignment: { repeat, rabt, review, hifz },
    plan: { ...plan, pendingRepeat: waiting, cycle: { ...cycle, next: cycle.next + 1 } },
  };
}

/** After a missed day everything is repeated, except hifz that was really memorized. */
export function repeatAssignment(missed: Assignment, memorized: Plan['memorized']): Assignment {
  return { ...missed, hifz: missed.hifz.filter((u) => !memorized.has(u)) };
}

export function memorize(plan: Plan, units: Unit[], on: Day): Plan {
  const memorized = new Map(plan.memorized), pendingRepeat = new Set(plan.pendingRepeat);
  for (const u of units) {
    if (memorized.has(u)) continue;
    memorized.set(u, on);
    pendingRepeat.add(u);
  }
  return { ...plan, memorized, pendingRepeat };
}
