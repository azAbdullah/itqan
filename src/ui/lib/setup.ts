import { PAGES } from '../../domain/wird';
import type { Method } from '../../domain/clock';
import type { Config, PriorRange } from '../../shared/api';

/** First page of each juz in the 604-page Madani mushaf. */
export const JUZ_START = [1, 22, 42, 62, 82, 102, 121, 142, 162, 182, 201, 222, 242, 262, 282, 302, 322, 342, 362, 382,
  402, 422, 442, 462, 482, 502, 522, 542, 562, 582];

export function juzRange(juz: number): PriorRange {
  const fromPage = JUZ_START[juz - 1];
  if (fromPage === undefined) throw new Error('Invalid juz');
  return { fromPage, toPage: (JUZ_START[juz] ?? PAGES + 1) - 1 };
}

export const validPage = (n: number | null): n is number => n !== null && Number.isInteger(n) && n >= 1 && n <= PAGES;

/** Sorted, without overlaps; touching ranges become one. */
export function mergeRanges(ranges: PriorRange[]): PriorRange[] {
  const out: PriorRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.fromPage - b.fromPage)) {
    const last = out.at(-1);
    if (last && r.fromPage <= last.toPage + 1) last.toPage = Math.max(last.toPage, r.toPage);
    else out.push({ ...r });
  }
  return out;
}

export function removeRange(ranges: PriorRange[], cut: PriorRange): PriorRange[] {
  return mergeRanges(ranges).flatMap((r) => {
    if (cut.toPage < r.fromPage || cut.fromPage > r.toPage) return [r];
    return [{ fromPage: r.fromPage, toPage: cut.fromPage - 1 }, { fromPage: cut.toPage + 1, toPage: r.toPage }]
      .filter((x) => x.fromPage <= x.toPage);
  });
}

export const covers = (ranges: PriorRange[], part: PriorRange): boolean =>
  mergeRanges(ranges).some((r) => r.fromPage <= part.fromPage && r.toPage >= part.toPage);

export const countPages = (ranges: PriorRange[]): number =>
  mergeRanges(ranges).reduce((n, r) => n + r.toPage - r.fromPage + 1, 0);

export const METHOD_NAME: Record<Method, string> = {
  UmmAlQura: 'أم القرى', Egyptian: 'الهيئة المصرية العامة للمساحة', MuslimWorldLeague: 'رابطة العالم الإسلامي',
  Karachi: 'جامعة العلوم الإسلامية بكراتشي', Dubai: 'دبي', Qatar: 'قطر', Kuwait: 'الكويت',
  MoonsightingCommittee: 'لجنة رؤية الهلال', Singapore: 'سنغافورة', Turkey: 'تركيا', NorthAmerica: 'أمريكا الشمالية (ISNA)',
};

export interface City { id: string; name: string; method: Method }

export function parseCities(value: unknown): City[] | null {
  if (!Array.isArray(value)) return null;
  const cities = value.filter((c): c is City => typeof c === 'object' && c !== null &&
    typeof c.id === 'string' && typeof c.name === 'string' && Object.hasOwn(METHOD_NAME, c.method));
  return cities.length ? cities : null;
}

export type ConfigErrors = Partial<Record<keyof Config, string>>;
export function checkConfig(c: Config): ConfigErrors {
  const e: ConfigErrors = {};
  if (c.focus && (!validPage(c.focus.fromPage) || !validPage(c.focus.toPage) || c.focus.fromPage > c.focus.toPage)) e.focus = 'أدخل صفحتين من ١ إلى ٦٠٤، والبداية قبل النهاية.';
  if (!c.cityId) e.cityId = 'اختر مدينتك.';
  for (const k of ['fajrAdjust', 'dhuhrAdjust'] as const) {
    if (!Number.isInteger(c[k]) || Math.abs(c[k]) > 30) e[k] = 'التعديل من ٣٠ دقيقة قبل إلى ٣٠ دقيقة بعد.';
  }
  return e;
}
