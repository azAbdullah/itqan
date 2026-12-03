import type { KV } from './storage';

/** Not personal, so it is outside the prefix that signing out clears. */
const KEY = 'itqan-theme';
export type Theme = 'light' | 'dark';

export const chosenTheme = (store: KV): Theme | null => {
  const v = store.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : null;
};
export const currentTheme = (store: KV): Theme =>
  chosenTheme(store) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

/** Without a choice the device decides, through the style sheet. */
export function applyTheme(store: KV): void {
  const theme = chosenTheme(store);
  if (theme) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
  const color = currentTheme(store) === 'dark' ? '#0c1713' : '#f7f5e8';
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute('content', color);
}
export function chooseTheme(store: KV, theme: Theme): void {
  try { store.setItem(KEY, theme); } catch { /* the choice lasts until a reload */ }
  applyTheme(store);
  document.documentElement.dataset.theme = theme;
}
