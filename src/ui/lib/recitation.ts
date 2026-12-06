import { SURAHS } from '../../domain/quran';
import { RATES } from './recordings';
import { TAFSIR_URL, type TafsirBook } from './tafsir';

/** Muhammad Ayyub at 64 kbps, one file per ayah on EveryAyah; the phone joins each page into one file. */
const SOURCE = 'https://everyayah.com/data/Muhammad_Ayyoub_64kbps/';
/** Kept apart from the app's own cache, so an update of the app does not delete it. */
const CACHE = 'recitation-ayyub';
const pageKey = (page: number) => `/recitation/ayyub/${page}.mp3`;
const pad = (n: number) => String(n).padStart(3, '0');
export const ayahUrl = (sura: number, aya: number): string => `${SOURCE}${pad(sura)}${pad(aya)}.mp3`;

/** The ayahs of a page in order, with the basmala (Al-Fatiha's first) before each sura that starts on it, but At-Tawbah. */
export function pageAyahs(book: TafsirBook, page: number): [number, number][] {
  return (book.pages[page - 1] ?? []).flatMap(([s, a]): [number, number][] =>
    a === 1 && s !== 1 && s !== 9 ? [[1, 1], [s, a]] : [[s, a]]);
}

export const surahPages = (sura: number): number[] => {
  const s = SURAHS[sura - 1]!;
  return Array.from({ length: s.endPage - s.startPage + 1 }, (_, i) => s.startPage + i);
};

const book = (): Promise<TafsirBook> => fetch(TAFSIR_URL).then((r) => (r.ok ? r.json() : Promise.reject(new Error('tafsir'))));

/**
 * An ayah file without its first frame when that frame is a LAME «Info»/«Xing» header: it describes that file
 * alone, and once files are joined a browser trusts the first one, so the length and seeking of the page go wrong.
 */
export function withoutInfo(buf: ArrayBuffer): ArrayBuffer {
  const b = new Uint8Array(buf);
  if (b.length < 40 || b[0] !== 0xff || (b[1]! & 0xe0) !== 0xe0) return buf;
  const tag = String.fromCharCode(...b.subarray(4, 40));
  if (!tag.includes('Info') && !tag.includes('Xing')) return buf;
  const mpeg1 = ((b[1]! >> 3) & 3) === 3, half = ((b[1]! >> 3) & 3) === 2;
  const kbps = (mpeg1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[b[2]! >> 4]!;
  const rate = (mpeg1 ? [44100, 48000, 32000] : half ? [22050, 24000, 16000] : [11025, 12000, 8000])[(b[2]! >> 2) & 3]!;
  const length = Math.floor(((mpeg1 ? 144 : 72) * kbps * 1000) / rate) + ((b[2]! >> 1) & 1);
  return length > 0 && length < b.length ? buf.slice(length) : buf;
}

/** One page: its ayahs downloaded and joined (bare MP3 frames once their header frame is gone), then stored. */
async function downloadPage(cache: Cache, b: TafsirBook, page: number): Promise<void> {
  const parts = await Promise.all(pageAyahs(b, page).map(async ([s, a]) => {
    const r = await fetch(ayahUrl(s, a));
    if (!r.ok) throw new Error(`${s}:${a} ${r.status}`);
    return withoutInfo(await r.arrayBuffer());
  }));
  await cache.put(pageKey(page), new Response(new Blob(parts, { type: 'audio/mpeg' })));
}

/** Downloads the sura's pages not yet on the device, one by one; `progress` gets how many are there. */
export async function downloadSurah(sura: number, progress: (done: number) => void): Promise<void> {
  const cache = await caches.open(CACHE), b = await book();
  // Asked once: the browser may otherwise clear the files when the phone runs short of space.
  void navigator.storage?.persist?.();
  let done = 0;
  for (const page of surahPages(sura)) {
    if (!(await cache.match(pageKey(page)))) await downloadPage(cache, b, page);
    progress(++done);
  }
}

/** Pages on the device, with their size in bytes. */
export async function storedPages(): Promise<Map<number, number>> {
  const cache = await caches.open(CACHE), out = new Map<number, number>();
  for (const req of await cache.keys()) {
    const page = Number(new URL(req.url).pathname.match(/(\d+)\.mp3$/)?.[1]);
    const r = await cache.match(req);
    if (page && r) out.set(page, (await r.blob()).size);
  }
  return out;
}

/** Deletes a sura's pages, except those shared with another sura that is fully on the device. */
export async function deleteSurah(sura: number, stored: ReadonlySet<number>): Promise<void> {
  const cache = await caches.open(CACHE);
  const kept = (page: number) => SURAHS.some((s) => s.number !== sura && page >= s.startPage && page <= s.endPage && surahPages(s.number).every((p) => stored.has(p)));
  for (const page of surahPages(sura)) if (!kept(page)) await cache.delete(pageKey(page));
}

/** Seconds of a page file: every frame is 64 kbps, so its size says it exactly (browsers misread joined files). */
export const audioSeconds = (bytes: number): number => (bytes * 8) / 64000;

export const pageAudio = async (page: number): Promise<Blob | null> =>
  (await (await caches.open(CACHE)).match(pageKey(page)))?.blob() ?? null;

// The player's choices, kept on this device.
const RATE_KEY = 'itqan-listen-rate', REPEAT_KEY = 'itqan-listen-repeats', OUTPUT_KEY = 'itqan-listen-output';
export const DEFAULT_REPEATS = 3, MAX_REPEATS = 99;
const read = (s: Pick<Storage, 'getItem'>, k: string) => { try { return s.getItem(k); } catch { return null; } };
const write = (s: Pick<Storage, 'setItem'>, k: string, v: string) => { try { s.setItem(k, v); } catch { /* only this visit */ } };
export function savedListenRate(s: Pick<Storage, 'getItem'>): number {
  const r = Number(read(s, RATE_KEY));
  return (RATES as readonly number[]).includes(r) ? r : 1;
}
export function savedRepeats(s: Pick<Storage, 'getItem'>): number {
  const n = Number(read(s, REPEAT_KEY));
  return Number.isInteger(n) && n >= 1 && n <= MAX_REPEATS ? n : DEFAULT_REPEATS;
}
export const savedOutput = (s: Pick<Storage, 'getItem'>): string => read(s, OUTPUT_KEY) ?? '';
export const keepListenRate = (s: Pick<Storage, 'setItem'>, r: number): void => write(s, RATE_KEY, String(r));
export const keepRepeats = (s: Pick<Storage, 'setItem'>, n: number): void => write(s, REPEAT_KEY, String(n));
export const keepOutput = (s: Pick<Storage, 'setItem'>, id: string): void => write(s, OUTPUT_KEY, id);

/** After one play of a page ends: play it again, go to the next page, or stop. */
export function afterPlay(at: { page: number; round: number }, pages: number, repeats: number): { page: number; round: number } | 'done' {
  if (at.round < repeats) return { page: at.page, round: at.round + 1 };
  return at.page + 1 < pages ? { page: at.page + 1, round: 1 } : 'done';
}
