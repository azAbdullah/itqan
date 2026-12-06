import type { Day } from '../../domain/dates';
import { WIRDS, type WirdKind } from '../../domain/verdict';
import type { HifzKind, HifzTarget, Today } from '../../shared/api';
import { DRAFT_PREFIX, keysWith, type KV } from './storage';

/** Personal marks on this device. They are never sent and never count as recorded. */
/** `at`: when each whole wird was marked «تم» on this device; sent with «إتمام» for the log. */
export interface Draft { checks: Record<string, true>; counts: Record<string, number>; at?: Partial<Record<WirdKind, number>> }

export const TARGET: Partial<Record<WirdKind, number>> = { repeat: 5, hifz: 40 };
/** What comes before repeating the new page. Marks on this device, like every draft. */
export const HIFZ_STEPS = [
  { id: 'listen', label: 'الاستماع إلى القارئ', hint: '٣ مرات' },
  { id: 'tafsir', label: 'قراءة التفسير', hint: 'مرة' },
  { id: 'attempt', label: 'محاولة الحفظ الأولى', hint: 'بطريقتك' },
  { id: 'record', label: 'تسجيل الحفظ', hint: '٣ مرات' },
] as const;
export const stepKey = (id: string): string => `hifz:step:${id}`;
const MAX_COUNT = 999;

/** The box of a wird. Nothing is sent until the whole day is finished. */
export const wirdKey = (wird: WirdKind): string => `wird:${wird}`;
/** An old weak page is repeated 30 times, a new one 40. */
export const OLD_PAGE = 'hifz:old';
export const TWO_SESSIONS = 'hifz:two';
export const MIN_SESSION = 15;
export const targetOf = (d: Draft): HifzTarget => (d.checks[OLD_PAGE] ? 30 : 40);
export const sessionKey = (page: string, session: 1 | 2): string => markKey('hifz', session === 1 ? page : `${page}:2`);

/** What each session needs: two sessions are at least 15 each, and together the target. */
export function sessionNeeds(target: number, two: boolean, first: number): { first: number; second: number } {
  return two ? { first: MIN_SESSION, second: Math.max(MIN_SESSION, target - first) } : { first: target, second: 0 };
}
/** Each page has its kind: new 40, old weak 30, old strong 20 in one session. New unless chosen. */
export const KIND_TARGET: Record<HifzKind, number> = { new: 40, weak: 30, strong: 20 };
export const kindKey = (page: number, kind: 'weak' | 'strong'): string => `hifz:kind:${page}:${kind}`;
export const kindOf = (d: Draft, page: number): HifzKind =>
  d.checks[kindKey(page, 'strong')] ? 'strong' : d.checks[kindKey(page, 'weak')] ? 'weak' : 'new';
/** A strong page is one session; the others may take two. */
export const twoSessions = (d: Draft, page: number): boolean => kindOf(d, page) !== 'strong' && !!d.checks[TWO_SESSIONS];
/** The page number of a page key ("5" or "5:1"). */
export const pageOfKey = (key: string): number => Number.parseInt(key, 10);
/** The kinds sent with «إتمام»: one per page of the day's hifz, in order. */
export const kindsOf = (d: Draft, hifz: readonly number[]): HifzKind[] =>
  [...new Set(hifz.map((u) => Math.ceil(u / 2)))].sort((a, b) => a - b).map((p) => kindOf(d, p));
export function repeated(d: Draft, page: string): boolean {
  const n = pageOfKey(page), a = d.counts[sessionKey(page, 1)] ?? 0, b = d.counts[sessionKey(page, 2)] ?? 0;
  const need = sessionNeeds(KIND_TARGET[kindOf(d, n)], twoSessions(d, n), a);
  return a >= need.first && b >= need.second;
}

/** Says whose pages the hifz marks belong to. */
const unitsKey = (units: readonly number[]): string => `units:${units.join(',')}`;

export const draftKey = (user: string, day: Day): string => `${DRAFT_PREFIX}${encodeURIComponent(user)}:${day}`;
export const markKey = (wird: WirdKind, page: string): string => `${wird}:${page}`;

/**
 * Whether a wird's box flips after one of its pages changed: it ticks when the last page is done,
 * and unticks when a page is undone after all were (owner, Dec 6). A box ticked by hand otherwise stays.
 */
export const boxFlips = (allBefore: boolean, allAfter: boolean, boxOn: boolean): boolean =>
  (!allBefore && allAfter && !boxOn) || (allBefore && !allAfter && boxOn);

export function loadDraft(store: KV, user: string, day: Day): Draft {
  const draft: Draft = { checks: {}, counts: {}, at: {} };
  try {
    const raw = JSON.parse(store.getItem(draftKey(user, day)) ?? 'null') as Partial<Draft> | null;
    for (const [k, v] of Object.entries(raw?.checks ?? {})) if (v === true) draft.checks[k] = true;
    for (const [k, v] of Object.entries(raw?.counts ?? {})) {
      if (Number.isInteger(v) && v > 0 && v <= MAX_COUNT) draft.counts[k] = v;
    }
    for (const w of WIRDS) {
      const t = raw?.at?.[w];
      if (Number.isInteger(t) && t! > 0) draft.at![w] = t;
    }
  } catch { /* A damaged draft starts empty. */ }
  return draft;
}

/** Reads again before writing so that two open tabs do not erase each other's taps. */
function change(store: KV, user: string, day: Day, edit: (d: Draft) => void): { draft: Draft; saved: boolean } {
  const draft = loadDraft(store, user, day);
  edit(draft);
  return write(store, user, day, draft);
}

function write(store: KV, user: string, day: Day, draft: Draft): { draft: Draft; saved: boolean } {
  try {
    store.setItem(draftKey(user, day), JSON.stringify(draft));
    return { draft, saved: true };
  } catch {
    return { draft, saved: false };
  }
}

/** `now` is the server's time as this device knows it; a whole wird marked «تم» keeps it, unmarked loses it. */
export const toggleCheck = (store: KV, user: string, day: Day, key: string, hifz: readonly number[] = [], now = Date.now()) =>
  change(store, user, day, (d) => {
    if (d.checks[key]) delete d.checks[key]; else d.checks[key] = true;
    if (hifz.length) d.checks[unitsKey(hifz)] = true;
    const wird = WIRDS.find((w) => key === wirdKey(w));
    if (wird) { d.at ??= {}; if (d.checks[key]) d.at[wird] = now; else delete d.at[wird]; }
  });

export const addCount = (store: KV, user: string, day: Day, key: string, by: 1 | -1, hifz: readonly number[] = []) =>
  change(store, user, day, (d) => {
    if (hifz.length) d.checks[unitsKey(hifz)] = true;
    const next = Math.min(MAX_COUNT, Math.max(0, (d.counts[key] ?? 0) + by));
    if (next === 0) delete d.counts[key]; else d.counts[key] = next;
  });

/** A missed day asks for the same page again; what was marked of its hifz on this device stays marked. */
export function carryHifz(store: KV, user: string, today: Pick<Today, 'day' | 'isRepeat' | 'hifz'>): void {
  if (!today.isRepeat || !today.hifz.length || store.getItem(draftKey(user, today.day)) !== null) return;
  const prefix = `${DRAFT_PREFIX}${encodeURIComponent(user)}:`;
  const before = keysWith(store, prefix).map((k) => k.slice(prefix.length)).filter((d) => d < today.day).sort().pop();
  if (!before) return;
  const old = loadDraft(store, user, before), units = unitsKey(today.hifz);
  if (!old.checks[units]) return;
  const mine = (k: string) => k.startsWith('hifz:') || k === wirdKey('hifz') || k === units;
  const keep = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).filter(([k]) => mine(k)));
  write(store, user, today.day, { checks: keep(old.checks), counts: keep(old.counts), at: old.at?.hifz ? { hifz: old.at.hifz } : {} });
}

/**
 * The amount changed the open day's pages: pages no longer in it lose their marks, the hifz box
 * is unmarked, and the pages that stay keep their count. Returns null when nothing changed.
 */
export function keepHifzPages(store: KV, user: string, day: Day, hifz: readonly number[], pages: readonly string[]): Draft | null {
  const d = loadDraft(store, user, day), units = unitsKey(hifz);
  const stale = Object.keys(d.checks).filter((k) => k.startsWith('units:') && k !== units);
  if (!stale.length) return null;
  const kept = new Set(pages.flatMap((p) => [sessionKey(p, 1), sessionKey(p, 2)]));
  const page = (k: string) => k.startsWith('hifz:') && !k.startsWith('hifz:step:') && k !== OLD_PAGE && k !== TWO_SESSIONS && !k.startsWith('hifz:kind:');
  for (const k of stale) delete d.checks[k];
  delete d.checks[wirdKey('hifz')];
  for (const k of Object.keys(d.counts)) if (page(k) && !kept.has(k)) delete d.counts[k];
  if (hifz.length) d.checks[units] = true;
  return write(store, user, day, d).draft;
}

/** Earlier days can no longer be worked on, so their marks are useless. */
export function pruneDrafts(store: KV, user: string, openDay: Day): void {
  const prefix = `${DRAFT_PREFIX}${encodeURIComponent(user)}:`;
  for (const k of keysWith(store, prefix)) if (k.slice(prefix.length) < openDay) store.removeItem(k);
}
