import { render } from 'preact';
import { App } from './App';
import { StoreContext } from './components';
import type { Fetch } from './lib/http';
import { browserStore, isMe, ME_KEY, userId } from './lib/storage';
import { AppStore } from './store';
import { applyTheme } from './lib/theme';
import './fonts.css';
import './styles.css';

async function start(): Promise<void> {
  let fetcher: Fetch = (url, init) => fetch(url, init);
  let isOnline = () => navigator.onLine;
  let mocked = false;
  if (import.meta.env.DEV) {
    const mock = (await import('./dev/mock')).mockFromUrl(location.search);
    if (mock) { fetcher = mock.fetch; isOnline = mock.isOnline; mocked = true; }
  }
  const local = browserStore(() => localStorage), session = browserStore(() => sessionStorage);
  applyTheme(local.store);
  const store = new AppStore({
    fetch: fetcher, local: local.store, session: session.store,
    now: () => Date.now(), uuid: () => crypto.randomUUID(), isOnline,
  });
  addEventListener('online', () => store.setOnline(isOnline()));
  addEventListener('offline', () => store.setOnline(isOnline()));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void store.refreshIfOld(); });
  // A page restored by the back button may belong to an ended session.
  addEventListener('pageshow', (e) => { if (e.persisted) void store.boot(); });
  addEventListener('storage', (e) => {
    if (e.key !== ME_KEY && e.key !== null) return;
    let other: unknown = null;
    try { other = (JSON.parse(e.newValue ?? 'null') as { me?: unknown } | null)?.me; } catch { /* treated as removed */ }
    const mine = store.state.me;
    // Another tab signed out, or someone else signed in there.
    if (mine && (!isMe(other) || userId(other) !== userId(mine))) void store.boot();
  });
  render(<StoreContext.Provider value={store}><App /></StoreContext.Provider>, document.getElementById('app')!);
  await store.boot();
  if (import.meta.env.PROD && !mocked && 'serviceWorker' in navigator) void watchUpdates(store);
}

async function watchUpdates(store: AppStore): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    let accepted = false;
    const offer = () => {
      const waiting = reg.waiting;
      // Without a controller this is the first install, not an update.
      if (waiting && navigator.serviceWorker.controller) {
        store.set({ update: () => { accepted = true; waiting.postMessage('update'); } });
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (accepted) location.reload(); });
    reg.addEventListener('updatefound', () => {
      reg.installing?.addEventListener('statechange', offer);
    });
    offer();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  } catch { /* The program works without it, only not offline. */ }
}

void start();
