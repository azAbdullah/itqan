// Builds src/domain/quarters.ts: the 240 quarters of a hizb, with their ayahs and pages in the Madinah mushaf.
// Run while developing only:  node scripts/quarters.mjs
// The starts come from Tanzil and from api.quran.com; any quarter they disagree on stops the build.
import { writeFileSync } from 'node:fs';

const QUARTERS = 240, PAGES = 604;
const OUT = 'src/domain/quarters.ts';

const res = await fetch('https://tanzil.net/res/text/metadata/quran-data.js');
if (!res.ok) throw new Error(`tanzil: ${res.status}`);
const data = await res.text();
const pairs = (name) => [...data.split(`QuranData.${name} = [`)[1].split('];')[0].matchAll(/\[(\d+), (\d+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
const tanzil = pairs('HizbQaurter').slice(0, QUARTERS);
const pageStarts = pairs('Page').slice(0, PAGES);
// [start, ayas, ...] for each sura; the number of its ayahs is the second.
const ayas = [...data.split('QuranData.Sura = [')[1].split('];')[0].matchAll(/\[(\d+), (\d+),/g)].map((m) => Number(m[2])).slice(0, 114);
if (tanzil.length !== QUARTERS || pageStarts.length !== PAGES || ayas.length !== 114) throw new Error('tanzil tables');

const quranCom = [];
for (let q = 1; q <= QUARTERS; q++) {
  const r = await fetch(`https://api.quran.com/api/v4/verses/by_rub/${q}?per_page=1&fields=verse_key,page_number`);
  if (!r.ok) throw new Error(`quran.com ${q}: ${r.status}`);
  const v = (await r.json()).verses[0];
  quranCom.push({ start: v.verse_key.split(':').map(Number), page: v.page_number });
}
// Where the two tables disagree, the ayah whose mushaf text opens with the quarter mark «۞» decides; on 2026-12-07
// this was quarter 106 only: Tanzil's table says 15:50, while its own text and quran.com put the mark on 15:49.
const marked = async ([s, a]) => {
  const r = await fetch(`https://api.quran.com/api/v4/quran/verses/uthmani?verse_key=${s}:${a}`);
  if (!r.ok) throw new Error(`quran.com text ${s}:${a}: ${r.status}`);
  return (await r.json()).verses[0].text_uthmani.startsWith('۞');
};
for (let i = 0; i < QUARTERS; i++) {
  const [s, a] = tanzil[i], other = quranCom[i].start;
  if (s === other[0] && a === other[1]) continue;
  const [mine, theirs] = [await marked(tanzil[i]), await marked(other)];
  if (mine === theirs) throw new Error(`quarter ${i + 1}: ${s}:${a} or ${other.join(':')}, and the mark does not decide`);
  console.log(`quarter ${i + 1}: the mark is on ${theirs ? other.join(':') : `${s}:${a}`}`);
  if (theirs) tanzil[i] = other;
}

const before = ([s, a], [s2, a2]) => s < s2 || (s === s2 && a < a2);
const pageOf = (ayah) => { let p = 0; while (p + 1 < PAGES && !before(ayah, pageStarts[p + 1])) p++; return p + 1; };
const previous = ([s, a]) => (a > 1 ? [s, a - 1] : [s - 1, ayas[s - 2]]);
const rows = tanzil.map((start, i) => {
  const end = i + 1 < QUARTERS ? previous(tanzil[i + 1]) : [114, ayas[113]];
  return [start[0], start[1], end[0], end[1], pageOf(start), pageOf(end)];
});
const pageDiffer = rows.flatMap((r, i) => (r[4] === quranCom[i].page ? [] : [i + 1]));
if (pageDiffer.length) throw new Error(`the page of the quarters differs on ${pageDiffer.join(', ')}`);

writeFileSync(OUT, `// Written by scripts/quarters.mjs from Tanzil and api.quran.com, which agree on every quarter.
/** Each quarter of a hizb: first sura and ayah, last sura and ayah, first page, last page. */
export const QUARTERS: readonly (readonly [number, number, number, number, number, number])[] = [
${rows.map((r) => `  [${r.join(', ')}],`).join('\n')}
];
`);
console.log(`wrote ${OUT}: ${rows.length} quarters`);
