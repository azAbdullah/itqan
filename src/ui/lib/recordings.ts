/**
 * Recitation recordings, kept on this device only (IndexedDB). Nothing here is ever sent.
 * They stay until the user deletes them; clearing the browser's data removes them too.
 */
export interface Recording { id: string; day: string; page: number; at: number; ms: number; type: string; blob: Blob }
export type RecordingInfo = Omit<Recording, 'blob'> & { size: number };

const DB = 'itqan-recordings', STORE = 'recordings';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: 'id' });
      s.createIndex('day', 'day');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode), req = act(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(req.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}

/** The id sorts by day, then page, then time, so a plain listing is already in order. */
export const recordingId = (day: string, page: number, at: number): string =>
  `${day}:${String(page).padStart(3, '0')}:${String(at).padStart(15, '0')}`;

export const info = ({ blob, ...r }: Recording): RecordingInfo => ({ ...r, size: blob.size });

export async function saveRecording(r: Omit<Recording, 'id'>): Promise<Recording> {
  const full = { ...r, id: recordingId(r.day, r.page, r.at) };
  await run('readwrite', (s) => s.put(full));
  // A request, not a promise: the browser may still clear the data when space runs out.
  void navigator.storage?.persist?.().catch(() => undefined);
  return full;
}

export const allRecordings = (): Promise<Recording[]> => run('readonly', (s) => s.getAll() as IDBRequest<Recording[]>);

export async function recordingsOf(day: string, page: number): Promise<Recording[]> {
  return (await run('readonly', (s) => s.index('day').getAll(day) as IDBRequest<Recording[]>))
    .filter((r) => r.page === page).sort((a, b) => a.at - b.at);
}

export const removeRecording = (id: string): Promise<undefined> => run('readwrite', (s) => s.delete(id));
export const clearRecordings = (): Promise<undefined> => run('readwrite', (s) => s.clear());

/** Groups recordings by day, newest day first, and adds up their size. */
export function byDay(list: RecordingInfo[]): { days: [string, RecordingInfo[]][]; bytes: number } {
  const days = new Map<string, RecordingInfo[]>();
  let bytes = 0;
  for (const r of [...list].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    days.set(r.day, [...(days.get(r.day) ?? []), r]);
    bytes += r.size;
  }
  return { days: [...days].reverse(), bytes };
}

/** The first type this browser can record: Opus in WebM, else MP4 (Safari). */
export function recordType(supported: (t: string) => boolean): string | null {
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(supported) ?? null;
}

export const RATES = [1, 1.25, 1.5, 2] as const;
const RATE_KEY = 'itqan-rate';
export function savedRate(store: Pick<Storage, 'getItem'>): number {
  const r = Number(store.getItem(RATE_KEY));
  return (RATES as readonly number[]).includes(r) ? r : 1;
}
export const keepRate = (store: Pick<Storage, 'setItem'>, rate: number): void => { try { store.setItem(RATE_KEY, String(rate)); } catch { /* only this visit */ } };

export const sizeText = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} ك.ب` : `${(bytes / 1024 / 1024).toFixed(1)} م.ب`;
