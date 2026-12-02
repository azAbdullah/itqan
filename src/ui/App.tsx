import { useEffect, useState } from 'preact/hooks';
import { Banners, Icon, useApp, type IconName } from './components';
import { userId } from './lib/storage';
import { screenFor, tabOf, type Tab } from './lib/view';
import { Failed, Loading, Revoked, SignIn, Suspended } from './screens/Account';
import { Admin } from './screens/Admin';
import { DayDetail, Log, useLog } from './screens/Log';
import { Settings } from './screens/Settings';
import { Setup } from './screens/Setup';
import { Today } from './screens/Today';

const TABS: { tab: Tab; href: string; label: string; icon: IconName }[] = [
  { tab: 'today', href: '#/', label: 'اليوم', icon: 'today' },
  { tab: 'log', href: '#/log', label: 'السجل', icon: 'log' },
  { tab: 'settings', href: '#/settings', label: 'الإعدادات', icon: 'settings' },
];

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function App() {
  const { store, s } = useApp();
  const hash = useHash();
  const me = s.me;
  const screen = screenFor(s.phase, me, hash);
  const tab = tabOf(screen);
  // A newly closed day makes the loaded log out of date.
  const log = useLog(me ? userId(me) : '', `${me?.today?.day}:${me?.today?.verdict}:${me?.state}`);
  // Outcome messages belong to the screen they happened on.
  useEffect(() => { scrollTo(0, 0); if (s.notice && s.phase === 'ready') store.set({ notice: null }); }, [hash]);

  const body = () => {
    if (screen.name === 'loading' || (!me && screen.name !== 'signin' && screen.name !== 'error')) return <Loading />;
    switch (screen.name) {
      case 'signin': return <SignIn />;
      case 'error': return <Failed />;
      case 'setup': return <Setup key={userId(me!)} />;
      case 'today': return <Today key={`${userId(me!)}:${me!.today!.day}`} me={me!} today={me!.today!} />;
      case 'log': return <Log log={log} />;
      case 'day': return <DayDetail key={screen.day} log={log} day={screen.day} />;
      case 'admin': return <Admin me={me!} />;
      case 'settings': return <Settings me={me!} />;
      case 'revoked': return <Revoked me={me!} />;
      default: return <Suspended me={me!} />;
    }
  };
  return (
    <>
      {tab && <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>تخطَّ إلى المحتوى</a>}
      <main id="main" tabIndex={-1} class={tab ? 'with-nav' : ''}>
        {me && <Banners />}
        {body()}
      </main>
      {tab && (
        <nav class="tabs" aria-label="الأقسام">
          {[...TABS, ...(me?.isAdmin ? [{ tab: 'admin' as const, href: '#/admin', label: 'الأدمن', icon: 'shield' as const }] : [])].map((t) => <a key={t.tab} href={t.href} aria-current={t.tab === tab ? 'page' : undefined}><Icon name={t.icon} />{t.label}</a>)}
        </nav>
      )}
    </>
  );
}
