import { PREFIX, type KV } from './storage';

/**
 * One slot: pressing the same button again after an unclear failure reuses its key, while
 * any other intention replaces it. A key older than the limit is a new intention.
 */
const KEY = `${PREFIX}intention`;
const LIFE_MS = 10 * 60_000;

interface Slot { id: string; key: string; at: number }

export const intentionId = (user: string, method: string, path: string, body: unknown): string =>
  JSON.stringify([user, method, path, body ?? null]);

export class Intentions {
  constructor(private store: KV, private now: () => number, private uuid: () => string) {}
  private memory: Slot | null = null;

  take(id: string): { key: string; retry: boolean } {
    const slot = this.read();
    if (slot && slot.id === id && this.now() - slot.at >= 0 && this.now() - slot.at < LIFE_MS) return { key: slot.key, retry: true };
    const next = { id, key: this.uuid(), at: this.now() };
    this.memory = next;
    try { this.store.setItem(KEY, JSON.stringify(next)); } catch { /* Memory is enough until a reload. */ }
    return { key: next.key, retry: false };
  }

  clear(): void {
    this.memory = null;
    this.store.removeItem(KEY);
  }

  private read(): Slot | null {
    if (this.memory) return this.memory;
    try {
      const s = JSON.parse(this.store.getItem(KEY) ?? 'null') as Slot | null;
      return s && typeof s.id === 'string' && typeof s.key === 'string' && typeof s.at === 'number' ? s : null;
    } catch {
      return null;
    }
  }
}
