import { SURAHS } from '../../domain/quran';

/** public/tafsir/muyassar.json, made by scripts/tafsir.mjs: each page of the mushaf, [sura, aya, text] per ayah. */
export type TafsirBook = { key: string; version: string; pages: [number, number, string][][] };

export const TAFSIR_URL = '/tafsir/muyassar.json';

export type TafsirPart = { page: number; sura: string; ayahs: { aya: number; text: string }[] };

/** The whole of each page, in order, cut wherever a sura starts on it. The text is shown exactly as given. */
export function tafsirOf(book: TafsirBook, pages: number[]): TafsirPart[] {
  const parts: TafsirPart[] = [];
  for (const page of pages) {
    let last: TafsirPart | null = null;
    for (const [sura, aya, text] of book.pages[page - 1] ?? []) {
      const name = SURAHS[sura - 1]!.name;
      if (!last || last.sura !== name) parts.push(last = { page, sura: name, ayahs: [] });
      last.ayahs.push({ aya, text });
    }
  }
  return parts;
}
