import type { Day } from '../../domain/dates';
import type { WirdKind } from '../../domain/verdict';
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
  try {
    store.setItem(draftKey(user, day), JSON.stringify(draft));
    return { draft, saved: true };
  } catch {
    return { draft, saved: false };
  }
}

export const toggleCheck = (store: KV, user: string, day: Day, key: string) =>
  change(store, user, day, (d) => { if (d.checks[key]) delete d.checks[key]; else d.checks[key] = true; });

export const addCount = (store: KV, user: string, day: Day, key: string, by: 1 | -1) =>
  change(store, user, day, (d) => {
    const next = Math.min(MAX_COUNT, Math.max(0, (d.counts[key] ?? 0) + by));
    if (next === 0) delete d.counts[key]; else d.counts[key] = next;
  });

/** Earlier days can no longer be worked on, so their marks are useless. */
export function pruneDrafts(store: KV, user: string, openDay: Day): void {
  const prefix = `${DRAFT_PREFIX}${encodeURIComponent(user)}:`;
  for (const k of keysWith(store, prefix)) if (k.slice(prefix.length) < openDay) store.removeItem(k);
}
