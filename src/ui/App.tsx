import { useEffect, useState } from 'preact/hooks';
import type { Me } from '../shared/api';
import { Banners, Dialog, Icon, useApp, type IconName } from './components';
import { chooseTheme, currentTheme } from './lib/theme';
import { userId } from './lib/storage';
import { screenFor, tabOf, type Tab } from './lib/view';
import { Failed, Loading, Revoked, SignIn, Suspended } from './screens/Account';
import { Admin } from './screens/Admin';
import { DayDetail, Log, useLog } from './screens/Log';
import { Excuses } from './screens/Excuses';
import { Amount, Settings } from './screens/Settings';
import { NameScreen } from './screens/Name';
import { Stats } from './screens/Stats';
import { Recordings } from './screens/Recorder';
import { Recitations } from './screens/Recitations';
import { Guide, GUIDE_KEY } from './screens/Guide';
import { NEWS_ID, NEWS_KEY, WhatsNew } from './screens/WhatsNew';
import { RoleChoice } from './screens/RoleChoice';
import { Setup } from './screens/Setup';
import { Student, Students } from './screens/Students';
import { Today } from './screens/Today';

const TABS: { tab: Tab; href: string; label: string; icon: IconName }[] = [
  { tab: 'amount', href: '#/amount', label: 'تغيير المقدار', icon: 'shuffle' },
  { tab: 'today', href: '#/', label: 'الرئيسية', icon: 'home' },
  { tab: 'log', href: '#/log', label: 'السجل', icon: 'log' },
  { tab: 'students', href: '#/students', label: 'طلابي', icon: 'user' },
];
/** A student sees no «طلابي»; a follower only sees nothing but it. */
const tabsFor = (me: Me | null) => TABS.filter((t) =>
  me?.role === 'supervisor' ? t.tab === 'students'
    : (t.tab !== 'amount' || me?.state === 'active') && (t.tab !== 'students' || me?.role === 'both'));

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash;
}

const HEADING: Partial<Record<string, string>> = {
  today: 'الرئيسية', log: 'السجل', day: 'السجل', settings: 'الإعدادات', students: 'طلابي', student: 'طلابي', admin: 'الأدمن', amount: 'تغيير المقدار', excuses: 'أعذار وأيام التوقف',
};

function TopBar({ name, inner }: { name: string; inner: boolean }) {
  const { store, s } = useApp();
  const [theme, setTheme] = useState(currentTheme(store.deps.local));
  const [news, setNews] = useState(false);
  const other = theme === 'dark' ? 'light' : 'dark';
  return (
    <div class="topbar">
      {inner ? <a class="round" href="#/" aria-label="رجوع إلى الرئيسية"><Icon name="back" /></a>
        : <button type="button" class="round" aria-label={other === 'dark' ? 'الوضع الليلي' : 'الوضع النهاري'}
            onClick={() => { chooseTheme(store.deps.local, other); setTheme(other); }}><Icon name={other === 'dark' ? 'moon' : 'sun'} /></button>}
      <span class="topbar-title" aria-hidden="true">{HEADING[name] ?? 'إتقان'}</span>
      <button type="button" class={`round ${s.me?.announcement ? 'has-news' : ''}`} aria-label={s.me?.announcement ? 'إعلان من المشرف' : 'لا إعلانات'} onClick={() => setNews(true)}><Icon name="bell" /></button>
      {news && <Dialog title="الإعلانات" onClose={() => setNews(false)} sheet><p class="prewrap">{s.me?.announcement ?? 'لا توجد إعلانات.'}</p></Dialog>}
    </div>
  );
}

function More({ onClose }: { onClose: () => void }) {
  const { store, s } = useApp();
  const me = s.me!;
  const dark = currentTheme(store.deps.local) === 'dark';
  return (
    <Dialog title="المزيد" onClose={onClose} sheet>
      <div class="who"><span class="disc"><Icon name="user" /></span><span><strong>{me.name}</strong><bdi dir="ltr" class="hint">{me.email}</bdi></span></div>
      <div class="tiles">
        <a class="tile" href="#/settings" onClick={onClose}><span class="disc"><Icon name="gear" /></span>الإعدادات</a>
        <a class="tile" href="#/recordings" onClick={onClose}><span class="disc"><Icon name="mic" /></span>تسجيلاتي</a>
        <a class="tile" href="#/recitations" onClick={onClose}><span class="disc"><Icon name="headphones" /></span>التلاوات</a>
        <a class="tile" href="#/guide" onClick={onClose}><span class="disc"><Icon name="info" /></span>كيف يعمل إتقان</a>
        {me.state === 'active' && <a class="tile" href="#/excuses" onClick={onClose}><span class="disc"><Icon name="calendar" /></span>الأعذار</a>}
        <button type="button" class="tile" onClick={() => { chooseTheme(store.deps.local, dark ? 'light' : 'dark'); onClose(); }}><span class="disc"><Icon name={dark ? 'sun' : 'moon'} /></span>{dark ? 'الوضع النهاري' : 'الوضع الليلي'}</button>
        {me.isAdmin && <a class="tile" href="#/admin" onClick={onClose}><span class="disc"><Icon name="shield" /></span>الأدمن</a>}
      </div>
      <a class="btn b-danger" href="#/settings" onClick={onClose}>تسجيل الخروج</a>
    </Dialog>
  );
}

export function App() {
  const { store, s } = useApp();
  const hash = useHash();
  const [more, setMore] = useState(false);
  const me = s.me;
  const [guideSeen, setGuideSeen] = useState(() => { try { return store.deps.local.getItem(GUIDE_KEY) !== null; } catch { return true; } });
  const [newsSeen, setNewsSeen] = useState(() => { try { return store.deps.local.getItem(NEWS_KEY) === NEWS_ID; } catch { return true; } });
  const screen = screenFor(s.phase, me, hash, guideSeen, newsSeen);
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
      case 'name': return <NameScreen />;
      case 'setup': return <Setup key={userId(me!)} />;
      case 'today': return <Today key={`${userId(me!)}:${me!.today!.day}`} me={me!} today={me!.today!} />;
      case 'log': return <Log log={log} />;
      case 'day': return <DayDetail key={screen.day} log={log} day={screen.day} />;
      case 'admin': return <Admin me={me!} />;
      case 'amount': return <Amount me={me!} />;
      case 'excuses': return <Excuses me={me!} />;
      case 'stats': return <Stats me={me!} />;
      case 'recordings': return <Recordings />;
      case 'recitations': return <Recitations />;
      case 'role': return <RoleChoice me={me!} />;
      case 'news': return <WhatsNew onDone={() => setNewsSeen(true)} />;
      case 'guide': return <Guide first={hash !== '#/guide'} onDone={() => { setGuideSeen(true); setNewsSeen(true); }} />;
      case 'settings': return <Settings me={me!} />;
      case 'students': return <Students />;
      case 'student': return <Student key={screen.id} id={screen.id} />;
      case 'revoked': return <Revoked me={me!} />;
      default: return <Suspended me={me!} />;
    }
  };
  return (
    <>
      {tab && <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>تخطَّ إلى المحتوى</a>}
      {tab && <TopBar key={screen.name} name={screen.name} inner={['settings', 'admin', 'excuses', 'day', 'student'].includes(screen.name)} />}
      <main id="main" tabIndex={-1} class={tab ? 'with-nav' : ''}>
        {me && <Banners />}
        <div class="screen" key={screen.name === 'day' ? `day:${screen.day}` : screen.name}>{body()}</div>
      </main>
      {tab && (
        <nav class="tabs" aria-label="الأقسام">
          {tabsFor(me).map((t) => <a key={t.tab} href={t.href} aria-current={t.tab === tab ? 'page' : undefined}><Icon name={t.icon} /><span>{t.label}</span></a>)}
          <button type="button" aria-current={tab === 'more' ? 'page' : undefined} aria-haspopup="dialog" onClick={() => setMore(true)}><Icon name="grid" /><span>المزيد</span></button>
        </nav>
      )}
      {more && me && <More onClose={() => setMore(false)} />}
    </>
  );
}
