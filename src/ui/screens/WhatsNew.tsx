import { Title, useApp } from '../components';

/** Seen on this device. A new summary gets a new id, so it shows once more. */
export const NEWS_KEY = 'itqan-news-seen';
export const NEWS_ID = '2026-12-06';

const POINTS: [string, string][] = [
  ['أوقات أورادك', 'صار سجلك يبيّن متى علّمت «تم» على كل ورد: الحفظ، وتكرار الأمس، والربط، والمراجعة.'],
  ['المتابعون', 'تقدر تدعو شخص يتابع التزامك من «الإعدادات ← المتابعون»، وتلغي دعوتك متى بدك. المتابع بيشوف أحكامك وإحصاءاتك وسجلّك، ولا يغيّر شيئًا.'],
  ['أسباب الأعذار', 'مخفية عن متابعيك، إلا إذا فعّلت «يرى متابعيّ أسباب أعذاري».'],
  ['الملاحظات', 'إذا بعتلك متابعك ملاحظة، بتظهر بالرئيسية لحد ما تكبس «قرأت».'],
];

export function WhatsNew({ onDone }: { onDone: () => void }) {
  const { store } = useApp();
  const done = () => {
    try { store.deps.local.setItem(NEWS_KEY, NEWS_ID); } catch { /* a full storage only shows it again */ }
    onDone();
  };
  return (
    <>
      <Title>جديد إتقان</Title>
      {POINTS.map(([title, text]) => (
        <section class="card" key={title}>
          <h2>{title}</h2>
          <p>{text}</p>
        </section>
      ))}
      <button type="button" class="btn b-main" onClick={done}>فهمت</button>
    </>
  );
}
