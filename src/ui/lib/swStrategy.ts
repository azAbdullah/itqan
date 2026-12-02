export type Strategy = 'bypass' | 'shell' | 'asset';

/** Only our own page and precached files are touched; /api and /auth always go straight to the network. */
export function strategy(method: string, mode: string, url: URL, origin: string, precached: ReadonlySet<string>): Strategy {
  if (method !== 'GET' || url.origin !== origin) return 'bypass';
  if (/^\/(api|auth|admin)(\/|$)/.test(url.pathname)) return 'bypass';
  if (mode === 'navigate') return url.pathname === '/' ? 'shell' : 'bypass';
  return url.search === '' && url.pathname !== '/' && precached.has(url.pathname) ? 'asset' : 'bypass';
}
