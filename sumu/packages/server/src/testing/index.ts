import { randomUUID } from 'node:crypto';
import {
  type ApiClient,
  createClient,
  type MeDto,
  type TransferDto,
  type TransferQuoteDto,
} from '@sumu/contracts';
import { type Kysely, sql } from 'kysely';
import pg from 'pg';
import { afterAll, beforeAll, expect, inject } from 'vitest';
import type { DB } from '../db/schema.ts';
import { type Deps, type ServerConfig, silentLogger, webRandom } from '../deps.ts';
import { createApp } from '../http/app.ts';
import { connect, testConfig, TestClock, testHasher } from './context.ts';
import { TEST_EPOCH } from './global-setup.ts';

export { TestClock } from './context.ts';

export interface TestPlayer {
  readonly api: ApiClient;
  readonly token: string;
  readonly username: string;
  readonly me: MeDto;
  readonly publicNo: string;
  readonly characterId: string;
  readonly accountId: string;
}

export interface TestWorld {
  readonly deps: Deps;
  readonly db: Kysely<DB>;
  readonly clock: TestClock;
  readonly api: (token?: string | null) => ApiClient;
  /** طلب خام بترويسات حرة، لاختبار ما يحاول العميل قوله للخادم. */
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
  readonly player: (name?: string, balanceMinor?: bigint) => Promise<TestPlayer>;
  readonly balance: (player: TestPlayer) => Promise<bigint>;
  readonly fund: (player: TestPlayer, amountMinor: bigint) => Promise<void>;
  /** يضيف مستفيداً ويأخذ عرضاً. لا يؤكد. */
  readonly quote: (
    from: TestPlayer,
    to: TestPlayer,
    amountMinor: bigint,
  ) => Promise<TransferQuoteDto>;
  readonly transfer: (
    from: TestPlayer,
    to: TestPlayer,
    amountMinor: bigint,
    key?: string,
  ) => Promise<TransferDto>;
}

export const PASSWORD = 'nakhla-4-roof';

/** قاعدة مستقلة وساعة مستقلة لكل ملف اختبار، عبر واجهة HTTP نفسها التي يستعملها الجوال. */
export function useWorld(overrides: Partial<ServerConfig> = {}): TestWorld {
  const clock = new TestClock(TEST_EPOCH);
  const database = `t_${randomUUID().replaceAll('-', '')}`;
  const state: { db?: Kysely<DB>; deps?: Deps; app?: ReturnType<typeof createApp> } = {};

  const admin = async (text: string) => {
    const client = new pg.Client({ connectionString: inject('pgUrl') });
    await client.connect();
    try {
      await client.query(text);
    } finally {
      await client.end();
    }
  };

  beforeAll(async () => {
    await admin(`create database ${database} template ${inject('pgTemplate')}`);
    const url = new URL(inject('pgUrl'));
    url.pathname = `/${database}`;
    state.db = connect(url.toString());
    state.deps = {
      db: state.db,
      clock,
      random: webRandom,
      hasher: testHasher,
      config: { ...testConfig, ...overrides },
      log: silentLogger,
    };
    state.app = createApp(state.deps);
  });
  afterAll(async () => {
    // كل اختبار يترك الدفتر سليماً مهما كان موضوعه.
    if (state.db !== undefined) {
      const drift = await state.db.selectFrom('ledger_drift').selectAll().execute();
      const unbalanced = await state.db.selectFrom('ledger_unbalanced').selectAll().execute();
      const failed = await state.db
        .selectFrom('jobs')
        .select(['kind', 'last_error'])
        .where('last_error', 'is not', null)
        // اختباران يزرعان عطلاً مقصوداً لفحص الإعادة وشاشة الإدارة.
        .where('last_error', 'not like', '%unknown job kind%')
        .where('last_error', '!=', 'انقطاع')
        .execute();
      const supply = await state.db.selectFrom('money_supply').select('imbalance_minor').execute();
      await state.db.destroy();
      await admin(`drop database ${database} with (force)`);
      expect(drift).toEqual([]);
      expect(unbalanced).toEqual([]);
      expect(failed).toEqual([]);
      expect(supply.every((row) => row.imbalance_minor === 0n)).toBe(true);
    }
  });

  const api = (token: string | null = null) =>
    createClient({
      baseUrl: () => 'http://sumu.test',
      token: () => token,
      fetch: async (request) => state.app!.fetch(request),
    });

  let counter = 0;
  const world: TestWorld = {
    get deps() {
      return state.deps!;
    },
    get db() {
      return state.db!;
    },
    clock,
    api,
    fetch: async (path, init) => state.app!.fetch(new Request(`http://sumu.test${path}`, init)),
    async player(name = 'لاعب', balanceMinor = 0n) {
      counter += 1;
      const username = `player_${counter}`;
      const session = await api()('register', {
        body: { username, password: PASSWORD, device: { name: 'اختبار', platform: 'unknown' } },
      });
      const me = await api(session.token)(
        'createCharacter',
        { body: { displayName: name, avatar: 'falcon', cityId: 'riyadh' } },
        { idempotencyKey: randomUUID() },
      );
      const client = api(session.token);
      const { accounts } = await client('bankAccounts', {});
      const player: TestPlayer = {
        api: client,
        token: session.token,
        username,
        me,
        publicNo: me.character!.publicNo,
        characterId: me.character!.id,
        accountId: accounts[0]!.id,
      };
      if (balanceMinor > 0n) await world.fund(player, balanceMinor);
      return player;
    },
    async balance(player) {
      const { accounts } = await player.api('bankAccounts', {});
      return BigInt(accounts.find((account) => account.primary)!.availableMinor);
    },
    async fund(player, amountMinor) {
      // رصيد افتتاحي لسيناريو اختبار، بقيد متوازن من حساب الإصدار.
      const { post, systemAccountId } = await import('../modules/ledger.ts');
      const { transact } = await import('../db/tx.ts');
      await transact(world.deps, async (trx) => {
        const { ledger_account_id: accountId } = await trx
          .selectFrom('bank_accounts')
          .select('ledger_account_id')
          .where('id', '=', player.accountId)
          .executeTakeFirstOrThrow();
        await post(trx, world.deps, {
          worldId: player.me.world.id,
          kind: 'opening',
          dedupeKey: `test:${randomUUID()}`,
          currency: 'SAR',
          occurredAt: clock.now(),
          postings: [
            {
              accountId: await systemAccountId(trx, player.me.world.id, 'issuance', 'SAR'),
              amountMinor: -amountMinor,
              entryKind: 'system',
            },
            { accountId, amountMinor, entryKind: 'opening' },
          ],
        });
      });
    },
    async quote(from, to, amountMinor) {
      const beneficiary = await from.api('addBeneficiary', { body: { publicNo: to.publicNo } });
      return from.api('quoteTransfer', {
        body: {
          fromAccountId: from.accountId,
          beneficiaryId: beneficiary.id,
          amountMinor: amountMinor.toString(),
          currency: 'SAR',
        },
      });
    },
    async transfer(from, to, amountMinor, key = randomUUID()) {
      const quote = await world.quote(from, to, amountMinor);
      return from.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey: key });
    },
  };
  return world;
}

/** ينتظر رفضاً برمز محدد ويعيده للفحص. */
export async function rejection(
  promise: Promise<unknown>,
): Promise<{ code: string; status: number; details: Readonly<Record<string, unknown>> }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error && 'code' in error) return error as never;
    throw error;
  }
  throw new Error('كان متوقعاً أن يُرفض الطلب');
}

export { sql };
