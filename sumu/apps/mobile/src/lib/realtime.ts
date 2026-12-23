import type { HomeDto, NotificationDto } from '@sumu/contracts';
import { AppState } from 'react-native';
import { t } from '../strings/index.ts';
import { api, token } from './api.ts';
import { connection, reached } from './connection.ts';
import { amount, symbol } from './format.ts';
import { hrefOf } from './links.ts';
import { fetchInbox, keys, refresh } from './queries.ts';
import { queryClient } from './query.ts';
import { server } from './server.ts';
import { readJson, writeJson } from './storage.ts';
import { showToast } from './toast.ts';

const DELAYS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;

type Message = { readonly type: 'ready' | 'seq'; readonly seq: number };

/**
 * المزامنة (القسم 29): إشارة من الخادم بأن فيه جديداً، ثم نجلب ما فات بعد آخر رقم نعرفه.
 * الرسالة نفسها بلا مبالغ. ضياعها لا يضيع شيئاً لأن الاسترجاع بالرقم التسلسلي.
 */
export function startRealtime(characterId: string): () => void {
  const seenKey = `sumu.seen.${characterId}`;
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let known: number | null = null;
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
      void catchUp(message.seq);
    };
    next.onclose = (event) => {
      if (socket !== next) return;
      socket = null;
      // 4401 و4403: الجلسة انتهت أو أُوقف الحساب. أول طلب HTTP يخبر اللاعب بالسبب الصحيح.
      if (event.code === 4401 || event.code === 4403) void api('me', {}).catch(() => undefined);
      else retry();
    };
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
        known = seq;
        await refresh('balance', 'notification', 'task');
        await announce(true);
        return;
      }
      const missed = await api('events', { query: { after: known } });
      known = missed.lastSeq;
      const types = missed.resync
        ? (['balance', 'notification', 'task', 'profile'] as const)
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
      const current = socket;
      socket = null;
      current?.close();
    }
  });
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    watch.remove();
    socket?.close();
    socket = null;
  };
}

function banner(item: NotificationDto): void {
  const phone = queryClient.getQueryData<HomeDto>(keys.home)?.phone;
  // حوالتك أنت تظهر نتيجتها في شاشتها، ومكافأة المهمة تظهر في شاشة المهمة.
  if (item.kind !== 'transfer_in' && item.kind !== 'security') return;
  if (item.kind === 'transfer_in' && phone?.notifyTransfers === false) return;
  showToast({
    tone: item.kind === 'security' ? 'warning' : 'success',
    title: t.inbox.titles[item.kind](item.subject),
    // القسم 7: معاينة التنبيه لا تكشف المبلغ عند تفعيل الخصوصية.
    ...(item.amountMinor === null || item.currency === null || phone?.hideBalances === true
      ? {}
      : { body: `${amount(item.amountMinor, item.currency)} ${symbol(item.currency)}` }),
    href: hrefOf(item.link),
  });
}

/** عند الانقطاع نسأل عن الخادم بهدوء، وأول رد يرجّع الاتصال ويحدّث الشاشات. */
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
        if (AppState.currentState !== 'background') {
          void api('health', {})
            .then(({ serverTime }) => reached(serverTime))
            .catch(() => undefined);
        }
      }, 4_000);
    }
  });
  return () => {
    stop();
    clearInterval(timer);
  };
}
