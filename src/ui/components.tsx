import { createContext, type ButtonHTMLAttributes, type ComponentChildren } from 'preact';
import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks';
import type { LogVerdict } from '../shared/api';
import { dateTime } from './lib/format';
import type { AppStore, State } from './store';
import { VERDICT_NAME } from './lib/view';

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
  settings: 'M4 7h9M19 7h1M4 17h1M11 17h9M13 7a3 3 0 1 0 6 0 3 3 0 0 0-6 0zM5 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0z',
} as const;
export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>
);

const VERDICT_ICON: Record<LogVerdict, IconName> = { done: 'check', caught_up: 'redo', excused: 'shield', missed: 'cross', suspended: 'pause' };

export const Verdict = ({ verdict, cancelled }: { verdict: LogVerdict; cancelled?: boolean }) => (
  <span class={`verdict v-${verdict}`}>
    <Icon name={VERDICT_ICON[verdict] ?? 'dot'} />
    {VERDICT_NAME[verdict] ?? verdict}{cancelled ? ' (أُلغي بعذر)' : ''}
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
