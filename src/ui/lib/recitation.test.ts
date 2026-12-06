import { describe, expect, it } from 'vitest';
import text from '../../../public/tafsir/muyassar.json?raw';
import { afterPlay, audioSeconds, ayahUrl, withoutInfo, keepRepeats, pageAyahs, savedListenRate, savedRepeats, surahPages } from './recitation';
import type { TafsirBook } from './tafsir';

const book = JSON.parse(text) as TafsirBook;
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe('a page file', () => {
  it('is the ayahs of the page in order', () => {
    expect(pageAyahs(book, 33)).toEqual([[2, 211], [2, 212], [2, 213], [2, 214], [2, 215]]);
    expect(ayahUrl(2, 211)).toBe('https://everyayah.com/data/Muhammad_Ayyoub_64kbps/002211.mp3');
    expect(audioSeconds(419830)).toBeCloseTo(52.48, 2); // Al-Fatiha's page, decoded at 52.4 s
  });

  it('has the basmala before a sura that starts on it, but not for Al-Fatiha or At-Tawbah', () => {
    expect(pageAyahs(book, 50).slice(0, 3)).toEqual([[1, 1], [3, 1], [3, 2]]);
    expect(pageAyahs(book, 1)[0]).toEqual([1, 1]);
    expect(pageAyahs(book, 1).filter(([s, a]) => s === 1 && a === 1)).toHaveLength(1);
    expect(pageAyahs(book, 187).some(([s, a]) => s === 9 && a === 1)).toBe(true);
    expect(pageAyahs(book, 187).some(([s, a]) => s === 1 && a === 1)).toBe(false);
  });

  it('a sura is its pages, first to last', () => {
    expect(surahPages(1)).toEqual([1]);
    expect(surahPages(114)).toEqual([604]);
    expect(surahPages(2)).toHaveLength(48);
  });
});

describe('the player', () => {
  it('repeats each page, then goes to the next, then stops', () => {
    expect(afterPlay({ page: 0, round: 1 }, 2, 3)).toEqual({ page: 0, round: 2 });
    expect(afterPlay({ page: 0, round: 3 }, 2, 3)).toEqual({ page: 1, round: 1 });
    expect(afterPlay({ page: 1, round: 3 }, 2, 3)).toBe('done');
    expect(afterPlay({ page: 0, round: 1 }, 1, 1)).toBe('done');
  });

  it('starts at 3 repeats and ×1, and remembers the repeats on the device', () => {
    const kv = memory();
    expect(savedRepeats(kv)).toBe(3);
    expect(savedListenRate(kv)).toBe(1);
    keepRepeats(kv, 7);
    expect(savedRepeats(kv)).toBe(7);
    kv.setItem('itqan-listen-repeats', '0');
    expect(savedRepeats(kv)).toBe(3);
  });
});

describe('joining ayah files', () => {
  // The first frame of an EveryAyah file: MPEG-2 layer III, 64 kbps, 22050 Hz, no padding = 208 bytes, with «Info» at 21.
  const frame = (info: boolean) => {
    const f = new Uint8Array(208);
    f.set([0xff, 0xf3, 0x80, 0x64]);
    if (info) f.set([...'Info'].map((c) => c.charCodeAt(0)), 21);
    return f;
  };
  const file = (...frames: Uint8Array[]) => { const out = new Uint8Array(frames.length * 208); frames.forEach((f, i) => out.set(f, i * 208)); return out.buffer; };

  it('drops the «Info» header frame and keeps the audio', () => {
    expect(withoutInfo(file(frame(true), frame(false), frame(false))).byteLength).toBe(416);
  });
  it('leaves a file without one as it is', () => {
    const f = file(frame(false), frame(false));
    expect(withoutInfo(f)).toBe(f);
  });
});
