import { describe, expect, it } from 'vitest';
import { SURAHS } from '../../domain/quran';
import { tafsirOf, type TafsirBook } from './tafsir';
import text from '../../../public/tafsir/muyassar.json?raw';

const book = JSON.parse(text) as TafsirBook;

describe('the tafsir file', () => {
  it('has 604 pages, every ayah once and in order, each with text, and its version', () => {
    expect(book.key).toBe('arabic_moyassar');
    expect(book.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(book.pages).toHaveLength(604);
    const all = book.pages.flat();
    expect(all).toHaveLength(6236);
    expect(all.every(([, , t]) => t.length > 0)).toBe(true);
    for (let i = 1; i < all.length; i++) {
      const [s0, a0] = all[i - 1]!, [s1, a1] = all[i]!;
      expect(s1 === s0 ? a1 === a0 + 1 : s1 === s0 + 1 && a1 === 1).toBe(true);
    }
  });

  it('agrees with the surah pages the app already uses', () => {
    for (const s of SURAHS) {
      expect(book.pages[s.startPage - 1]!.some(([sura, aya]) => sura === s.number && aya === 1)).toBe(true);
      expect(book.pages[s.endPage - 1]!.some(([sura]) => sura === s.number)).toBe(true);
    }
  });
});

describe('tafsirOf', () => {
  it('gives the whole page, cut where a sura starts', () => {
    expect(tafsirOf(book, [33]).map((p) => [p.sura, p.ayahs.map((a) => a.aya)])).toEqual([['البقرة', [211, 212, 213, 214, 215]]]);
    expect(tafsirOf(book, [604]).map((p) => p.sura)).toEqual(['الإخلاص', 'الفلق', 'الناس']);
  });

  it('keeps the text exactly as in the file, page after page', () => {
    const parts = tafsirOf(book, [1, 2]);
    expect(parts.map((p) => p.page)).toEqual([1, 2]);
    expect(parts[1]!.ayahs[0]!.text).toBe(book.pages[1]![0]![2]);
  });
});
