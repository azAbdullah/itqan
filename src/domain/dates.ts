/** Calendar day as YYYY-MM-DD; these strings compare correctly with < and >. */
export type Day = string;

const DAY_MS = 86_400_000;

function toUtc(day: Day): number {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(ms) ||
      new Date(ms).toISOString().slice(0, 10) !== day) {
    throw new Error(`Invalid day: ${day}`);
  }
  return ms;
}

export function addDays(day: Day, count: number): Day {
  return new Date(toUtc(day) + count * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: Day, to: Day): number {
  return (toUtc(to) - toUtc(from)) / DAY_MS;
}
