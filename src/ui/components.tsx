import { createContext, type ButtonHTMLAttributes, type ComponentChildren } from 'preact';
import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks';
import type { LogVerdict } from '../shared/api';
import { dateTime } from './lib/format';
import type { AppStore, State } from './store';
import { LATE_EXCUSE_NAME, VERDICT_NAME } from './lib/view';

export const StoreContext = createContext<AppStore>(null as unknown as AppStore);

export function useApp(): { store: AppStore; s: State } {
  const store = useContext(StoreContext);
  const [s, setS] = useState(store.state);
  useEffect(() => {
    setS(store.state);
    return store.subscribe(() => setS(store.state));
  }, [store]);
  return { store, s };
}

const PATHS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  redo: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  shield: 'M12 3l7 3v5c0 4.6-2.9 8-7 10-4.1-2-7-5.4-7-10V6zM9 12l2 2 4-4',
  cross: 'M6 6l12 12M18 6L6 18',
  pause: 'M9 6v12M15 6v12',
  dot: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  warn: 'M12 4L2.5 20h19zM12 10v4M12 17.2v.1',
  offline: 'M3 3l18 18M8.5 15a5 5 0 0 1 7 0M5 11.5a10 10 0 0 1 5-2.7M14 8.8a10 10 0 0 1 5 2.7M12 18.5v.1',
  today: 'M12 7c-3-2-6-2.5-8.5-2v13c2.5-.5 5.5 0 8.5 2 3-2 6-2.5 8.5-2V5c-2.5-.5-5.5 0-8.5 2zM12 7v13',
  log: 'M8 6h12M8 12h12M8 18h12M4 6v.1M4 12v.1M4 18v.1',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  shuffle: 'M3 7h4l9 10h5M3 17h4l2.5-2.8M13.5 9.8L16 7h5M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  bell: 'M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M5 19l1.4-1.4M17.6 6.4L19 5',
  headphones: 'M4 16v-3a8 8 0 0 1 16 0v3M4 15h3v5H5.5A1.5 1.5 0 0 1 4 18.5zM20 15h-3v5h1.5a1.5 1.5 0 0 0 1.5-1.5z',
  bookmark: 'M7 4h10v16l-5-4-5 4z',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
  repeat: 'M5 12V9a2 2 0 0 1 2-2h11M15 4l3 3-3 3M19 12v3a2 2 0 0 1-2 2H6M9 20l-3-3 3-3',
  link: 'M10 8H8a4 4 0 0 0 0 8h2M14 8h2a4 4 0 0 1 0 8h-2M9 12h6',
  hourglass: 'M7 3h10M7 21h10M8 3v4l4 5-4 5v4M16 3v4l-4 5 4 5v4',
  info: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8v.1',
  chart: 'M6 20v-8M12 20V4M18 20v-5',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 20c1-4 4-5 8-5s7 1 8 5',
  back: 'M4 12h16M14 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M10 13l4 4M14 13l-4 4',
  layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
  settings: 'M4 7h9M19 7h1M4 17h1M11 17h9M13 7a3 3 0 1 0 6 0 3 3 0 0 0-6 0zM5 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0z',
} as const;
export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>
);

const VERDICT_ICON: Record<LogVerdict, IconName> = { done: 'check', caught_up: 'redo', excused: 'shield', missed: 'cross', suspended: 'pause' };

export const Verdict = ({ verdict, cancelled, late }: { verdict: LogVerdict; cancelled?: boolean; late?: boolean }) => (
  <span class={`verdict v-${late ? 'caught_up' : verdict}`}>
    <Icon name={late ? 'redo' : VERDICT_ICON[verdict] ?? 'dot'} />
    {late ? LATE_EXCUSE_NAME : VERDICT_NAME[verdict] ?? verdict}{cancelled ? ' (أُلغي بعذر)' : ''}
  </span>
);

export const Note = ({ tone, icon, children }: { tone: 'ok' | 'bad' | 'warn' | 'plain'; icon?: IconName; children: ComponentChildren }) => (
  <div class={`note n-${tone}`}>
    <Icon name={icon ?? (tone === 'ok' ? 'check' : tone === 'plain' ? 'dot' : 'warn')} />
    <div>{children}</div>
  </div>
);

/** Heading that takes focus when its screen opens, so screen readers start there. */
export function Title({ children, sub }: { children: ComponentChildren; sub?: ComponentChildren }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <header class="title"><h1 ref={ref} tabIndex={-1}>{children}</h1>{sub && <p>{sub}</p>}</header>;
}

export function Button({ kind = 'plain', busy, children, ...rest }:
  { kind?: 'main' | 'plain' | 'danger'; busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} class={`btn b-${kind}`} aria-busy={busy}>{busy ? 'جارٍ الإرسال إلى الخادم…' : children}</button>;
}

export function Dialog({ title, onClose, children, sheet }: { title: string; onClose: () => void; children: ComponentChildren; sheet?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => {
    const d = ref.current!;
    const back = document.activeElement;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);
  return (
    <dialog ref={ref} class={sheet ? 'sheet' : ''} aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div class="dialog-body"><h2 id={id}>{title}</h2>{children}</div>
    </dialog>
  );
}

export function Field({ label, error, hint, children }:
  { label: string; error?: string | undefined; hint?: string; children: (p: { id: string; 'aria-describedby': string | undefined; 'aria-invalid': boolean }) => ComponentChildren }) {
  const id = useId(), notes = useId();
  return (
    <div class="field">
      <label for={id}>{label}</label>
      {children({ id, 'aria-describedby': error || hint ? notes : undefined, 'aria-invalid': !!error })}
      <div id={notes}>{hint && <p class="hint">{hint}</p>}{error && <p class="error"><Icon name="warn" /> {error}</p>}</div>
    </div>
  );
}

export function Choices<T extends string | number>({ legend, value, options, onChange }:
  { legend: string; value: T; options: { value: T; label: string; hint?: string }[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset class="choices">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o.value} class="choice">
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span>{o.label}{o.hint && <small>{o.hint}</small>}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Connection, unclear attempts and the latest outcome, above every signed-in screen. */
export function Banners() {
  const { store, s } = useApp();
  return (
    <div class="banners">
      {s.me && !s.live && (
        <Note tone="warn" icon="offline">
          <strong>{s.online ? 'تعذّر الوصول إلى الخادم.' : 'أنت بلا اتصال.'} هذه نسخة محفوظة للعرض</strong>
          <p>آخر تحديث: {dateTime(s.savedAt)}. لا يمكن تسجيل ورد أو إتمام أو عذر الآن، ولن يُرسل شيء لاحقًا تلقائيًا.</p>
          <Button onClick={() => void store.refresh()} disabled={s.refreshing}>{s.refreshing ? 'جارٍ الاتصال…' : 'إعادة الاتصال'}</Button>
        </Note>
      )}
      {s.unclear && (
        <Note tone="bad">
          <strong>لم يصل رد واضح من الخادم.</strong>
          <p>{s.live ? 'حالة الخادم المعروضة لا تُظهر التسجيل. أعد المحاولة بالزر نفسه؛ لن يُسجّل مرتين.'
            : 'لا نعرف هل سُجّل طلبك أم لا. عند عودة الاتصال راجع الحالة ثم أعد المحاولة بالزر نفسه؛ لن يُسجّل مرتين.'}</p>
          {s.live && <Button kind="main" disabled={!store.canWrite} onClick={() => void store.write(s.unclear!)}>إعادة المحاولة</Button>}
        </Note>
      )}
      <div role="status">{s.notice && <Note tone={s.notice.tone}><p>{s.notice.text}</p></Note>}</div>
      {s.update && (
        <Note tone="plain"><p>يتوفر إصدار جديد من البرنامج.</p><Button onClick={s.update}>تحديث الآن</Button></Note>
      )}
      {s.me?.announcement && <Note tone="plain"><strong>إعلان من المشرف</strong><p class="prewrap">{s.me.announcement}</p></Note>}
    </div>
  );
}
