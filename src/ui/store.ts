import type { Day } from '../domain/dates';
import type { WirdKind } from '../domain/verdict';
import type { Config, ExcuseKind, HifzKind, HifzOn, HifzTarget, RabtOption, ReviewDays, StrongRabt, LogVerdict, Me, PriorRange } from '../shared/api';
import { clockOffset } from './lib/clock';
import { carryHifz, pruneDrafts } from './lib/drafts';
import { call, message, type Fetch } from './lib/http';
import { Intentions, intentionId } from './lib/intentions';
import { parseLog } from './lib/log';
import { clearAll, isMe, loadMe, ME_KEY, saveMe, userId, type KV } from './lib/storage';
import type { Focus } from '../domain/quran';
import type { Phase } from './lib/view';

export type Write =
  | { type: 'setup'; config: Config; prior: PriorRange[] }
  | { type: 'config'; config: Config }
  | { type: 'done'; day: Day; wird: WirdKind; extra?: number }
  | { type: 'reading'; daily: number; min: number }
  | { type: 'readingExcuse'; day: Day; reason: string }
  | { type: 'readingExtra'; day: Day; extra: number }
  | { type: 'excuse'; day: Day; reason: string }
  | { type: 'complete'; day: Day }
  | { type: 'finish'; day: Day; hifz: boolean; target: HifzTarget | HifzKind[] | null; hifzOn?: HifzOn; times?: Partial<Record<WirdKind, number>> }
  | { type: 'excuses'; from: Day; to: Day; kind: ExcuseKind; details: string }
  | { type: 'endExcuse'; id: string }
  | { type: 'undo'; day: Day }
  | { type: 'focus'; focus: Focus | null }
  | { type: 'rest' }
  | { type: 'pledge'; version: number }
  | { type: 'name'; name: string }
  | { type: 'rabt'; rabtDays: RabtOption; strongRabt: RabtOption; split: boolean }
  | { type: 'strongRabt'; days: StrongRabt }
  | { type: 'reviewDays'; days: ReviewDays };

export interface Notice { tone: 'ok' | 'bad' | 'warn'; text: string }

export interface State {
  phase: Phase;
  me: Me | null;
  /** True only while `me` is the server's latest answer; false is a saved copy. */
  live: boolean;
  savedAt: number;
  offset: number;
  busy: Write['type'] | 'signout' | null;
  busyWird: WirdKind | null;
  refreshing: boolean;
  notice: Notice | null;
  /** An attempt whose outcome is unknown. */
  unclear: Write | null;
  /** A day closed here. The verdict is null until the server states it. */
  result: { day: Day; verdict: LogVerdict | null; late?: boolean } | null;
  online: boolean;
  update: (() => void) | null;
}

export interface Deps {
  fetch: Fetch; local: KV; session: KV; now: () => number; uuid: () => string; isOnline: () => boolean;
}

function requestOf(w: Write): { method: string; path: string; body: unknown } {
  const post = (path: string, body: unknown) => ({ method: 'POST', path, body });
  switch (w.type) {
    case 'setup': return post('/api/setup', { config: w.config, prior: w.prior });
    case 'config': return post('/api/config', w.config);
    case 'done': return post('/api/done', { day: w.day, wird: w.wird, ...(w.extra ? { extra: w.extra } : {}) });
    case 'reading': return post('/api/reading', { daily: w.daily, min: w.min });
    case 'readingExcuse': return post('/api/reading-excuse', { day: w.day, reason: w.reason });
    case 'readingExtra': return post('/api/reading-extra', { day: w.day, extra: w.extra });
    case 'excuse': return post('/api/excuse', { day: w.day, reason: w.reason });
    case 'complete': return post('/api/complete', { day: w.day });
    case 'finish': return post('/api/finish', {
      day: w.day, hifz: w.hifz, target: w.target, ...(w.hifzOn ? { hifzOn: w.hifzOn } : {}),
      ...(w.times && Object.keys(w.times).length ? { times: w.times } : {}),
    });
    case 'excuses': return post('/api/excuses', { from: w.from, to: w.to, kind: w.kind, details: w.details });
    case 'undo': return post('/api/undo', { day: w.day });
    case 'endExcuse': return post('/api/excuses/end', { id: w.id });
    case 'focus': return post('/api/focus', { focus: w.focus });
    case 'rest': return post('/api/rest', { extend: true });
    case 'pledge': return post('/api/pledge', { version: w.version });
    case 'name': return post('/api/name', { name: w.name });
    case 'rabt': return post('/api/rabt', { rabtDays: w.rabtDays, strongRabt: w.strongRabt, split: w.split });
    case 'strongRabt': return post('/api/strong-rabt', { days: w.days });
    case 'reviewDays': return post('/api/review-days', { days: w.days });
  }
}

const closes = (w: Write): w is Extract<Write, { type: 'complete' | 'finish' }> => w.type === 'complete' || w.type === 'finish';

const closedVerdict = (v: string | undefined): LogVerdict | null =>
  v === 'done' || v === 'caught_up' || v === 'excused' ? v : null;

/** Whether the server's own data proves that the write took effect. */
export function isRecorded(w: Write, me: Me): boolean {
  const t = me.today;
  switch (w.type) {
    case 'setup': return me.state !== 'setup';
    case 'config': return me.config !== null && (Object.keys(w.config) as (keyof Config)[]).every((k) => JSON.stringify(w.config[k]) === JSON.stringify(me.config![k]));
    case 'done': return t?.day === w.day && t.doneAt[w.wird] !== undefined;
    case 'excuse': return t?.day === w.day && t.excuseAt !== null;
    case 'reading': return me.reading?.daily === w.daily && me.reading.min === w.min;
    case 'readingExcuse': return t?.day === w.day && t.readingExcuseAt !== null;
    case 'readingExtra': return t?.day === w.day && (t.readingExtra ?? 0) >= w.extra;
    case 'excuses': return (me.excuses ?? []).some((e) => e.from === w.from && e.to === w.to && e.kind === w.kind && e.details === w.details && e.endedAt === null);
    case 'undo': return t?.day === w.day && (t.verdict === 'open' || t.verdict === 'grace');
    case 'endExcuse': return w.id === 'today' ? t?.excuseAt === null : !(me.excuses ?? []).some((e) => e.id === w.id && e.endedAt === null);
    case 'finish':
    case 'complete': return t?.day === w.day && closedVerdict(t.verdict) !== null;
    case 'focus': return JSON.stringify(me.focus.next ? me.focus.next.focus : me.focus.current) === JSON.stringify(w.focus);
    case 'rest': return me.rest !== null && !me.rest.canExtend;
    case 'pledge': return me.state === 'awaiting_approval' || me.state === 'active';
    case 'name': return me.name === w.name;
    case 'rabt': return me.rabtDays === w.rabtDays && me.splitRabt === w.split && (!w.split || me.strongRabt === w.strongRabt);
    case 'strongRabt': return me.strongRabt === w.days;
    case 'reviewDays': return me.reviewDays === w.days;
  }
}

const SAVED: Partial<Record<Write['type'], string>> = {
  setup: 'حُفظت إعداداتك.',
  name: 'حُفظ اسمك.',
  reviewDays: 'حُفظت أيام دورة المراجعة، وتسري من الدورة القادمة.',
  rabt: 'حُفظت مدة الربط، وتسري من دورة المراجعة التالية.',
  strongRabt: 'حُفظت مدة ربط الحفظ القديم القوي، وتسري على كل صفحاته من الدورة التالية.',
  config: 'حُفظت الإعدادات على الخادم، وتسري من يوم البرنامج التالي.',
  done: 'سجّل الخادم الورد.',
  reading: 'حُفظ ورد القراءة.',
  readingExcuse: 'سُجّل عذر القراءة.',
  readingExtra: 'حُفظت الزيادة.',
  excuse: 'سُجّل العذر عن الحفظ. أكمل بقية أورادك ثم اضغط «إتمام».',
  excuses: 'سُجّل العذر عن الحفظ. بقية الأوراد و«إتمام» مطلوبة كل يوم.',
  endExcuse: 'أُنهي العذر، وعاد ورد الحفظ.',
  undo: 'أُلغي الإتمام، وعاد اليوم مفتوحًا. أعد «تأكيد إتمام البرنامج» في مهلته.',
  focus: 'حفظ الخادم اختيارك، ويسري من ورد اليوم التالي.',
  rest: 'مُدّدت الفترة سبعة أيام.',
  pledge: 'وصل تعهدك إلى الخادم.',
};

export class AppStore {
  state: State = {
    phase: 'loading', me: null, live: false, savedAt: 0, offset: 0, busy: null, busyWird: null, refreshing: false,
    notice: null, unclear: null, result: null, online: true, update: null,
  };
  private listeners = new Set<() => void>();
  private intentions: Intentions;
  /** Answers belonging to an earlier epoch are out of date and dropped. */
  private epoch = 0;
  private lastRefresh = 0;

  constructor(readonly deps: Deps) {
    this.intentions = new Intentions(deps.session, deps.now, deps.uuid);
    this.state.online = deps.isOnline();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of [...this.listeners]) fn();
  }

  get canWrite(): boolean {
    const s = this.state;
    return s.phase === 'ready' && s.live && s.online && s.busy === null;
  }

  /** Forgets what is on screen first, so one person's data is never shown to another. */
  async boot(): Promise<void> {
    this.epoch++;
    this.set({ phase: 'loading', me: null, live: false, unclear: null, result: null, busy: null, busyWird: null, refreshing: false });
    await this.refresh();
  }

  /** At most one refresh runs at a time, and none while a write is in flight. */
  async refresh(): Promise<void> {
    if (this.state.refreshing || this.state.busy || this.state.phase === 'signin') return;
    const epoch = this.epoch, sentAt = this.deps.now();
    this.lastRefresh = sentAt;
    if (!this.deps.isOnline()) { this.showSaved(); return; }
    this.set({ refreshing: true });
    const reply = await call(this.deps.fetch, { method: 'GET', path: '/api/me', timeoutMs: 10_000 });
    if (epoch !== this.epoch) return;
    this.set({ refreshing: false });
    if (reply.kind === 'ok' && isMe(reply.data)) {
      this.accept(reply.data, clockOffset(reply.data.serverNow, sentAt, this.deps.now()));
    } else if (reply.kind === 'refused' && (reply.code === 'unauthenticated' || reply.code === 'not_invited')) {
      this.leave(reply.code === 'not_invited' ? { tone: 'bad', text: message('not_invited') }
        : this.state.me ? { tone: 'warn', text: message('unauthenticated') } : this.state.notice);
    } else {
      this.showSaved();
    }
  }

  async refreshIfOld(ms = 30_000): Promise<void> {
    if (!this.state.live || this.deps.now() - this.lastRefresh > ms) await this.refresh();
  }

  async write(w: Write): Promise<boolean> {
    const me = this.state.me;
    if (!me || this.state.busy) return false;
    if (!this.deps.isOnline() || !this.canWrite) {
      this.set({ notice: { tone: 'bad', text: 'لا اتصال بالخادم. لم يُرسل شيء ولن يُرسل لاحقًا تلقائيًا.' } });
      return false;
    }
    const { method, path, body } = requestOf(w);
    const { key, retry } = this.intentions.take(intentionId(userId(me), method, path, body));
    const epoch = ++this.epoch;
    this.set({ busy: w.type, busyWird: w.type === 'done' ? w.wird : null, refreshing: false, notice: null, unclear: null });
    const reply = await call(this.deps.fetch, {
      method, path, body, headers: { 'X-CSRF-Token': me.csrf, 'Idempotency-Key': key },
    });
    if (epoch !== this.epoch) return false;
    this.epoch++;
    this.set({ busy: null, busyWird: null });

    if (reply.kind === 'ok' && isMe(reply.data)) {
      this.intentions.clear();
      this.accept(reply.data);
      this.set({ notice: SAVED[w.type] ? { tone: 'ok', text: SAVED[w.type]! } : null });
      // A retry is answered with the first response, which may be old by now.
      if (retry) await this.refresh();
      if (closes(w)) await this.closed(w.day);
      if (w.type === 'undo') this.set({ result: null });
      return true;
    }
    if (reply.kind === 'refused') {
      this.intentions.clear();
      if (reply.code === 'unauthenticated') {
        this.leave({ tone: 'warn', text: message('unauthenticated') });
        return false;
      }
      this.set({ notice: { tone: 'bad', text: w.type === 'config' && reply.code === 'conflict'
        ? 'لم تُحفظ الإعدادات. المدينة تُغيّر مرة كل سبعة أيام.' : message(reply.code) } });
      await this.refresh();
      return false;
    }

    this.set({ unclear: w });
    await this.refresh();
    const now = this.state.me;
    if (!now || !this.state.live) return false;
    if (isRecorded(w, now)) {
      this.intentions.clear();
      this.set({ unclear: null, notice: { tone: 'ok', text: 'تأكد من الخادم أن طلبك مُسجّل.' } });
      if (closes(w)) await this.closed(w.day);
      return true;
    }
    if (closes(w) && now.today?.day !== w.day) {
      // The day is over either way; only the log can say how it ended.
      this.intentions.clear();
      this.set({ unclear: null });
      await this.closed(w.day);
    }
    return false;
  }

  async signOut(): Promise<void> {
    const me = this.state.me;
    if (this.state.busy) return;
    if (!me || !this.state.live || !this.deps.isOnline()) {
      this.leave({ tone: 'warn', text: 'مُسحت بياناتك من هذا الجهاز، لكن جلستك على الخادم ما زالت قائمة. عند توفر الشبكة ادخل ثم سجّل الخروج لإنهائها.' }, true);
      return;
    }
    const epoch = ++this.epoch;
    this.set({ busy: 'signout', refreshing: false });
    const ended = await this.logout(me);
    if (epoch !== this.epoch) return;
    this.leave(ended ? { tone: 'ok', text: 'سُجّل خروجك ومُسحت بياناتك من هذا الجهاز.' }
      : { tone: 'warn', text: 'مُسحت بياناتك من هذا الجهاز، لكن الخادم لم يؤكد إنهاء الجلسة. ادخل مرة أخرى ثم سجّل الخروج.' }, true);
  }

  /** Before signing in: whoever comes next starts from an empty device copy. */
  forgetSaved(): void { this.deps.local.removeItem(ME_KEY); }

  setOnline(online: boolean): void {
    this.set(online ? { online } : { online, live: false });
    if (online) void this.refresh();
  }

  private async logout(me: Me): Promise<boolean> {
    // The server may answer with a redirect, which fetch reports as opaque.
    let redirected = false;
    const reply = await call(async (url, init) => {
      const res = await this.deps.fetch(url, init);
      redirected = res.type === 'opaqueredirect';
      return res;
    }, { method: 'POST', path: '/auth/logout', headers: { 'X-CSRF-Token': me.csrf, 'Idempotency-Key': this.deps.uuid() } });
    return redirected || reply.kind === 'ok' || (reply.kind === 'refused' && reply.code === 'unauthenticated');
  }

  /** States how the day ended, from the server's reply or its log, never by guessing. */
  private async closed(day: Day): Promise<void> {
    const t = this.state.me?.today;
    const verdict = t?.day === day ? closedVerdict(t.verdict) : null;
    this.set({ result: { day, verdict, late: verdict === 'excused' && !!t?.isGrace } });
    if (verdict) return;
    const epoch = this.epoch;
    const reply = await call(this.deps.fetch, { method: 'GET', path: '/api/log' });
    if (epoch !== this.epoch || reply.kind !== 'ok') return;
    const found = parseLog(reply.data)?.days.find((d) => d.day === day);
    if (found) this.set({ result: { day, verdict: found.verdict, late: found.lateExcuse } });
  }

  private accept(me: Me, offset = this.state.offset): void {
    const before = this.state.me;
    const switched = before !== null && userId(before) !== userId(me);
    if (switched) this.intentions.clear();
    const savedAt = this.deps.now();
    saveMe(this.deps.local, { me, savedAt, offset });
    if (me.today) carryHifz(this.deps.local, userId(me), me.today);
    if (me.today) pruneDrafts(this.deps.local, userId(me), me.today.day);
    this.set({ phase: 'ready', me, live: true, savedAt, offset, ...(switched ? { unclear: null, result: null, notice: null } : {}) });
  }

  private showSaved(): void {
    if (this.state.me) { this.set({ live: false }); return; }
    const saved = loadMe(this.deps.local);
    this.set(saved ? { phase: 'ready', me: saved.me, savedAt: saved.savedAt, offset: saved.offset, live: false } : { phase: 'error' });
  }

  private leave(notice: Notice | null, everything = false): void {
    this.epoch++;
    this.intentions.clear();
    if (everything) clearAll(this.deps.local); else this.forgetSaved();
    this.set({ phase: 'signin', me: null, live: false, busy: null, busyWird: null, refreshing: false, unclear: null, result: null, notice });
  }
}
