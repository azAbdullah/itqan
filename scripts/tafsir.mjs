// Builds public/tafsir/muyassar.json from QuranEnc, split by the pages of the Madinah mushaf.
// Run while developing only; the app never calls these sources.
//   node scripts/tafsir.mjs          download and write the file
//   node scripts/tafsir.mjs --check  compare the saved version with QuranEnc's latest
// The page table comes from api.quran.com and from Tanzil; any page they disagree on stops the build.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const KEY = 'arabic_moyassar';
const OUT = 'public/tafsir/muyassar.json';
const PAGES = 604, AYAHS = 6236;

const json = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
};
const latest = async () => (await json(`https://quranenc.com/api/v1/translations/updates?key=${KEY}`)).version;

if (process.argv.includes('--check')) {
  const saved = JSON.parse(readFileSync(OUT, 'utf8')).version, now = await latest();
  console.log(saved === now ? `up to date: ${now}` : `new version ${now} (saved ${saved}): run without --check`);
  process.exit(saved === now ? 0 : 1);
}

/** First ayah of each page, [sura, aya], from Tanzil's metadata. */
async function tanzilStarts() {
  const res = await fetch('https://tanzil.net/res/text/metadata/quran-data.js');
  if (!res.ok) throw new Error(`tanzil: ${res.status}`);
  const block = (await res.text()).split('QuranData.Page = [')[1].split('];')[0];
  // An empty first entry has no numbers to match; the last one marks the end of the mushaf.
  return [...block.matchAll(/\[(\d+), (\d+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]).slice(0, PAGES);
}

/** First ayah of each page from api.quran.com. */
async function quranComStarts() {
  const starts = [];
  for (let p = 1; p <= PAGES; p++) {
    const { verses } = await json(`https://api.quran.com/api/v4/verses/by_page/${p}?per_page=50&fields=verse_key`);
    starts.push(verses[0].verse_key.split(':').map(Number));
  }
  return starts;
}

const version = await latest();
const [a, b] = [await quranComStarts(), await tanzilStarts()];
if (a.length !== PAGES || b.length !== PAGES) throw new Error(`page tables: ${a.length} and ${b.length}`);
const differ = a.flatMap((s, i) => (s[0] === b[i][0] && s[1] === b[i][1] ? [] : [i + 1]));
if (differ.length) throw new Error(`the page tables differ on pages ${differ.join(', ')}`);

const ayahs = [];
for (let sura = 1; sura <= 114; sura++) {
  const { result } = await json(`https://quranenc.com/api/v1/translation/sura/${KEY}/${sura}`);
  // The text is kept exactly as given: the terms forbid any change.
  for (const r of result) ayahs.push([Number(r.sura), Number(r.aya), r.translation]);
}
if (ayahs.length !== AYAHS || ayahs.some((x) => !x[2])) throw new Error(`ayahs: ${ayahs.length}`);

const startOf = a.map(([s, v]) => ayahs.findIndex((x) => x[0] === s && x[1] === v));
const pages = startOf.map((from, i) => ayahs.slice(from, i + 1 < PAGES ? startOf[i + 1] : AYAHS));
mkdirSync('public/tafsir', { recursive: true });
writeFileSync(OUT, JSON.stringify({ key: KEY, version, pages }));
console.log(`wrote ${OUT}: version ${version}, ${pages.length} pages, ${pages.flat().length} ayahs`);
