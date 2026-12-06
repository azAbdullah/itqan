import { useEffect, useState } from 'preact/hooks';
import { Button, Dialog, Note } from '../components';
import { num } from '../lib/format';
import { TAFSIR_URL, tafsirOf, type TafsirBook } from '../lib/tafsir';

/** «قراءة التفسير»: the tafsir of today's hifz pages, whole pages, full text. The file is cached with the app. */
export function TafsirSheet({ pages, onClose }: { pages: number[]; onClose: () => void }) {
  const [book, setBook] = useState<TafsirBook | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    fetch(TAFSIR_URL).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(setBook, () => setFailed(true));
  }, []);
  return (
    <Dialog sheet title={`التفسير الميسر، الوجه ${pages.map(num).join('، ')}`} onClose={onClose}>
      {failed ? <Note tone="bad"><p>تعذّر تحميل التفسير.</p></Note>
        : !book ? <p role="status">جارٍ التحميل…</p>
        : <>
          {tafsirOf(book, pages).map((part) => (
            <section key={`${part.page}-${part.sura}`}>
              <h3>{part.sura}</h3>
              {part.ayahs.map((a) => <p key={a.aya}>{num(a.aya)}: {a.text}</p>)}
            </section>
          ))}
          <p class="hint">التفسير الميسر، صادر عن مجمع الملك فهد لطباعة المصحف الشريف بالمدينة المنورة. المصدر: موسوعة القرآن الكريم QuranEnc.com، الإصدار {book.version}.</p>
        </>}
      <Button onClick={onClose}>إغلاق</Button>
    </Dialog>
  );
}
