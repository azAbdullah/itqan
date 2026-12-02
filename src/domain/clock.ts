import { CalculationMethod, Coordinates, HighLatitudeRule, PrayerTimes } from 'adhan';
import { addDays, type Day } from './dates';

export type Method = 'MuslimWorldLeague' | 'Egyptian' | 'Karachi' | 'UmmAlQura' | 'Dubai'
  | 'Qatar' | 'Kuwait' | 'MoonsightingCommittee' | 'Singapore' | 'Turkey' | 'NorthAmerica';

export interface Place {
  latitude: number; longitude: number; timeZone: string; method: Method;
  fajrAdjust: number; dhuhrAdjust: number;
}

/** Instants in epoch ms. Program day D runs [start, fajr); its grace runs [fajr, dhuhr). */
export interface Bounds { start: number; fajr: number; dhuhr: number }

const MAX_ADJUST_MINUTES = 30;

function times(day: Day, place: Place): { fajr: number; dhuhr: number } {
  for (const m of [place.fajrAdjust, place.dhuhrAdjust]) {
    if (!Number.isInteger(m) || Math.abs(m) > MAX_ADJUST_MINUTES) throw new Error('Invalid adjustment');
  }
  addDays(day, 0); // validates the day
  const [y, m, d] = day.split('-').map(Number);
  const coords = new Coordinates(place.latitude, place.longitude);
  const params = CalculationMethod[place.method]();
  params.highLatitudeRule = HighLatitudeRule.recommended(coords);
  params.adjustments.fajr = place.fajrAdjust;
  params.adjustments.dhuhr = place.dhuhrAdjust;
  // adhan reads local date parts, so build the date from parts.
  const t = new PrayerTimes(coords, new Date(y!, m! - 1, d!), params);
  const fajr = t.fajr.getTime(), dhuhr = t.dhuhr.getTime();
  if (!Number.isFinite(fajr) || !Number.isFinite(dhuhr)) throw new Error('Prayer times unavailable');
  return { fajr, dhuhr };
}

export function boundsOf(day: Day, place: Place): Bounds {
  const next = times(addDays(day, 1), place);
  return { start: times(day, place).fajr, fajr: next.fajr, dhuhr: next.dhuhr };
}

export function localDate(now: number, timeZone: string): Day {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The program day containing this instant: before fajr it is still yesterday. */
export function programDay(now: number, place: Place): Day {
  const date = localDate(now, place.timeZone);
  return now < times(date, place).fajr ? addDays(date, -1) : date;
}

/** Hijri month key such as 1448-06 (Umm al-Qura). shift is the admin's +-1 day correction. */
export function hijriMonth(day: Day, shift: -1 | 0 | 1 = 0): string {
  const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
    timeZone: 'UTC', year: 'numeric', month: 'numeric',
  }).formatToParts(Date.parse(`${addDays(day, shift)}T00:00:00Z`));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month').padStart(2, '0')}`;
}
