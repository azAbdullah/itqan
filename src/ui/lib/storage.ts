import type { Me } from '../../shared/api';

export type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export const PREFIX = 'hifz:';
export const ME_KEY = `${PREFIX}me`;
export const DRAFT_PREFIX = `${PREFIX}draft:`;

export const userId = (me: Pick<Me, 'email'>): string => me.email.trim().toLowerCase();

/** Used when the browser blocks storage; forgotten when the page closes. */
export function memoryStore(): KV {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

export function browserStore(pick: () => Storage): { store: KV; lasting: boolean } {
  try {
    const store = pick();
    store.setItem(`${PREFIX}probe`, '1');
    store.removeItem(`${PREFIX}probe`);
    return { store, lasting: true };
  } catch {
    return { store: memoryStore(), lasting: false };
  }
}

export function keysWith(store: KV, prefix: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(prefix)) keys.push(k);
  }
  return keys;
}

export function clearAll(store: KV): void {
  for (const k of keysWith(store, PREFIX)) store.removeItem(k);
}

export interface Saved { me: Me; savedAt: number; offset: number }

export function isMe(value: unknown): value is Me {
  const m = value as Partial<Me> | null;
  return typeof m === 'object' && m !== null && typeof m.email === 'string' && m.email !== '' &&
    typeof m.serverNow === 'number' && typeof m.state === 'string' && Array.isArray(m.misses);
}

/** The write token is never stored, so a saved copy can only be read. */
export function saveMe(store: KV, saved: Saved): void {
  try {
    store.setItem(ME_KEY, JSON.stringify({ ...saved, me: { ...saved.me, csrf: '' } }));
  } catch {
    // An older copy must not outlive a newer one that could not be stored.
    store.removeItem(ME_KEY);
  }
}

export function loadMe(store: KV): Saved | null {
  try {
    const saved = JSON.parse(store.getItem(ME_KEY) ?? 'null') as Saved | null;
    return saved && isMe(saved.me) && typeof saved.savedAt === 'number' && typeof saved.offset === 'number' ? saved : null;
  } catch {
    return null;
  }
}
