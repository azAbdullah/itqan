import type { Day } from '../../domain/dates';
import type { WirdKind } from '../../domain/verdict';
import type { HifzTarget, Today } from '../../shared/api';
import { DRAFT_PREFIX, keysWith, type KV } from './storage';

/** Personal marks on this device. They are never sent and never count as recorded. */
export interface Draft { checks: Record<string, true>; counts: Record<string, number> }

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
export function repeated(d: Draft, page: string): boolean {
  const a = d.counts[sessionKey(page, 1)] ?? 0, b = d.counts[sessionKey(page, 2)] ?? 0;
  const need = sessionNeeds(targetOf(d), !!d.checks[TWO_SESSIONS], a);
  return a >= need.first && b >= need.second;
}

/** Says whose pages the hifz marks belong to. */
const unitsKey = (units: readonly number[]): string => `units:${units.join(',')}`;

export const draftKey = (user: string, day: Day): string => `${DRAFT_PREFIX}${encodeURIComponent(user)}:${day}`;
export const markKey = (wird: WirdKind, page: string): string => `${wird}:${page}`;

export function loadDraft(store: KV, user: string, day: Day): Draft {
  const draft: Draft = { checks: {}, counts: {} };
  try {
    const raw = JSON.parse(store.getItem(draftKey(user, day)) ?? 'null') as Partial<Draft> | null;
    for (const [k, v] of Object.entries(raw?.checks ?? {})) if (v === true) draft.checks[k] = true;
    for (const [k, v] of Object.entries(raw?.counts ?? {})) {
      if (Number.isInteger(v) && v > 0 && v <= MAX_COUNT) draft.counts[k] = v;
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

export const toggleCheck = (store: KV, user: string, day: Day, key: string, hifz: readonly number[] = []) =>
  change(store, user, day, (d) => {
    if (d.checks[key]) delete d.checks[key]; else d.checks[key] = true;
    if (hifz.length) d.checks[unitsKey(hifz)] = true;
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
  write(store, user, today.day, { checks: keep(old.checks), counts: keep(old.counts) });
}

/** Earlier days can no longer be worked on, so their marks are useless. */
export function pruneDrafts(store: KV, user: string, openDay: Day): void {
  const prefix = `${DRAFT_PREFIX}${encodeURIComponent(user)}:`;
  for (const k of keysWith(store, prefix)) if (k.slice(prefix.length) < openDay) store.removeItem(k);
}
