import { useState } from 'preact/hooks';
import { focusName, focusPages, JUZ_START, SURAHS, type Focus } from '../../domain/quran';
import type { Me } from '../../shared/api';
import { Button, Choices, Dialog, Field, Note, useApp } from '../components';
import { num } from '../lib/format';

type Kind = 'order' | 'surah' | 'juz';

const same = (a: Focus | null, b: Focus | null): boolean => JSON.stringify(a) === JSON.stringify(b);
export const shownName = (f: Focus | null): string => (f ? focusName(f).replace(/\d+/, (n) => num(Number(n))) : 'ترتيب المصحف');
export const leftText = (pages: number): string => (pages === 0.5 ? 'نصف صفحة' : pages === 1 ? 'صفحة واحدة' : `${num(Math.ceil(pages))} صفحة`);

/** What is memorized next: page order, or a surah or juz kept until it is finished. */
export function FocusCard({ me }: { me: Me }) {
  const { store, s } = useApp();
  const f = me.focus;
  const coming = f.next ? f.next.focus : f.current;
  const [kind, setKind] = useState<Kind>(coming?.kind ?? 'order');
  const [number, setNumber] = useState(coming ? String(coming.number) : '');
  const [asking, setAsking] = useState(false);
  const chosen: Focus | null = kind === 'order' ? null : { kind, number: Number(number) };
  const complete = kind === 'order' || number !== '';
  const range = chosen && number !== '' ? focusPages(chosen) : null;
  const unchanged = complete && same(chosen, coming);
  return (
    <section class="card" aria-labelledby="focus-h">
      <h2 id="focus-h">ماذا أحفظ بعد ذلك؟</h2>
      <p class="hint">البرنامج يعطيك صفحات الحفظ بترتيب المصحف. إن أردت حفظ سورة أو جزء معيّن أولًا، فاختره هنا.</p>
      <dl class="now">
        <div><dt>تحفظ الآن</dt><dd>{shownName(f.current)}{f.current && <span class="hint">، بقي {leftText(f.leftPages)}</span>}</dd></div>
        {f.next && <div><dt>من ورد الحفظ التالي</dt><dd>{shownName(f.next.focus)}</dd></div>}
      </dl>
      {f.halfPage !== null ? <Note tone="plain" icon="pause"><p>أكمل النصف الباقي من صفحة {num(f.halfPage)}، ثم تستطيع الاختيار.</p></Note>
        : !f.canChange ? <Note tone="plain" icon="pause"><p>بدأت حفظ {shownName(f.current)}، فالاختيار مقفل حتى تنهيها. بعدها يعود ترتيب المصحف، أو تختار غيرها.</p></Note>
          : (
            <>
              <Choices legend="١. اختر الطريقة" value={kind} onChange={(k: Kind) => { setKind(k); setNumber(''); }}
                options={[{ value: 'order' as const, label: 'ترتيب المصحف (من ١ إلى ٦٠٤)' }, { value: 'surah' as const, label: 'سورة معيّنة أولًا' }, { value: 'juz' as const, label: 'جزء معيّن أولًا' }]} />
              {kind !== 'order' && (
                <Field label={kind === 'surah' ? '٢. اختر السورة' : '٢. اختر الجزء'}>{(p) => (
                  <select {...p} value={number} onChange={(e) => setNumber(e.currentTarget.value)}>
                    <option value="">{kind === 'surah' ? 'اضغط لاختيار السورة' : 'اضغط لاختيار الجزء'}</option>
                    {kind === 'surah' ? SURAHS.map((x) => <option key={x.number} value={x.number}>{num(x.number)}. {x.name}</option>)
                      : JUZ_START.map((_, i) => <option key={i} value={i + 1}>الجزء {num(i + 1)}</option>)}
                  </select>)}
                </Field>
              )}
              {complete && !unchanged && (
                <div class="preview">
                  <strong>ماذا سيحدث؟</strong>
                  <ul>
                    <li>ورد اليوم لا يتغير. يبدأ من ورد الحفظ التالي.</li>
                    {range && <li>تحفظ {range.fromPage === range.toPage ? `صفحة ${num(range.fromPage)}` : `الصفحات ${num(range.fromPage)}–${num(range.toPage)}`} كاملة، عدا ما حفظته، ولو كان فيها سور أخرى.</li>}
                    {range && <li>بعد حفظ أول جزء منها لا يمكن التغيير حتى تنهيها.</li>}
                    {range && <li>عند انتهائها يعود ترتيب المصحف تلقائيًا.</li>}
                    <li>الربط والمراجعة لا يتأثران، ويبقيان بترتيب المصحف.</li>
                  </ul>
                </div>
              )}
              <Button kind="main" busy={s.busy === 'focus'} disabled={!complete || unchanged || !store.canWrite} onClick={() => setAsking(true)}>
                {unchanged ? 'هذا اختيارك الحالي' : complete ? `اعتماد: ${shownName(chosen)}` : kind === 'surah' ? 'اختر السورة أولًا' : 'اختر الجزء أولًا'}
              </Button>
            </>
          )}
      {asking && (
        <Dialog title={`اعتماد ${shownName(chosen)}؟`} onClose={() => setAsking(false)}>
          <p>{chosen ? 'ستلتزم بها حتى تنهيها، من بعد حفظ أول جزء منها.' : 'يعود الحفظ إلى أول صفحة لم تحفظها.'}</p>
          <div class="row">
            <Button kind="main" disabled={!store.canWrite} onClick={() => { setAsking(false); void store.write({ type: 'focus', focus: chosen }); }}>نعم، اعتمد</Button>
            <Button onClick={() => setAsking(false)}>رجوع</Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
