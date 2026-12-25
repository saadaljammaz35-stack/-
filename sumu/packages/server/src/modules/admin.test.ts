import { randomUUID } from 'node:crypto';
import type { AdminRoleDto, ApiClient } from '@sumu/contracts';
import { civilDateKey, nextDailyOccurrence, RIYADH } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { json } from '../db/tx.ts';
import { PASSWORD, rejection, useWorld } from '../testing/index.ts';
import { createAdmin } from './admin.ts';
import { runDueJobs } from './jobs.ts';

const world = useWorld();
let adminCount = 0;

async function admin(...roles: AdminRoleDto[]): Promise<ApiClient> {
  adminCount += 1;
  const username = `adm_${roles[0]}_${adminCount}`;
  await createAdmin(world.deps, {
    username,
    password: 'panel-roof-55',
    name: `مشرف ${roles.join(' و')}`,
    roles,
    origin: 'dev',
  });
  const { token } = await world.api()('adminLogin', {
    body: { username, password: 'panel-roof-55' },
  });
  return world.api(token);
}

describe('فصل الإدارة عن اللاعبين', () => {
  it('جلسة اللاعب لا تدخل الإدارة، وجلسة الإدارة لا تدخل اللعبة', async () => {
    const player = await world.player('متسلل');
    expect((await rejection(player.api('adminOverview', {}))).code).toBe('UNAUTHENTICATED');
    const owner = await admin('owner');
    expect((await rejection(owner('home', {}))).code).toBe('UNAUTHENTICATED');
    expect(
      (
        await rejection(
          world.api()('adminLogin', { body: { username: player.username, password: PASSWORD } }),
        )
      ).code,
    ).toBe('BAD_CREDENTIALS');
  });

  it('أقل صلاحية: الدعم يرى ما حدث بلا أرصدة، ولا يعوّض ولا يوقف ولا يقرأ الدفتر', async () => {
    const player = await world.player('مستفسر', 55_500n);
    const friend = await world.player('صديق');
    const sent = await world.transfer(player, friend, 500n);
    const support = await admin('support');
    const profile = await support('adminPlayer', { params: { publicNo: player.publicNo } });
    expect(profile.accounts).toBeNull();
    expect(profile.timeline[0]).toMatchObject({
      type: 'transfer.posted',
      reference: sent.reference,
    });
    expect(JSON.stringify(profile)).not.toContain('55500');
    const params = { publicNo: player.publicNo };
    const refusals = await Promise.all([
      rejection(support('adminOverview', {})),
      rejection(support('adminTransactions', { query: {} })),
      rejection(support('adminSettings', {})),
      rejection(support('adminAudit', { query: {} })),
      rejection(
        support('adminSuspend', { params, body: { status: 'suspended', reason: 'تجربة صلاحية' } }),
      ),
      rejection(
        support(
          'adminCompensate',
          { params, body: { amountMinor: '100', ticket: 'T-1', reason: 'تجربة صلاحية الدعم' } },
          { idempotencyKey: randomUUID() },
        ),
      ),
    ]);
    expect(refusals.map((refusal) => refusal.code)).toEqual(Array(6).fill('FORBIDDEN'));

    const auditor = await admin('auditor');
    expect((await auditor('adminPlayer', { params })).accounts?.[0]?.availableMinor).toBe('55000');
    expect(
      (
        await rejection(
          auditor(
            'adminCompensate',
            { params, body: { amountMinor: '100', ticket: 'T-1', reason: 'تجربة صلاحية المدقق' } },
            { idempotencyKey: randomUUID() },
          ),
        )
      ).code,
    ).toBe('FORBIDDEN');
  });
});

describe('الإجراءات الحساسة', () => {
  it('التعويض قيد متوازن مرتبط ببلاغ، والضغط المكرر لا يكرره، ويُسجل', async () => {
    const player = await world.player('متضرر');
    const finance = await admin('finance');
    const params = { publicNo: player.publicNo };
    const idempotencyKey = randomUUID();
    const give = () =>
      finance(
        'adminCompensate',
        {
          params,
          body: { amountMinor: '2500', ticket: 'SUP-104', reason: 'عطل أثناء تسليم المهمة' },
        },
        { idempotencyKey },
      );
    const [one, two] = await Promise.all([give(), give()]);
    expect(one.reference).toBe(two.reference);
    expect(await world.balance(player)).toBe(2_500n);
    const [entry] = (await player.api('bankTransactions', { query: {} })).items;
    expect(entry).toMatchObject({
      kind: 'compensation',
      subject: 'بلاغ SUP-104',
      reference: one.reference,
    });
    const { items } = await finance('adminTransactions', { query: { reference: one.reference } });
    expect(items[0]!.postings.reduce((sum, posting) => sum + BigInt(posting.amountMinor), 0n)).toBe(
      0n,
    );

    const over = {
      params,
      body: { amountMinor: '10000001', ticket: 'SUP-105', reason: 'مبلغ فوق صلاحية مشرف واحد' },
    };
    expect(
      (await rejection(finance('adminCompensate', over, { idempotencyKey: randomUUID() }))).code,
    ).toBe('LIMIT_PER_TRANSFER');

    const owner = await admin('owner');
    const log = (await owner('adminAudit', { query: {} })).items.filter(
      (item) => item.action === 'player.compensate',
    );
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      target: player.publicNo,
      reason: 'عطل أثناء تسليم المهمة',
      details: { ticket: 'SUP-104', reference: one.reference },
    });
  });

  it('الإيقاف يظهر للاعب باسم النظام، ثم يرجع كل شيء عند التفعيل', async () => {
    const player = await world.player('موقوف', 1_000n);
    const content = await admin('content');
    const params = { publicNo: player.publicNo };
    await content('adminSuspend', {
      params,
      body: { status: 'suspended', reason: 'رسائل مزعجة متكررة' },
    });
    const refused = await rejection(player.api('home', {}));
    expect(refused).toMatchObject({ code: 'ACCOUNT_SUSPENDED', status: 403 });
    const login = () =>
      world.api()('login', {
        body: {
          username: player.username,
          password: PASSWORD,
          device: { name: 'x', platform: 'web' },
        },
      });
    const blocked = await rejection(login());
    expect(blocked.code).toBe('ACCOUNT_SUSPENDED');
    expect((blocked as unknown as Error).message).toMatch(/^النظام أوقف حسابك/);
    expect(JSON.stringify([refused, blocked])).not.toMatch(/مشرف|رسائل مزعجة/);
    await content('adminSuspend', { params, body: { status: 'active', reason: 'انتهت المراجعة' } });
    expect(await world.balance(player)).toBe(1_000n);
    expect((await login()).me.character?.publicNo).toBe(player.publicNo);
  });

  it('الإعداد المعتمد مقفل، والمقترح يتغير بإصدار جديد ولا يُكتب فوقه', async () => {
    const owner = await admin('owner');
    const { settings } = await owner('adminSettings', {});
    const approved = settings.find((setting) => setting.status === 'approved')!;
    const body = { reason: 'تجربة تغيير من لوحة الإدارة', effectiveFrom: null };
    expect(
      (
        await rejection(
          owner('adminChangeSetting', {
            params: { key: approved.key },
            body: { ...body, value: approved.value, expectedVersion: approved.version },
          }),
        )
      ).code,
    ).toBe('FORBIDDEN');

    const ttl = settings.find((setting) => setting.key === 'transfer.quote_ttl_seconds')!;
    const change = (value: unknown, expectedVersion: number, effectiveFrom: string | null = null) =>
      owner('adminChangeSetting', {
        params: { key: ttl.key },
        body: { ...body, value, expectedVersion, effectiveFrom },
      });
    expect((await rejection(change('كثير', ttl.version))).code).toBe('VALIDATION');
    const updated = await change(60, ttl.version);
    expect(updated).toMatchObject({ version: ttl.version + 1, value: 60 });
    expect(updated.history).toHaveLength(2);
    expect((await rejection(change(90, ttl.version))).code).toBe('SETTING_CONFLICT');

    const later = new Date(world.clock.now().getTime() + 3_600_000).toISOString();
    const scheduled = await change(45, ttl.version + 1, later);
    expect(scheduled).toMatchObject({ value: 60, scheduled: { value: 45, effectiveFrom: later } });
    world.clock.advance({ hours: 1, seconds: 1 });
    const now = (await owner('adminSettings', {})).settings.find(
      (setting) => setting.key === ttl.key,
    )!;
    expect(now).toMatchObject({ value: 45, scheduled: null });
  });

  it('سجل الإدارة لا يُعدَّل ولا يُحذف حتى بـ SQL', async () => {
    await expect(world.db.deleteFrom('audit_log').execute()).rejects.toThrow();
    await expect(
      world.db.updateTable('audit_log').set({ reason: 'غيره' }).execute(),
    ).rejects.toThrow();
  });
});

describe('البنك المركزي', () => {
  it('قرار التقييد والرفع والتصفية بسبب مسجل، ولصلاحية المالية فقط', async () => {
    const finance = await admin('finance');
    const auditor = await admin('auditor');
    const support = await admin('support');
    expect((await rejection(support('adminBanks', {}))).code).toBe('FORBIDDEN');
    const of = async () =>
      (await auditor('adminBanks', {})).items.find((bank) => bank.name === 'بنك المدى')!;
    const mada = await of();
    expect(mada).toMatchObject({ kind: 'private', status: 'open', ownMinor: '25000000000' });
    const params = { id: mada.id };
    const reason = 'نسبة السيولة تحتاج مراجعة';
    const restrict = { action: 'restrict', activity: 'deposits', reason } as const;
    expect((await rejection(auditor('adminOrderBank', { params, body: restrict }))).code).toBe(
      'FORBIDDEN',
    );
    await finance('adminOrderBank', { params, body: restrict });
    expect(await of()).toMatchObject({
      status: 'restricted',
      restrictions: [{ activity: 'deposits', reason, byRule: false }],
    });
    const player = await world.player('مودع', 1_000_000n);
    const deposit = () =>
      player.api(
        'openDeposit',
        { body: { product: 'week', amountMinor: '200000', bankId: mada.id } },
        { idempotencyKey: randomUUID() },
      );
    expect((await rejection(deposit())).code).toBe('BANK_UNAVAILABLE');
    await finance('adminOrderBank', { params, body: { ...restrict, action: 'lift' } });
    expect(await of()).toMatchObject({ status: 'open', restrictions: [] });
    await deposit();
    await finance('adminOrderBank', { params, body: { action: 'liquidate', reason } });
    expect((await of()).status).toBe('closed');
    const sumu = (await auditor('adminBanks', {})).items.find((bank) => bank.kind === 'system')!;
    expect(
      (
        await rejection(
          finance('adminOrderBank', {
            params: { id: sumu.id },
            body: { action: 'liquidate', reason },
          }),
        )
      ).code,
    ).toBe('BANK_UNAVAILABLE');
    const log = (await auditor('adminAudit', { query: {} })).items.map((item) => item.action);
    expect(log.slice(0, 3)).toEqual(['bank.liquidate', 'bank.lift', 'bank.restrict']);
  });
});

describe('هيئة السوق', () => {
  it('إيقاف السهم واستئنافه معلن، والبلاغ يتقفل بنتيجة بلا عقوبة', async () => {
    const finance = await admin('finance');
    const auditor = await admin('auditor');
    const support = await admin('support');
    expect((await rejection(support('adminExchange', {}))).code).toBe('FORBIDDEN');
    const of = async () =>
      (await auditor('adminExchange', {})).stocks.find((stock) => stock.code === 'SNBL')!;
    const stock = await of();
    expect(stock).toMatchObject({ status: 'listed', playerOwned: false, exchange: 'riyadh' });
    const params = { id: stock.id };
    const halt = { action: 'halt', reason: 'خبر جوهري ينتظر توضيح الشركة' } as const;
    expect((await rejection(auditor('adminOrderStock', { params, body: halt }))).code).toBe(
      'FORBIDDEN',
    );
    await finance('adminOrderStock', { params, body: halt });
    expect(await of()).toMatchObject({ status: 'halted', haltReason: halt.reason });
    expect((await rejection(finance('adminOrderStock', { params, body: halt }))).code).toBe(
      'STAGE_PASSED',
    );
    const player = await world.player('متابع', 1_000_000n);
    const page = await player.api('stock', { params });
    expect(page.stock.status).toBe('halted');
    expect(page.news[0]).toMatchObject({ kind: 'halt', body: halt.reason });
    await finance('adminOrderStock', { params, body: { ...halt, action: 'resume' } });
    expect((await of()).status).toBe('listed');

    const flag = randomUUID();
    await world.db
      .insertInto('stock_flags')
      .values({
        id: flag,
        world_id: player.me.world.id,
        stock_id: stock.id,
        kind: 'circular',
        pair_key: 'a:b',
        day_key: '2026-07-01',
        parties: json([{ kind: 'character', id: player.characterId, name: 'متابع' }]),
        shares: 400n,
        value_minor: 2_000_000n,
        trades: 4,
        created_at: world.clock.now(),
      })
      .execute();
    const input = {
      params: { id: flag },
      body: { outcome: 'cleared', note: 'بيع وشراء عادي في يوم واحد' } as const,
    };
    await finance('adminCloseStockFlag', input);
    expect((await rejection(finance('adminCloseStockFlag', input))).code).toBe('STAGE_PASSED');
    expect((await auditor('adminExchange', {})).flags[0]).toMatchObject({
      status: 'cleared',
      parties: ['متابع'],
      note: input.body.note,
    });
    const log = (await auditor('adminAudit', { query: {} })).items.map((item) => item.action);
    expect(log.slice(0, 3)).toEqual(['stock_flag.cleared', 'stock.resume', 'stock.halt']);
  });
});

describe('مؤشرات الاقتصاد', () => {
  it('تتسجل من الدفتر بعد نهاية اليوم مرة وحدة، والتحويل بين لاعبين ما ينحسب دخل', async () => {
    const giver = await world.player('مانح', 90_000n);
    const taker = await world.player('مستلم');
    await world.transfer(giver, taker, 40_000n);
    const worldId = giver.me.world.id;
    const held = async () => {
      const { minor } = await world.db
        .selectFrom('ledger_accounts')
        .select((eb) => eb.fn.sum<string>('balance_minor').as('minor'))
        .where('world_id', '=', worldId)
        .where('currency', '=', 'SAR')
        .where('kind', 'in', ['customer', 'company', 'club'])
        .executeTakeFirstOrThrow();
      return String(minor);
    };
    const day = civilDateKey(world.clock.now(), RIYADH);
    const endOfDay = await held();
    const midnight = nextDailyOccurrence(world.clock.now(), '00:00', RIYADH);
    world.clock.set(new Date(midnight.getTime() + 5 * 60_000).toISOString());
    // حركة بعد نص الليل تخص اليوم الجديد، حتى لو سبقت التسجيل.
    await world.fund(taker, 7_000n);
    while ((await runDueJobs(world.deps, 'economy')) > 0);
    const finance = await admin('finance');
    const report = await finance('adminEconomy', { query: { days: 1 } });
    expect(report.days).toEqual([
      { day, supplyMinor: endOfDay, activePlayers: expect.any(Number) },
    ]);
    expect(report.days[0]!.activePlayers).toBeGreaterThanOrEqual(2);
    expect(report.flows.find(({ kind }) => kind === 'transfer')?.netMinor).toBe('0');
    const net = report.flows.reduce((sum, { netMinor }) => sum + BigInt(netMinor), 0n);
    expect(net.toString()).toBe(endOfDay);
    // 20 مليون يومياً، و50 كل أسبوع، و500 كل شهر، و25 مليار كل سنة.
    expect(report.prizesPerDayMinor).toBe('11207436399');

    world.clock.advance({ hours: 24 });
    while ((await runDueJobs(world.deps, 'economy')) > 0);
    const again = await (await admin('auditor'))('adminEconomy', { query: { days: 30 } });
    expect(again.days).toHaveLength(2);
    expect(again.days[0]).toEqual(report.days[0]);
    const all = again.flows.reduce((sum, { netMinor }) => sum + BigInt(netMinor), 0n);
    expect(all.toString()).toBe(again.days[1]!.supplyMinor);

    const support = await admin('support');
    expect((await rejection(support('adminEconomy', { query: {} }))).code).toBe('FORBIDDEN');
  });
});

describe('المراقبة', () => {
  it('النظرة العامة والمطابقة على بيانات حقيقية', async () => {
    const owner = await admin('owner');
    const check = await owner('adminLedgerCheck', {});
    expect(check).toMatchObject({ drifted: [], unbalanced: [] });
    expect(check.accounts).toBeGreaterThan(0);
    const overview = await owner('adminOverview', {});
    expect(overview.lastReconciliation).toMatchObject({ drifted: 0, unbalanced: 0 });
    expect(overview.moneySupply[0]).toMatchObject({ currency: 'SAR', imbalanceMinor: '0' });
    expect(overview.players.total).toBeGreaterThan(0);
  });

  it('مهمة معطلة تظهر وتُعاد بسبب مسجل', async () => {
    const now = world.clock.now();
    const id = randomUUID();
    await world.db
      .insertInto('jobs')
      .values({
        id,
        kind: 'ledger.reconcile',
        dedupe_key: 'dead-one',
        payload: '{}' as never,
        run_at: now,
        created_at: now,
        status: 'dead',
        attempts: 8,
        last_error: 'انقطاع',
        finished_at: now,
      })
      .execute();
    const owner = await admin('owner');
    expect((await owner('adminJobs', { query: { status: 'dead' } })).jobs).toMatchObject([
      { id, lastError: 'انقطاع' },
    ]);
    await owner('adminRetryJob', { params: { id }, body: { reason: 'رجعت القاعدة للعمل' } });
    expect((await owner('adminJobs', { query: { status: 'dead' } })).jobs).toEqual([]);
  });
});
