import { type HomeDto, type NotificationDto, PLAYER_EVENTS } from '@sumu/contracts';
import { addNetworkStateListener } from 'expo-network';
import { AppState } from 'react-native';
import { t } from '../strings/index.ts';
import { api, token } from './api.ts';
import { connection, reached } from './connection.ts';
import { amount, symbol } from './format.ts';
import { hrefOf } from './links.ts';
import { fetchInbox, keys, refresh } from './queries.ts';
import { queryClient } from './query.ts';
import { server } from './server.ts';
import { play } from './sounds.ts';
import { readJson, writeJson } from './storage.ts';
import { showToast } from './toast.ts';

const DELAYS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;
/** نبضة على الاتصال الهادئ. بلا رد خلال المهلة يكون الاتصال ميتاً حتى لو الجهاز ما بلّغ. */
const BEAT_MS = 20_000;
const BEAT_PATIENCE_MS = 6_000;

type Message = { readonly type: 'ready' | 'seq'; readonly seq: number } | { readonly type: 'pong' };

/**
 * المزامنة (القسم 29): إشارة من الخادم بأن فيه جديداً، ثم نجلب ما فات بعد آخر رقم نعرفه.
 * الرسالة نفسها بلا مبالغ. ضياعها لا يضيع شيئاً لأن الاسترجاع بالرقم التسلسلي.
 */
export function startRealtime(characterId: string): () => void {
  const seenKey = `sumu.seen.${characterId}`;
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let beat: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let known: number | null = null;
  // رقم لقطة الرئيسية المعروضة. اللي صار بعدها وقبل ما يفتح الاتصال ينجلب مثل أي حدث فات.
  const snapshot = () => queryClient.getQueryData<HomeDto>(keys.home)?.lastSeq;
  const opened = snapshot();
  let catching = false;
  let stopped = false;

  const connect = () => {
    if (stopped || socket !== null || AppState.currentState === 'background') return;
    const current = token.get();
    if (current === null || server.get() === '') return;
    const next = new WebSocket(`${server.get().replace(/^http/, 'ws')}/v1/realtime`);
    socket = next;
    next.onopen = () => next.send(JSON.stringify({ token: current }));
    next.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as Message;
      attempts = 0;
      reached();
      keepAlive(next);
      if (message.type !== 'pong') void catchUp(message.seq);
    };
    next.onclose = (event) => {
      if (socket !== next) return;
      socket = null;
      clearTimeout(beat);
      // 4401 و4403: الجلسة انتهت أو أُوقف الحساب. أول طلب HTTP يخبر اللاعب بالسبب الصحيح.
      if (event.code === 4401 || event.code === 4403) void api('me', {}).catch(() => undefined);
      else retry();
    };
  };

  const keepAlive = (current: WebSocket) => {
    clearTimeout(beat);
    beat = setTimeout(() => {
      current.send('ping');
      beat = setTimeout(() => {
        if (socket !== current) return;
        socket = null;
        current.close();
        void askServer();
        retry();
      }, BEAT_PATIENCE_MS);
    }, BEAT_MS);
  };

  const retry = () => {
    clearTimeout(timer);
    if (stopped) return;
    const delay = DELAYS[Math.min(attempts, DELAYS.length - 1)] ?? 30_000;
    attempts += 1;
    // تفريق بسيط حتى لا تعود كل الأجهزة في اللحظة نفسها بعد إعادة تشغيل الخادم.
    timer = setTimeout(connect, delay + (Date.now() % 700));
  };

  const catchUp = async (seq: number) => {
    if (catching || (known !== null && seq <= known)) return;
    catching = true;
    try {
      if (known === null) {
        known = Math.min(seq, opened ?? snapshot() ?? seq);
        await refresh('balance', 'notification', 'task');
        await announce(true);
        if (known >= seq) return;
      }
      const missed = await api('events', { query: { after: known } });
      known = missed.lastSeq;
      const types = missed.resync
        ? PLAYER_EVENTS
        : [...new Set(missed.events.map((event) => event.type))];
      await refresh(...types);
      if (types.includes('notification')) await announce(false);
    } catch {
      // يبقى آخر رقم معروف كما هو، والمحاولة الجاية تكمل منه.
    } finally {
      catching = false;
    }
  };

  /** يعرض أحدث تنبيه وصل واللاعب داخل اللعبة. القديم يبقى في الوارد بلا إزعاج. */
  const announce = async (silent: boolean) => {
    const { items } = await fetchInbox(undefined);
    const newest = items[0];
    if (newest === undefined) return;
    const seen = await readJson<string>(seenKey);
    if (seen === newest.id) return;
    await writeJson(seenKey, newest.id);
    const fresh = items.find((item) => seen === null || item.id > seen);
    if (!silent && fresh !== undefined && fresh.readAt === null) banner(fresh);
  };

  const watch = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      attempts = 0;
      connect();
      // القسم 33: بعد الرجوع من الخلفية نحدّث الوقت والأرصدة قبل السماح بتأكيد جديد.
      void refresh('balance', 'notification');
    } else if (state === 'background') {
      clearTimeout(timer);
      clearTimeout(beat);
      const current = socket;
      socket = null;
      current?.close();
    }
  });
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(beat);
    watch.remove();
    socket?.close();
    socket = null;
  };
}

const QUIET: ReadonlySet<NotificationDto['kind']> = new Set([
  'welcome',
  'task_reward',
  'transfer_out',
  'post_like',
  'new_follower',
]);
const DEALS: ReadonlySet<NotificationDto['kind']> = new Set([
  'sold',
  'offer_accepted',
  'auction_won',
  'auction_sold',
  'trade_filled',
  'wanted_filled',
]);
const ALARMS: ReadonlySet<NotificationDto['kind']> = new Set([
  'security',
  'salary_partial',
  'company_trouble',
  'outbid',
  'loan_late',
  'flight_cancelled',
  'service_refused',
  'fine',
]);

function banner(item: NotificationDto): void {
  const phone = queryClient.getQueryData<HomeDto>(keys.home)?.phone;
  // اللي سويته بيدك تظهر نتيجته في شاشته، والإعجاب والمتابعة ينتظرونك في الوارد بلا مقاطعة.
  if (QUIET.has(item.kind)) return;
  if (item.kind === 'transfer_in' && phone?.notifyTransfers === false) return;
  if (item.kind === 'salary') play('salary');
  else if (DEALS.has(item.kind)) play('deal');
  showToast({
    tone: ALARMS.has(item.kind) ? 'warning' : 'success',
    title: t.inbox.titles[item.kind](item.subject),
    // القسم 7: معاينة التنبيه لا تكشف المبلغ عند تفعيل الخصوصية.
    ...(item.amountMinor === null || item.currency === null || phone?.hideBalances === true
      ? {}
      : { body: `${amount(item.amountMinor, item.currency)} ${symbol(item.currency)}` }),
    href: hrefOf(item.link),
  });
}

/** سؤال واحد خفيف يحسم حالة الاتصال: الرد يثبتها مع ساعة الخادم، وغيابه يعلن الانقطاع. */
const askServer = () =>
  api('health', {}).then(
    ({ serverTime }) => reached(serverTime),
    () => undefined,
  );

/**
 * حالة الاتصال تتغير بدليل واحد فقط: طلب وصل أو ما وصل. تغيّر الشبكة في الجهاز يعجّل بالسؤال،
 * وعند الانقطاع نسأل بهدوء لين يرد الخادم ثم تتحدث الشاشات.
 */
export function watchConnection(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let wasOnline = connection.get().online;
  const stop = connection.subscribe(() => {
    const { online } = connection.get();
    if (online === wasOnline) return;
    wasOnline = online;
    clearInterval(timer);
    if (online) {
      showToast({ tone: 'success', title: t.common.backOnline });
      void queryClient.invalidateQueries();
    } else {
      timer = setInterval(() => {
        if (AppState.currentState !== 'background') void askServer();
      }, 4_000);
    }
  });
  const network = addNetworkStateListener(() => void askServer());
  return () => {
    stop();
    clearInterval(timer);
    network.remove();
  };
}
