import { useEffect, useState } from 'preact/hooks';
import { SURAHS } from '../../domain/quran';
import { Button, Note, Title } from '../components';
import { num } from '../lib/format';
import { deleteSurah, downloadSurah, storedPages, surahPages } from '../lib/recitation';
import { sizeText } from '../lib/recordings';

/** «التلاوات»: Muhammad Ayyub, downloaded ahead of time one sura at a time, a file per page, kept on this device. */
export function Recitations() {
  const [stored, setStored] = useState<Map<number, number> | null>(null);
  const [busy, setBusy] = useState<{ sura: number; done: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => void storedPages().then(setStored, () => setError('تعذّر فتح التلاوات على هذا الجهاز.'));
  useEffect(load, []);
  const download = async (sura: number) => {
    setError(null);
    setBusy({ sura, done: 0 });
    try { await downloadSurah(sura, (done) => setBusy({ sura, done })); } catch { setError('توقف التنزيل. تأكد من الاتصال وأعد المحاولة؛ ما نزل يبقى.'); }
    setBusy(null);
    load();
  };
  const remove = async (sura: number) => { await deleteSurah(sura, new Set(stored!.keys())); load(); };
  return (
    <>
      <Title sub="محمد أيوب">التلاوات</Title>
      {error && <Note tone="bad"><p>{error}</p></Note>}
      {stored && <ul class="history">{SURAHS.map((s) => {
        const pages = surahPages(s.number), have = pages.filter((p) => stored.has(p));
        const bytes = have.reduce((t, p) => t + stored.get(p)!, 0), all = have.length === pages.length;
        return (
          <li key={s.number}>
            <strong>{num(s.number)}. {s.name}</strong>{' '}
            <span class="hint">{busy?.sura === s.number ? `${num(busy.done)} من ${num(pages.length)} صفحة` : `${num(have.length)} من ${num(pages.length)} صفحة${have.length ? `، ${sizeText(bytes)}` : ''}`}</span>{' '}
            {!all && <Button disabled={busy !== null} onClick={() => void download(s.number)}>تنزيل</Button>}
            {have.length > 0 && <Button disabled={busy !== null} onClick={() => void remove(s.number)}>حذف</Button>}
          </li>
        );
      })}</ul>}
    </>
  );
}
