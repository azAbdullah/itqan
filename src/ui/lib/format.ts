import type { Day } from '../../domain/dates';
import type { ReviewItem, Unit } from '../../domain/wird';
import { pageOf } from '../../domain/wird';

const LOCALE = 'ar-EG-u-ca-gregory-nu-arab';

export const num = (n: number): string => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);

/** Whole number from Latin, Arabic or Persian digits; null when it is anything else. */
export function parseNum(text: string): number | null {
  const latin = text.trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
  return /^\d{1,6}$/.test(latin) ? Number(latin) : null;
}

export interface PageItem { page: number; part: 'full' | 'first' | 'second'; segment?: 'before' | 'after' }

export const asItems = (units: Unit[]): ReviewItem[] => units.map((unit) => ({ unit }));

/** One entry per page (and surah-boundary segment), in page order. */
export function groupPages(items: ReviewItem[]): PageItem[] {
  const groups = new Map<string, { page: number; segment?: 'before' | 'after'; units: Set<Unit> }>();
  for (const { unit, segment } of items) {
    const page = pageOf(unit), key = `${page}:${segment ?? ''}`;
    const group = groups.get(key) ?? { page, ...(segment ? { segment } : {}), units: new Set<Unit>() };
    group.units.add(unit);
    groups.set(key, group);
  }
  const rank = (s?: string) => (s === 'before' ? 0 : s === 'after' ? 2 : 1);
  return [...groups.values()]
    .sort((a, b) => a.page - b.page || rank(a.segment) - rank(b.segment))
    .map(({ units, page, segment }) => ({
      page, ...(segment ? { segment } : {}),
      part: units.size === 2 ? 'full' as const : units.has(page * 2) ? 'second' as const : 'first' as const,
    }));
}

const SEGMENT = { before: 'إلى آخر النساء', after: 'من أول المائدة' };
const PART = { first: 'النصف الأول', second: 'النصف الثاني' };

const qualifier = (p: PageItem): string =>
  [p.part === 'full' ? '' : PART[p.part], p.segment ? SEGMENT[p.segment] : ''].filter(Boolean).join('، ');

export function pageLabel(p: PageItem): string {
  const q = qualifier(p);
  return q ? `${num(p.page)} (${q})` : num(p.page);
}

export const pageKey = (p: PageItem): string => (p.segment ? `${p.page}:${p.segment}` : String(p.page));

/** Runs of whole pages, with halves and surah-boundary pages listed separately. */
export function formatRanges(items: ReviewItem[]): { text: string; spoken: string } {
  const text: string[] = [], spoken: string[] = [];
  const pages = groupPages(items);
  for (let i = 0; i < pages.length;) {
    const first = pages[i]!;
    let j = i;
    if (!qualifier(first)) {
      while (j + 1 < pages.length && !qualifier(pages[j + 1]!) && pages[j + 1]!.page === pages[j]!.page + 1) j++;
    }
    if (j === i) {
      text.push(pageLabel(first));
      spoken.push(`صفحة ${pageLabel(first)}`);
    } else {
      const last = pages[j]!.page;
      text.push(`${num(first.page)}–${num(last)}`);
      spoken.push(`من صفحة ${num(first.page)} إلى ${num(last)}`);
    }
    i = j + 1;
  }
  return { text: text.join('، '), spoken: spoken.join('، ') };
}

/** Amount in pages, counting a lone half page as half. */
export function amount(items: ReviewItem[]): string {
  const halves = new Set(items.map((i) => i.unit)).size;
  const whole = Math.floor(halves / 2), half = halves % 2 === 1;
  if (whole === 0) return half ? 'نصف صفحة' : 'لا يوجد';
  const pages = whole === 1 ? 'صفحة' : whole === 2 ? 'صفحتان'
    : `${num(whole)} ${whole % 100 >= 3 && whole % 100 <= 10 ? 'صفحات' : 'صفحة'}`;
  return half ? `${pages} ونصف` : pages;
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => num(n).padStart(2, '٠');
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

export const time = (ms: number): string =>
  new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit' }).format(ms);

/** A time of day in another person's city, like a student's for a follower. */
export const timeIn = (ms: number, timeZone: string): string =>
  new Intl.DateTimeFormat(LOCALE, { timeZone, hour: 'numeric', minute: '2-digit' }).format(ms);

export const dateTime = (ms: number): string =>
  new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(ms);

/** Umm al-Qura date of this moment in the city, with the admin's correction. */
export const hijriDate = (ms: number, timeZone: string, shift: number): string =>
  new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-arab', { timeZone, day: 'numeric', month: 'long', year: 'numeric' })
    .format(ms + shift * 86_400_000);
export const cityDate = (ms: number, timeZone: string): string =>
  new Intl.DateTimeFormat(LOCALE, { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(ms);
export function cityTime(ms: number, timeZone: string): { h: number; m: number; s: number } {
  const parts = new Intl.DateTimeFormat('en-US-u-nu-latn', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(ms);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { h: get('hour'), m: get('minute'), s: get('second') };
}

export const dayName = (day: Day): string =>
  new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    .format(Date.parse(`${day}T00:00:00Z`));
