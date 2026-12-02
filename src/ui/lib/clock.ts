import type { Today } from '../../shared/api';

/** Server minus device clock, taken at the middle of the request. Display only. */
export const clockOffset = (serverNow: number, sentAt: number, receivedAt: number): number =>
  Math.round(serverNow - (sentAt + receivedAt) / 2);

export const deadline = (t: Pick<Today, 'isGrace' | 'fajr' | 'dhuhr'>): number => (t.isGrace ? t.dhuhr : t.fajr);

/** Delay before asking again when the server has not moved past a boundary yet. */
export const boundaryDelay = (attempt: number): number => ([2, 5, 15, 30][attempt] ?? 60) * 1000;
