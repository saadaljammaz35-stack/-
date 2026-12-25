import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { closeHold, placeHold, post, reverse, systemAccountId } from './ledger.ts';

const world = useWorld();

async function ledgerAccount(player: TestPlayer): Promise<string> {
  const row = await world.db
    .selectFrom('bank_accounts')
    .select('ledger_account_id')
    .where('id', '=', player.accountId)
    .executeTakeFirstOrThrow();
  return row.ledger_account_id;
}

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('كان متوقعاً أن ترفض القاعدة');
}

describe('القيد المزدوج', () => {
  it('يرفض معاملة غير متوازنة قبل القاعدة', async () => {
    const player = await world.player('ناصر');
    const accountId = await ledgerAccount(player);
    const issuance = await systemAccountId(world.db, player.me.world.id, 'issuance', 'SAR');
    const attempt = transact(world.deps, (trx) =>
      post(trx, world.deps, {
        worldId: player.me.world.id,
        kind: 'compensation',
        dedupeKey: randomUUID(),
        currency: 'SAR',
        occurredAt: world.clock.now(),
        postings: [
          { accountId: issuance, amountMinor: -100n, entryKind: 'system' },
          { accountId, amountMinor: 99n, entryKind: 'opening' },
        ],
      }),
    );
    await expect(attempt).rejects.toThrow('not balanced');
  });

  it('القاعدة نفسها ترفض ما يتجاوز التطبيق', async () => {
    const player = await world.player('منيرة', 10_000n);
    const accountId = await ledgerAccount(player);
    const worldId = player.me.world.id;

    // تعديل الرصيد مباشرة.
    expect(
      await dbError(
        world.db
          .updateTable('ledger_accounts')
          .set({ balance_minor: 999n })
          .where('id', '=', accountId)
          .execute(),
      ),
    ).toMatch(/balance|ledger/i);
    // تعديل قيد معتمد أو حذفه.
    expect(
      await dbError(
        sql`update ledger_postings set amount_minor = 1 where account_id = ${accountId}`.execute(
          world.db,
        ),
      ),
    ).toMatch(/append|immutable|only/i);
    expect(
      await dbError(
        sql`delete from ledger_postings where account_id = ${accountId}`.execute(world.db),
      ),
    ).toMatch(/append|immutable|only/i);
    expect(
      await dbError(
        sql`delete from ledger_transactions where world_id = ${worldId}`.execute(world.db),
      ),
    ).toMatch(/append|immutable|only/i);

    // قيد بلا مقابل، أو قيدان لا يتساويان، يسقطان عند الاعتماد حتى لو كُتبا بـ SQL مباشر.
    const issuance = await systemAccountId(world.db, worldId, 'issuance', 'SAR');
    const smuggle = (lines: [string, bigint][]) =>
      world.db.transaction().execute(async (trx) => {
        const id = randomUUID();
        await trx
          .insertInto('ledger_transactions')
          .values({
            id,
            world_id: worldId,
            reference: `SM-${id.slice(0, 5)}-${id.slice(9, 13)}X`.toUpperCase(),
            kind: 'compensation',
            dedupe_key: id,
            occurred_at: world.clock.now(),
            posted_at: world.clock.now(),
            metadata: sql`'{}'::jsonb` as never,
          })
          .execute();
        await trx
          .insertInto('ledger_postings')
          .values(
            lines.map(([target, amount]) => ({
              world_id: worldId,
              transaction_id: id,
              account_id: target,
              currency: 'SAR' as const,
              amount_minor: amount,
              entry_kind: 'opening',
              posted_at: world.clock.now(),
            })),
          )
          .execute();
      });
    expect(await dbError(smuggle([[accountId, 500n]]))).toMatch(/two postings/);
    expect(
      await dbError(
        smuggle([
          [accountId, 500n],
          [issuance, -499n],
        ]),
      ),
    ).toMatch(/balance/i);
    expect(await world.balance(player)).toBe(10_000n);
  });

  it('الحدث المكرر يعيد القيد الأصلي حتى لو تزامن', async () => {
    const player = await world.player('وليد');
    const accountId = await ledgerAccount(player);
    const issuance = await systemAccountId(world.db, player.me.world.id, 'issuance', 'SAR');
    const dedupeKey = randomUUID();
    const run = () =>
      transact(world.deps, (trx) =>
        post(trx, world.deps, {
          worldId: player.me.world.id,
          kind: 'compensation',
          dedupeKey,
          currency: 'SAR',
          occurredAt: world.clock.now(),
          postings: [
            { accountId: issuance, amountMinor: -700n, entryKind: 'system' },
            { accountId, amountMinor: 700n, entryKind: 'opening' },
          ],
        }),
      );
    const results = await Promise.all(Array.from({ length: 8 }, run));
    expect(new Set(results.map((result) => result.transactionId)).size).toBe(1);
    expect(results.filter((result) => !result.duplicate)).toHaveLength(1);
    expect(await world.balance(player)).toBe(700n);
  });

  it('العكس قيد جديد مرتبط بالأصل ولا يتكرر، ويظهر للطرفين', async () => {
    const a = await world.player('مشعل', 10_000n);
    const b = await world.player('أمل');
    const sent = await world.transfer(a, b, 4_000n);
    const { transaction_id: transactionId } = await world.db
      .selectFrom('transfers')
      .select('transaction_id')
      .where('id', '=', sent.id)
      .executeTakeFirstOrThrow();
    const undo = () =>
      transact(world.deps, (trx) =>
        reverse(trx, world.deps, {
          worldId: a.me.world.id,
          transactionId: transactionId!,
          reason: 'اختبار',
        }),
      );
    const [first, second] = [await undo(), await undo()];
    expect(first.duplicate).toBe(false);
    expect(second).toMatchObject({ transactionId: first.transactionId, duplicate: true });
    expect(await world.balance(a)).toBe(10_000n);
    expect(await world.balance(b)).toBe(0n);
    const [latest, original] = (await a.api('bankTransactions', { query: {} })).items;
    expect(latest).toMatchObject({ kind: 'reversal', amountMinor: '4000' });
    expect(
      (await a.api('bankTransaction', { params: { id: latest!.id } })).reversalOfReference,
    ).toBe(sent.reference);
    expect(
      (await a.api('bankTransaction', { params: { id: original!.id } })).reversedByReference,
    ).toBe(latest!.reference);
  });

  it('لا يعكس مالاً صرفه المستلم', async () => {
    const [a, b, c] = [
      await world.player('ياسر', 10_000n),
      await world.player('لولوة'),
      await world.player('ماجد'),
    ];
    const sent = await world.transfer(a, b, 6_000n);
    await world.transfer(b, c, 5_000n);
    const { transaction_id: transactionId } = await world.db
      .selectFrom('transfers')
      .select('transaction_id')
      .where('id', '=', sent.id)
      .executeTakeFirstOrThrow();
    const refused = await rejection(
      transact(world.deps, (trx) =>
        reverse(trx, world.deps, {
          worldId: a.me.world.id,
          transactionId: transactionId!,
          reason: 'اختبار',
        }),
      ),
    );
    expect(refused.code).toBe('INSUFFICIENT_FUNDS');
    expect(await world.balance(b)).toBe(1_000n);
  });
});

describe('الحجوزات', () => {
  it('الحجز ينقص المتاح دون الدفتري، ولا يُصرف مرتين', async () => {
    const player = await world.player('عبير', 10_000n);
    const friend = await world.player('سامي');
    const accountId = await ledgerAccount(player);
    const worldId = player.me.world.id;
    const holdId = await transact(world.deps, (trx) =>
      placeHold(trx, world.deps, {
        worldId,
        accountId,
        amountMinor: 7_000n,
        reason: 'اختبار',
        sourceKey: randomUUID(),
        expiresAt: new Date(world.clock.now().getTime() + 3_600_000),
      }),
    );
    const read = async () => (await player.api('bankAccounts', {})).accounts[0]!;
    expect(await read()).toMatchObject({
      ledgerMinor: '10000',
      heldMinor: '7000',
      availableMinor: '3000',
    });
    expect((await rejection(world.quote(player, friend, 3_001n))).code).toBe('INSUFFICIENT_FUNDS');
    const over = transact(world.deps, (trx) =>
      placeHold(trx, world.deps, {
        worldId,
        accountId,
        amountMinor: 3_001n,
        reason: 'اختبار',
        sourceKey: randomUUID(),
        expiresAt: world.clock.now(),
      }),
    );
    expect((await rejection(over)).code).toBe('INSUFFICIENT_FUNDS');

    const market = await systemAccountId(world.db, worldId, 'market', 'SAR');
    await transact(world.deps, async (trx) => {
      expect(await closeHold(trx, world.deps, holdId, 'captured')).toBe(true);
      await post(trx, world.deps, {
        worldId,
        kind: 'market_purchase',
        dedupeKey: `hold:${holdId}`,
        currency: 'SAR',
        occurredAt: world.clock.now(),
        postings: [
          { accountId, amountMinor: -7_000n, entryKind: 'property_purchase' },
          { accountId: market, amountMinor: 7_000n, entryKind: 'system' },
        ],
      });
    });
    expect(
      await transact(world.deps, (trx) => closeHold(trx, world.deps, holdId, 'released')),
    ).toBe(false);
    expect(await read()).toMatchObject({
      ledgerMinor: '3000',
      heldMinor: '0',
      availableMinor: '3000',
    });
  });
});

describe('التزامن', () => {
  it('تحويلات متعاكسة ومتداخلة بين أربعة لاعبين: لا تشابك ولا هللة ضائعة', async () => {
    const players = await Promise.all(
      ['أحمد', 'بسمة', 'تميم', 'ثريا'].map((name) => world.player(name, 100_000n)),
    );
    const attempts = Array.from({ length: 60 }, (_, index) => {
      const from = players[index % 4]!;
      const to = players[(index + 1 + (index % 3)) % 4]!;
      return { from, to, amount: BigInt(1_000 + index * 37) };
    }).filter(({ from, to }) => from !== to);
    const results = await Promise.allSettled(
      attempts.map(({ from, to, amount }) => world.transfer(from, to, amount)),
    );
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);

    const expected = new Map(players.map((player) => [player, 100_000n]));
    for (const { from, to, amount } of attempts) {
      expected.set(from, expected.get(from)! - amount);
      expected.set(to, expected.get(to)! + amount);
    }
    for (const player of players) expect(await world.balance(player)).toBe(expected.get(player));
    const total = (await Promise.all(players.map((player) => world.balance(player)))).reduce(
      (sum, value) => sum + value,
      0n,
    );
    expect(total).toBe(400_000n);
  });

  it('عشرون محاولة متزامنة على رصيد يكفي سبعاً فقط', async () => {
    const a = await world.player('سلمان', 7_500n);
    const b = await world.player('نوف');
    const quotes = [];
    for (let index = 0; index < 20; index += 1) quotes.push(await world.quote(a, b, 1_000n));
    const results = await Promise.allSettled(
      quotes.map((quote) =>
        a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey: randomUUID() }),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(7);
    expect(await world.balance(a)).toBe(500n);
    expect(await world.balance(b)).toBe(7_000n);
  });
});
