/**
 * الاتصال الفوري: إشارة «فيه جديد» فقط، بلا مبالغ ولا نصوص. العميل يجلب الحقيقة من HTTP.
 * لذلك ضياع رسالة أو انقطاع الاتصال لا يضيع شيئاً: العميل يطلب ما بعد آخر رقم يعرفه.
 *
 * البروتوكول: أول رسالة من العميل {"token": "..."}، والرد {"type":"ready","seq":n}،
 * ثم {"type":"seq","seq":n} عند كل جديد. النص ping يرجع {"type":"pong"} ليكتشف العميل الاتصال الميت. الإغلاق 4401 جلسة منتهية، و4403 حساب موقوف.
 */
import type { Server } from 'node:http';
import { AppError, authenticate, type Deps, PLAYER_CHANNEL } from '@sumu/server';
import pg from 'pg';
import { type WebSocket, WebSocketServer } from 'ws';

const AUTH_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 30_000;

export interface Realtime {
  readonly close: () => Promise<void>;
}

export function startRealtime(server: Server, deps: Deps, databaseUrl: string): Realtime {
  const sockets = new Map<string, Set<WebSocket>>();
  const alive = new WeakSet<WebSocket>();
  const wss = new WebSocketServer({ server, path: '/v1/realtime', maxPayload: 1024 });

  wss.on('connection', (socket) => {
    alive.add(socket);
    socket.on('pong', () => alive.add(socket));
    socket.on('error', () => socket.terminate());
    const deadline = setTimeout(() => socket.close(4401, 'auth timeout'), AUTH_TIMEOUT_MS);
    socket.once('message', (data) => {
      clearTimeout(deadline);
      void admit(socket, data.toString()).catch((error: unknown) => {
        const suspended = error instanceof AppError && error.code === 'ACCOUNT_SUSPENDED';
        socket.close(suspended ? 4403 : 4401, suspended ? 'suspended' : 'unauthenticated');
      });
    });
    socket.on('close', () => clearTimeout(deadline));
  });

  async function admit(socket: WebSocket, message: string): Promise<void> {
    const { token } = JSON.parse(message) as { token?: unknown };
    const actor = typeof token === 'string' ? await authenticate(deps, token) : null;
    if (!actor?.characterId) throw new Error('unauthenticated');
    const { characterId } = actor;
    const group = sockets.get(characterId) ?? new Set();
    group.add(socket);
    sockets.set(characterId, group);
    socket.on('close', () => {
      group.delete(socket);
      if (group.size === 0) sockets.delete(characterId);
    });
    const { event_seq: seq } = await deps.db
      .selectFrom('characters')
      .select('event_seq')
      .where('id', '=', characterId)
      .executeTakeFirstOrThrow();
    socket.on('message', (data) => {
      if (data.toString() === 'ping') socket.send('{"type":"pong"}');
    });
    socket.send(JSON.stringify({ type: 'ready', seq: Number(seq) }));
  }

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!alive.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, HEARTBEAT_MS);

  // اتصال مستقل للاستماع. إن انقطع يُعاد، وما فات يصل للعميل عبر رقم التسلسل.
  let listener: pg.Client | null = null;
  let closing = false;
  const listen = async () => {
    if (closing) return;
    const client = new pg.Client({ connectionString: databaseUrl });
    let retried = false;
    const retry = () => {
      if (retried) return;
      retried = true;
      void client.end().catch(() => undefined);
      if (!closing) setTimeout(() => void listen(), 2_000);
    };
    client.on('error', retry);
    client.on('end', retry);
    client.on('notification', ({ payload = '' }) => {
      const [characterId = '', seq = '0'] = payload.split(':');
      const message = JSON.stringify({ type: 'seq', seq: Number(seq) });
      for (const socket of sockets.get(characterId) ?? []) socket.send(message);
    });
    try {
      await client.connect();
      await client.query(`listen ${PLAYER_CHANNEL}`);
      listener = client;
    } catch (error) {
      deps.log.warn('realtime.listen_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      retry();
    }
  };
  void listen();

  return {
    close: async () => {
      closing = true;
      clearInterval(heartbeat);
      for (const socket of wss.clients) socket.close(1001, 'restarting');
      wss.close();
      await listener?.end().catch(() => undefined);
    },
  };
}
