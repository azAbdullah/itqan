import { strategy } from './lib/swStrategy';

// Minimal types: the webworker library cannot be mixed with the DOM one.
interface ExtendableEvent extends Event { waitUntil(p: Promise<unknown>): void }
interface FetchEvent extends ExtendableEvent { request: Request; respondWith(r: Promise<Response>): void }
interface WorkerScope {
  location: Location;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', fn: (e: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', fn: (e: FetchEvent) => void): void;
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
}
const sw = self as unknown as WorkerScope;

// Both marks are replaced at build time.
const FILES = '__PRECACHE__' as unknown as string[];
const CACHE = 'hifz-__VERSION__';
const known: ReadonlySet<string> = new Set(FILES);

sw.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(FILES.map(async (f) => {
      const res = await fetch(f, { cache: 'reload', credentials: 'same-origin' });
      // A missing file may be answered with the page itself; a half-deployed set is not installed.
      const isPage = res.headers.get('content-type')?.includes('html') ?? false;
      if (!res.ok || res.redirected || isPage !== (f === '/')) throw new Error(`cannot cache ${f}`);
      await cache.put(f, res);
    }));
  })());
});

sw.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('hifz-') && name !== CACHE) await caches.delete(name);
  })());
});

sw.addEventListener('message', (e) => { if (e.data === 'update') void sw.skipWaiting(); });

sw.addEventListener('fetch', (e) => {
  const how = strategy(e.request.method, e.request.mode, new URL(e.request.url), sw.location.origin, known);
  if (how === 'bypass') return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (how === 'asset') return (await cache.match(e.request.url)) ?? fetch(e.request);
    // Network HTML is never stored: the offline page must match the precached files.
    try {
      const res = await fetch(e.request);
      if (res.status < 500) return res;
      return (await cache.match('/')) ?? res;
    } catch (error) {
      const page = await cache.match('/');
      if (page) return page;
      throw error;
    }
  })());
});
