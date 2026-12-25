import { randomUUID } from 'node:crypto';
import type { AdminRoleDto, ApiClient, CaseDetailsDto } from '@sumu/contracts';
import {
  basisPoints,
  DISTRICTS,
  JUSTICE_POLICY as policy,
  localMinor,
  SECTORS,
} from '@sumu/economy';
import { beforeEach, describe, expect, it } from 'vitest';
import { json, transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { setBalance as spend } from '../testing/fund.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { createAdmin } from './admin.ts';
import { addClaim } from './claims.ts';
import { addFine } from './government.ts';
import { character } from './party.ts';
import { addStock } from './stock.ts';
import { applyAccident, lockVehicle } from './vehicles.ts';

const world = useWorld();
const { work, pass, found, setCash, order, shopWith, shortCompany } = useBusiness(world);

const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;
const NOTE = 'هذا طلبي والسجل موجود عندكم';

const file = (
  player: TestPlayer,
  claim: CaseDetailsDto['claim'],
  subjectId: string,
  companyId?: string,
) => player.api('fileCase', { body: { claim, subjectId, companyId, statement: NOTE } }, once());
const read = (player: TestPlayer, id: string) => player.api('courtCase', { params: { id } });
const reply = (player: TestPlayer, id: string, admit = false) =>
  player.api('replyCase', { params: { id }, body: { admit, note: NOTE } }, once());
const accept = (player: TestPlayer, id: string) =>
  player.api('acceptVerdict', { params: { id } }, once());
const appeal = (player: TestPlayer, id: string) =>
  player.api('appealVerdict', { params: { id }, body: { note: NOTE } }, once());
const attach = (player: TestPlayer, id: string, kind: string, refId: string) =>
  player.api('addEvidence', { params: { id }, body: { kind, refId } }, once());

/** يمشي لموعد القضية التالي ويشغّل العامل. */
async function next(player: TestPlayer, id: string) {
  const { nextAt } = await read(player, id);
  world.clock.set(new Date(new Date(nextAt!).getTime() + 1_000).toISOString());
  await work();
  return read(player, id);
}

/** حوالتان متطابقتان خلال دقيقتين: الثانية بالغلط. */
async function doubled(amount = 50_000n, senderHas = 1_000_000n) {
  const sender = await world.player('سامي', senderHas);
  const receiver = await world.player('فواز');
  const first = await world.transfer(sender, receiver, amount);
  world.clock.advance({ minutes: 2 });
  const second = await world.transfer(sender, receiver, amount);
  return { sender, receiver, first, second };
}

/** عقد راتب يومي يصنع دخلاً موثقاً في الكشف. */
async function employ(player: TestPlayer, dailyMinor: bigint) {
  const now = world.clock.now();
  await world.db
    .insertInto('employment_contracts')
    .values({
      id: randomUUID(),
      world_id: player.me.world.id,
      character_id: player.characterId,
      employer_name: 'متجر الحي',
      job_title: 'بائع',
      daily_wage_minor: dailyMinor,
      currency: 'SAR',
      starts_at: now,
      paid_through: now,
      created_at: now,
    })
    .execute();
}

let adminCount = 0;
async function admin(...roles: AdminRoleDto[]): Promise<ApiClient> {
  adminCount += 1;
  const username = `jus_${roles[0]}_${adminCount}`;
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

describe('سير القضية (القسم 24)', () => {
  it('حوالة تكررت: رفع من السجل، وتبليغ، وأدلة، وحكم مسبب، وسداد مرة وحدة', async () => {
    const { sender, receiver, first, second } = await doubled();
    const { grounds } = await sender.api('justice', {});
    expect(grounds).toHaveLength(1);
    expect(grounds[0]).toMatchObject({
      claim: 'double_transfer',
      subjectId: second.id,
      against: 'فواز',
      askedMinor: '50000',
      courtName: 'المحكمة المالية',
    });
    const key = once();
    const input = {
      body: { claim: 'double_transfer' as const, subjectId: second.id, statement: NOTE },
    };
    const [one, two] = await Promise.all([
      sender.api('fileCase', input, key),
      sender.api('fileCase', input, key),
    ]);
    expect(two.id).toBe(one.id);
    expect(one).toMatchObject({ status: 'reply', side: 'plaintiff', myTurn: false });
    expect(await code(file(sender, 'double_transfer', second.id))).toBe('CASE_EXISTS');
    // السجل اللي انرفع عليه ما يرجع في المقترحات.
    expect((await sender.api('justice', {})).grounds).toHaveLength(0);

    const { items } = await receiver.api('notifications', { query: {} });
    expect(items.find((item) => item.kind === 'case_update')).toMatchObject({
      link: { type: 'module', id: 'courts', ref: one.id },
    });
    const seen = await read(receiver, one.id);
    expect(seen).toMatchObject({ side: 'defendant', myTurn: true });
    expect(seen.can).toMatchObject({ reply: true, withdraw: false, settle: true });

    // دليل ما يخصه مرفوض، وسجله الصحيح يدخل مرة وحدة.
    const other = await doubled(10_000n);
    expect(await code(attach(sender, one.id, 'transfer', other.first.id))).toBe('NOT_FOUND');
    const records = await sender.api('caseRecords', { params: { id: one.id } });
    expect(records.items.some((item) => item.id === first.id)).toBe(true);
    expect(records.items.some((item) => item.id === second.id)).toBe(false);
    await attach(sender, one.id, 'transfer', first.id);
    const filed = await attach(sender, one.id, 'transfer', first.id);
    expect(filed.evidence.map((item) => [item.side, item.kind])).toEqual([
      ['court', 'transfer'],
      ['plaintiff', 'transfer'],
    ]);

    const answered = await reply(receiver, one.id);
    expect(answered).toMatchObject({ status: 'hearing', reply: NOTE });
    expect(await code(reply(receiver, one.id))).toBe('STAGE_PASSED');
    const judged = await next(sender, one.id);
    expect(judged.status).toBe('judged');
    expect(judged.verdicts[0]).toMatchObject({ outcome: 'granted', awardMinor: '50000' });
    expect(judged.verdicts[0]!.reasons.join(' ')).toContain('بينهم 2 دقيقة');
    // الفائز كامل ما له استئناف، والمحكوم عليه يقدر يرضى.
    expect(await code(appeal(sender, one.id))).toBe('STAGE_PASSED');
    const enforcing = await accept(receiver, one.id);
    expect(enforcing).toMatchObject({ status: 'enforcing', side: 'defendant', myTurn: true });
    const [before, had] = [await world.balance(sender), await world.balance(receiver)];
    expect(
      await code(
        receiver.api('payVerdict', { params: { id: one.id }, body: { amountMinor: '1' } }, once()),
      ),
    ).toBe('PRICE_CHANGED');
    const pay = once();
    const paid = await Promise.all([
      receiver.api('payVerdict', { params: { id: one.id }, body: { amountMinor: '50000' } }, pay),
      receiver.api('payVerdict', { params: { id: one.id }, body: { amountMinor: '50000' } }, pay),
    ]);
    expect(paid[1]).toMatchObject({ status: 'closed', paidMinor: '50000' });
    expect(await world.balance(sender)).toBe(before + 50_000n);
    expect(await world.balance(receiver)).toBe(had - 50_000n);
    expect((await read(sender, one.id)).closeReason).toBe('تنفذ الحكم كامل');
  });

  it('من ما هو طرف ما يعرف بوجودها، وحسابه الخاص ما ينفع خصماً له', async () => {
    const { sender, receiver, second } = await doubled(20_000n);
    const stranger = await world.player('غريب');
    expect(await code(file(stranger, 'double_transfer', second.id))).toBe('NOT_FOUND');
    expect(await code(file(receiver, 'double_transfer', second.id))).toBe('NOT_FOUND');
    const opened = await file(sender, 'double_transfer', second.id);
    expect(await code(read(stranger, opened.id))).toBe('NOT_FOUND');
    expect(await code(reply(stranger, opened.id))).toBe('NOT_FOUND');
    expect(await code(attach(stranger, opened.id, 'transfer', second.id))).toBe('NOT_FOUND');
    expect(await code(reply(sender, opened.id))).toBe('STAGE_PASSED');
    // التنازل يقفلها، ويقدر يرفع من جديد.
    await sender.api('withdrawCase', { params: { id: opened.id } }, once());
    expect((await read(receiver, opened.id)).status).toBe('withdrawn');
    const again = await file(sender, 'double_transfer', second.id);
    expect(again.id).not.toBe(opened.id);
  });

  it('الإقرار يحكم بلحظتها، والسكوت يحكم من السجل بعد المهلة', async () => {
    const one = await doubled(30_000n);
    const opened = await file(one.sender, 'double_transfer', one.second.id);
    const admitted = await reply(one.receiver, opened.id, true);
    expect(admitted).toMatchObject({ status: 'enforcing', admitted: true, awardMinor: '30000' });

    const two = await doubled(40_000n);
    const silent = await file(two.sender, 'double_transfer', two.second.id);
    // بدون الحوالة الأولى في الملف: الحكم من الملف فقط، فينرفض.
    const hearing = await next(two.sender, silent.id);
    expect(hearing).toMatchObject({ status: 'hearing', reply: null });
    const judged = await next(two.sender, silent.id);
    expect(judged.verdicts[0]!.outcome).toBe('refused');
    // يستأنف ويضيف الدليل الناقص، فيتغير الحكم، والأول يبقى محفوظ.
    await appeal(two.sender, silent.id);
    expect(await code(appeal(two.receiver, silent.id))).toBe('STAGE_PASSED');
    await attach(two.sender, silent.id, 'transfer', two.first.id);
    const final = await next(two.sender, silent.id);
    expect(final.verdicts.map((item) => [item.level, item.outcome])).toEqual([
      [1, 'refused'],
      [2, 'granted'],
    ]);
    expect(final).toMatchObject({ status: 'enforcing', awardMinor: '40000' });
  });

  it('الاستئناف ما يضر من رفعه', async () => {
    const { sender, receiver, first, second } = await doubled(60_000n);
    const opened = await file(sender, 'double_transfer', second.id);
    await attach(sender, opened.id, 'transfer', first.id);
    await reply(receiver, opened.id);
    const judged = await next(receiver, opened.id);
    expect(judged.awardMinor).toBe('60000');
    await appeal(receiver, opened.id);
    const final = await next(receiver, opened.id);
    expect(final.verdicts[1]!.awardMinor).toBe('60000');
    expect(final.status).toBe('enforcing');
  });

  it('عاملان على نفس الجلسة: حكم واحد وتنفيذ واحد', async () => {
    const { sender, receiver, first, second } = await doubled(70_000n);
    const opened = await file(sender, 'double_transfer', second.id);
    await attach(sender, opened.id, 'transfer', first.id);
    await reply(receiver, opened.id);
    world.clock.advance({ minutes: policy.hearingMinutes + 1 });
    await Promise.all([work('a'), work('b')]);
    expect((await read(sender, opened.id)).verdicts).toHaveLength(1);
    world.clock.advance({ hours: policy.appealHours + 1 });
    await Promise.all([work('a'), work('b')]);
    expect((await read(sender, opened.id)).status).toBe('enforcing');
    const before = await world.balance(sender);
    world.clock.advance({ hours: policy.payHours + 1 });
    await Promise.all([work('a'), work('b')]);
    // التنفيذ من رصيده يترك الحد المحمي.
    const closed = await read(sender, opened.id);
    expect(closed).toMatchObject({ status: 'closed', paidMinor: '70000' });
    expect(await world.balance(sender)).toBe(before + 70_000n);
  });
});

describe('الصلح', () => {
  it('عرض يحل محل عرض، والمبلغ يندفع مع الموافقة، ومن يوافق ما يتحمل نقص رصيد العارض', async () => {
    const { sender, receiver, second } = await doubled(80_000n);
    const opened = await file(sender, 'double_transfer', second.id);
    const params = { id: opened.id };
    const offer = (player: TestPlayer, amountMinor: string) =>
      player.api('offerSettlement', { params, body: { amountMinor, note: NOTE } }, once());
    const answer = (player: TestPlayer, id: string, amountMinor: string, ok = true) =>
      player.api(
        'answerSettlement',
        { params: { ...params, settlementId: id }, body: { accept: ok, amountMinor } },
        once(),
      );
    expect(await code(offer(receiver, '90000'))).toBe('OUT_OF_RANGE');
    const low = await offer(receiver, '20000');
    expect((await sender.api('justice', {})).cases[0]!.myTurn).toBe(true);
    expect(await code(answer(receiver, low.settlement!.id, '20000'))).toBe('STAGE_PASSED');
    const high = await offer(receiver, '50000');
    expect(await code(answer(sender, low.settlement!.id, '20000'))).toBe('STAGE_PASSED');
    expect(await code(answer(sender, high.settlement!.id, '20000'))).toBe('PRICE_CHANGED');
    await spend(world.deps, receiver.characterId, 10_000n);
    expect(await code(answer(sender, high.settlement!.id, '50000'))).toBe('OTHER_FUNDS');
    await world.fund(receiver, 100_000n);
    const [before, had] = [await world.balance(sender), await world.balance(receiver)];
    const settled = await answer(sender, high.settlement!.id, '50000');
    expect(settled).toMatchObject({ status: 'settled', nextAt: null });
    expect(await world.balance(sender)).toBe(before + 50_000n);
    expect(await world.balance(receiver)).toBe(had - 50_000n);
    expect(await code(offer(receiver, '100'))).toBe('STAGE_PASSED');
  });

  it('المدعي يعرض أقل والمدعى عليه يوافق، والرفض يكمل القضية', async () => {
    const { sender, receiver, second } = await doubled(80_000n);
    const opened = await file(sender, 'double_transfer', second.id);
    const params = { id: opened.id };
    const first = await sender.api(
      'offerSettlement',
      { params, body: { amountMinor: '60000', note: NOTE } },
      once(),
    );
    const body = { accept: false, amountMinor: '60000' };
    const declined = await receiver.api(
      'answerSettlement',
      { params: { ...params, settlementId: first.settlement!.id }, body },
      once(),
    );
    expect(declined).toMatchObject({ status: 'reply', settlement: { status: 'declined' } });
  });
});

describe('التنفيذ', () => {
  it('رصيد ناقص: تحصيل يترك المحمي، وأثر ائتماني، ومنع سفر مؤقت بسببه ينرفع مع السداد', async () => {
    const { sender, receiver, first, second } = await doubled(400_000n, 2_000_000n);
    const opened = await file(sender, 'double_transfer', second.id);
    await attach(sender, opened.id, 'transfer', first.id);
    await reply(receiver, opened.id, true);
    await spend(world.deps, receiver.characterId, 90_000n);
    // قبل المهلة ما ينخصم شيء، وما فيه أي قيد.
    await pass(policy.payHours - 1, 1);
    expect(await world.balance(receiver)).toBe(90_000n);
    expect((await receiver.api('justice', {})).restrictions).toHaveLength(0);
    await pass(2, 1);
    expect(await world.balance(receiver)).toBe(50_000n);
    let view = await read(receiver, opened.id);
    expect(view).toMatchObject({ status: 'enforcing', paidMinor: '40000' });
    const credit = await receiver.api('credit', { query: {} });
    expect(credit.events.filter((event) => event.kind === 'verdict_unpaid')).toHaveLength(1);
    expect((await receiver.api('justice', {})).restrictions).toHaveLength(0);

    await pass(policy.banAfterHours + 6, 3);
    const { restrictions } = await receiver.api('justice', {});
    expect(restrictions).toHaveLength(1);
    expect(restrictions[0]).toMatchObject({ kind: 'travel', caseId: opened.id });
    expect(new Date(restrictions[0]!.endsAt).getTime()).toBeGreaterThan(
      world.clock.now().getTime(),
    );
    // القيد على السفر فقط: كشف الحساب والشكوى والتحويل شغالة.
    expect((await receiver.api('bankTransactions', { query: {} })).items.length).toBeGreaterThan(0);
    await world.fund(receiver, 1_000_000n);
    const left = BigInt(400_000n - 40_000n).toString();
    view = await receiver.api(
      'payVerdict',
      { params: { id: opened.id }, body: { amountMinor: left } },
      once(),
    );
    expect(view.status).toBe('closed');
    expect((await receiver.api('justice', {})).restrictions).toHaveLength(0);
  });

  it('انتهت المهلة القصوى بدون رصيد: القضية تنقفل بسبب واضح وما تلاحقه للأبد', async () => {
    const { sender, receiver, second } = await doubled(60_000n);
    const opened = await file(sender, 'double_transfer', second.id);
    await reply(receiver, opened.id, true);
    await spend(world.deps, receiver.characterId, 0n);
    await pass(policy.payHours + policy.enforceDays * 24 + 8, 6);
    const view = await read(sender, opened.id);
    expect(view).toMatchObject({ status: 'closed', paidMinor: '0' });
    expect(view.closeReason).toContain('المهلة القصوى');
  });

  it('حذف الحساب: المحكوم به يتحصّل أول، والمفتوح ينقفل عند الطرف الثاني', async () => {
    const { sender, receiver, second } = await doubled(60_000n);
    const opened = await file(sender, 'double_transfer', second.id);
    await reply(receiver, opened.id, true);
    const before = await world.balance(sender);
    await receiver.api(
      'deleteAccount',
      { body: { password: PASSWORD, confirm: 'احذف حسابي' } },
      once(),
    );
    expect(await world.balance(sender)).toBe(before + 60_000n);
    expect((await read(sender, opened.id)).status).toBe('closed');
    const other = await doubled(10_000n);
    const pending = await file(other.sender, 'double_transfer', other.second.id);
    await other.receiver.api(
      'deleteAccount',
      { body: { password: PASSWORD, confirm: 'احذف حسابي' } },
      once(),
    );
    expect((await read(other.sender, pending.id)).closeReason).toContain('ما عاد موجود');
  });
});

describe('دعاوى الشركات', () => {
  it('راتب متأخر: العامل يرفع، والحكم ذمة على الشركة تنسدد لصاحبها، وما تنقفل وعليها دعوى', async () => {
    const { owner, workers, company } = await shortCompany(300_000n);
    await pass(0.5);
    const worker = workers[0]!;
    const { grounds } = await worker.api('justice', {});
    const ground = grounds.find((item) => item.claim === 'wages')!;
    expect(ground).toMatchObject({ against: company.name, courtName: 'المحكمة العمالية' });
    const opened = await file(worker, 'wages', ground.subjectId);
    // صاحب الشركة يردّ باسمها، وما يقدر يقفلها هرباً من القضية.
    const { cases } = await owner.api('justice', {});
    expect(cases[0]).toMatchObject({ id: opened.id, side: 'defendant', companyId: company.id });
    const closing = await owner
      .api('propose', { params: { id: company.id }, body: { kind: 'close' } }, once())
      .then(() => 'closed')
      .catch((error: { code?: string }) => error.code);
    expect(closing).toBe('CASE_OPEN');
    await reply(owner, opened.id);
    const judged = await next(worker, opened.id);
    const award = BigInt(judged.awardMinor!);
    expect(award).toBe(BigInt(ground.askedMinor));
    await accept(owner, opened.id);
    await setCash(company.id, 5_000_000n);
    const before = await world.balance(worker);
    const left = await read(owner, opened.id);
    const paid = await owner.api(
      'payVerdict',
      { params: { id: opened.id }, body: { amountMinor: award.toString() } },
      once(),
    );
    expect(left.status).toBe('enforcing');
    expect(paid.status).toBe('closed');
    expect(await world.balance(worker)).toBe(before + award);
    const claims = await world.db
      .selectFrom('company_claims')
      .select(['kind', 'status'])
      .where('company_id', '=', company.id)
      .where((eb) => eb.or([eb('case_id', '=', opened.id), eb('id', '=', ground.subjectId)]))
      .execute();
    expect(claims.map((item) => item.status)).toEqual(['paid', 'paid']);
  });

  it('إيجار متأخر: التنفيذ الجبري من خزينة الشركة، والصلح يشطب الباقي', async () => {
    const owner = await world.player('مستأجر', 60_000_000n);
    const landlord = await world.player('مؤجر');
    const company = await found(owner, 'tech', 10_000_000n);
    const rent = (amountMinor: bigint) =>
      transact(world.deps, async (trx) => {
        await addClaim(
          trx,
          world.deps,
          { id: company.id, world_id: owner.me.world.id },
          {
            kind: 'rent',
            subject: 'إيجار مكتب',
            amountMinor,
            creditor: character(landlord.characterId),
            dueAt: world.clock.now(),
          },
        );
        return trx
          .selectFrom('company_claims')
          .select('id')
          .where('company_id', '=', company.id)
          .where('status', '=', 'open')
          .orderBy('created_at', 'desc')
          .limit(1)
          .executeTakeFirstOrThrow();
      });
    await setCash(company.id, 0n);
    const first = await rent(200_000n);
    const opened = await file(landlord, 'rent', first.id);
    await reply(owner, opened.id, true);
    const before = await world.balance(landlord);
    await setCash(company.id, 1_000_000n);
    await pass(policy.payHours + 1, 1);
    const closed = await read(landlord, opened.id);
    expect(closed).toMatchObject({ status: 'closed', awardMinor: '210000', paidMinor: '210000' });
    expect(await world.balance(landlord)).toBe(before + 210_000n);

    await setCash(company.id, 0n);
    const second = await rent(300_000n);
    const again = await file(landlord, 'rent', second.id);
    const offered = await landlord.api(
      'offerSettlement',
      { params: { id: again.id }, body: { amountMinor: '250000', note: NOTE } },
      once(),
    );
    await setCash(company.id, 400_000n);
    const had = await world.balance(landlord);
    await owner.api(
      'answerSettlement',
      {
        params: { id: again.id, settlementId: offered.settlement!.id },
        body: { accept: true, amountMinor: '250000' },
      },
      once(),
    );
    expect(await world.balance(landlord)).toBe(had + 250_000n);
    const { status, paid_minor } = await world.db
      .selectFrom('company_claims')
      .select(['status', 'paid_minor'])
      .where('id', '=', second.id)
      .executeTakeFirstOrThrow();
    expect([status, paid_minor]).toEqual(['written_off', 250_000n]);
  });

  it('شحنة دولية متأخرة وتالفة: المورد يرد من سجله، والتعويض يوصل خزينة الشركة', async () => {
    const owner = await world.player('مستورد', 80_000_000n);
    const { company, branch } = await shopWith(owner, 'headphones', 1);
    const { shipment } = await order(owner, branch.id, 'headphones', 40, 'international');
    await pass(30, 1);
    await world.db
      .updateTable('shipments')
      .set({ delay_minutes: 285, damaged: 10, insured: false })
      .where('id', '=', shipment.id)
      .execute();
    const row = await world.db
      .selectFrom('shipments')
      .selectAll()
      .where('id', '=', shipment.id)
      .executeTakeFirstOrThrow();
    expect(await code(file(owner, 'shipment', shipment.id))).toBe('NOT_FOUND');
    const opened = await file(owner, 'shipment', shipment.id, company.id);
    expect(opened).toMatchObject({ companyId: company.id, defendant: row.seller_name });
    expect(opened.can.settle).toBe(false);
    const cash = async () =>
      BigInt((await owner.api('company', { params: { id: company.id } })).cashMinor!);
    const hearing = await next(owner, opened.id);
    expect(hearing.reply).toContain('السجل');
    const judged = await next(owner, opened.id);
    const expected =
      row.shipping_minor / 2n + (row.goods_minor * 10n) / 40n - basisPoints(row.goods_minor, 200n);
    expect(BigInt(judged.awardMinor!)).toBe(expected);
    expect(judged.status).toBe('judged');
    const before = await cash();
    const closed = await accept(owner, opened.id);
    expect(closed).toMatchObject({ status: 'closed', paidMinor: expected.toString() });
    expect(await cash()).toBe(before + expected);
  });
});

describe('دعاوى المركبات والمخالفات والتمويل', () => {
  async function soldCar(detail: string, before: 'accident' | 'clean') {
    const seller = await world.player('بائع سيارة', 60_000_000n);
    const buyer = await world.player('مشتري سيارة', 60_000_000n);
    const market = await seller.api('vehicleMarket', {});
    const offer = market.items.find((item) => item.model === 'tuwaiq')!;
    const car = await seller.api(
      'buyVehicle',
      { body: { model: 'tuwaiq', colour: market.colours[0]!, totalMinor: offer.totalMinor } },
      once(),
    );
    world.clock.advance({ hours: 2 });
    if (before === 'accident') {
      await transact(world.deps, async (trx) => {
        const row = await lockVehicle(trx, car.id);
        await applyAccident(trx, world.deps, row, 200_000, `test:${car.id}`, world.clock.now());
      });
    }
    world.clock.advance({ hours: 1 });
    const listing = await seller.api(
      'createListing',
      {
        body: {
          kind: 'vehicle',
          assetId: car.id,
          quantity: 1,
          unitMinor: '10000000',
          negotiable: false,
          detail,
        },
      },
      once(),
    );
    const seen = await buyer.api('vehicle', { params: { id: car.id } });
    await buyer.api(
      'buyListing',
      { params: { id: listing.id }, body: { quantity: 1, unitMinor: '10000000' } },
      once(),
    );
    const trade = await world.db
      .selectFrom('trades')
      .select('id')
      .where('listing_id', '=', listing.id)
      .executeTakeFirstOrThrow();
    return { seller, buyer, car, seen, tradeId: trade.id };
  }

  it('حادث مخفي: ما يظهر قبل الفحص، والحكم يحتاج سجله في الملف', async () => {
    const { seller, buyer, car, seen, tradeId } = await soldCar('نظيفة وعلى الشرط', 'accident');
    expect(seen.fullHistory).toBe(false);
    expect(seen.history.some((item) => item.kind === 'accident')).toBe(false);
    const { grounds } = await buyer.api('justice', {});
    expect(grounds[0]).toMatchObject({ claim: 'hidden_accident', subjectId: tradeId });
    const opened = await file(buyer, 'hidden_accident', tradeId);
    const { items } = await buyer.api('caseRecords', { params: { id: opened.id } });
    const accident = items.find((item) => item.title === 'سجل حادث')!;
    await attach(buyer, opened.id, accident.kind, accident.id);
    await reply(seller, opened.id);
    const judged = await next(buyer, opened.id);
    expect(judged.awardMinor).toBe('2000000');
    expect(judged.verdicts[0]!.outcome).toBe('partial');
    expect((await seller.api('vehicle', { params: { id: car.id } })).fullHistory).toBe(false);
  });

  it('إعلان ذكر الحادث: الدعوى تنرفض والسبب مكتوب', async () => {
    const { seller, buyer, tradeId } = await soldCar('فيها حادث خفيف من ورا', 'accident');
    const opened = await file(buyer, 'hidden_accident', tradeId);
    const { items } = await buyer.api('caseRecords', { params: { id: opened.id } });
    const accident = items.find((item) => item.title === 'سجل حادث')!;
    await attach(buyer, opened.id, accident.kind, accident.id);
    await reply(seller, opened.id);
    const judged = await next(buyer, opened.id);
    expect(judged.verdicts[0]).toMatchObject({ outcome: 'refused', awardMinor: '0' });
    expect(judged.verdicts[0]!.reasons[0]).toContain('ذكر الحادث');
  });

  it('غرامة تأخير والرصيد كان يكفي: الحكم يرجعها، واللي رصيده ناقص ترفض دعواه', async () => {
    const lateLoan = async (name: string, had: bigint) => {
      const player = await world.player(name, 300_000n);
      await employ(player, 90_000n);
      world.clock.advance({ hours: 25 });
      await work();
      const lender = (await player.api('banks', {})).items.find((item) => item.name === 'بنك سمو')!;
      const quote = await player.api('quoteLoan', {
        body: { product: 'personal', bankId: lender.id, days: 14, amountMinor: '60000' },
      });
      const loan = await player.api(
        'signLoan',
        { params: { id: quote.id }, body: { version: quote.version } },
        once(),
      );
      // الغرامة تنكتب والرصيد مثل ما هو في الدفتر: الأول معه المبلغ، والثاني لا.
      await spend(world.deps, player.characterId, had);
      world.clock.advance({ minutes: 1 });
      await world.db
        .updateTable('loan_instalments')
        .set({ due_at: world.clock.now(), status: 'late', late_fee_minor: 500n })
        .where('loan_id', '=', loan.id)
        .where('no', '=', 1)
        .execute();
      world.clock.advance({ minutes: 1 });
      return { player, id: loan.id };
    };
    const right = await lateLoan('رصيده كافي', 200_000n);
    const opened = await file(right.player, 'late_fee', right.id);
    expect(opened.can.settle).toBe(false);
    // الحكم الكامل على جهة نظام يتنفذ مع صدوره، بدون انتظار قبول.
    const verdict = async (player: TestPlayer, id: string) => {
      let view = await next(player, id);
      for (let step = 0; step < 3 && view.verdicts.length === 0; step += 1) {
        view = await next(player, id);
      }
      return view;
    };
    expect(await verdict(right.player, opened.id)).toMatchObject({
      status: 'closed',
      awardMinor: '500',
    });
    const fee = async (loanId: string) =>
      (
        await world.db
          .selectFrom('loan_instalments')
          .select('late_fee_minor')
          .where('loan_id', '=', loanId)
          .where('no', '=', 1)
          .executeTakeFirstOrThrow()
      ).late_fee_minor;
    expect(await fee(right.id)).toBe(0n);

    const wrong = await lateLoan('رصيده ناقص', 100n);
    const other = await file(wrong.player, 'late_fee', wrong.id);
    expect((await verdict(wrong.player, other.id)).verdicts).toMatchObject([
      { outcome: 'refused', awardMinor: '0' },
    ]);
    expect(await fee(wrong.id)).toBe(500n);
  });

  it('مخالفة بهامش الجهاز تنلغي بالمحكمة، والواضحة تبقى', async () => {
    const player = await world.player('سائق', 5_000_000n);
    const fineAt = async (speed: number) => {
      const id = await transact(world.deps, async (trx) => {
        await addFine(
          trx,
          world.deps,
          { worldId: player.me.world.id, characterId: player.characterId },
          {
            kind: 'speed',
            subject: `سرعة ${speed}`,
            amountMinor: 30_000n,
            sourceKey: `test:${randomUUID()}`,
            evidence: { cameraChecked: true, speed, limit: 120 },
          },
        );
        return trx
          .selectFrom('fines')
          .select('id')
          .where('character_id', '=', player.characterId)
          .where('subject', '=', `سرعة ${speed}`)
          .executeTakeFirstOrThrow();
      });
      expect(await code(file(player, 'fine_review', id.id))).toBe('NOT_FOUND');
      await player.api('disputeFine', { params: { id: id.id }, body: { note: NOTE } });
      world.clock.advance({ minutes: 6 });
      await work();
      return id.id;
    };
    const [near, far] = [await fineAt(133), await fineAt(165)];
    const first = await file(player, 'fine_review', near);
    const second = await file(player, 'fine_review', far);
    await pass(1, 0.25);
    const won = await read(player, first.id);
    expect(won).toMatchObject({ status: 'closed', awardMinor: '30000', paidMinor: '30000' });
    const lost = await read(player, second.id);
    expect(lost.verdicts[0]).toMatchObject({ outcome: 'refused' });
    const { fines } = await player.api('government', {});
    expect(fines.find((item) => item.id === near)!.status).toBe('cancelled');
    expect(fines.find((item) => item.id === far)!.status).toBe('open');
  });
});

describe('الأمن: بلاغ ← تحقيق ← مراجعة ← قرار', () => {
  const report = (
    player: TestPlayer,
    category: 'market' | 'unpaid' | 'abuse' | 'privacy' | 'spam',
    target: TestPlayer,
  ) =>
    player.api(
      'fileReport',
      {
        body: {
          category,
          target: { kind: 'character', publicNo: target.publicNo },
          note: NOTE,
        },
      },
      once(),
    );
  let target: TestPlayer;
  let reporter: TestPlayer;
  beforeEach(async () => {
    target = await world.player('مبلغ عنه', 90_000_000n);
    reporter = await world.player('مبلّغ');
  });

  it('البلاغ وحده ما يقيّد أحد، والتحقيق يقفله بسببه، والاعتراض يوصله لمشرف', async () => {
    expect(await code(report(target, 'market', target))).toBe('OWN_SIDE');
    const filed = await report(reporter, 'market', target);
    expect(filed).toMatchObject({ status: 'investigating', track: 'world', canAppeal: false });
    expect(await code(report(reporter, 'market', target))).toBe('CASE_EXISTS');
    expect((await target.api('justice', {})).restrictions).toHaveLength(0);
    world.clock.advance({ minutes: policy.investigationMinutes + 1 });
    await work();
    const { reports } = await reporter.api('justice', {});
    expect(reports[0]).toMatchObject({ status: 'dismissed', canAppeal: true });
    expect(reports[0]!.decision).toContain('٣٠ يوم');
    await reporter.api('appealReport', { params: { id: filed.id }, body: { note: NOTE } });
    expect(
      await code(reporter.api('appealReport', { params: { id: filed.id }, body: { note: NOTE } })),
    ).toBe('STAGE_PASSED');
    const support = await admin('support');
    const { items } = await support('adminReports', { query: {} });
    expect(items.find((item) => item.id === filed.id)).toMatchObject({
      status: 'review',
      appealNote: NOTE,
      reporter: { publicNo: reporter.publicNo },
    });
    // المبلَّغ عنه ما يعرف من بلّغ ولا وش انكتب.
    expect(JSON.stringify(await target.api('justice', {}))).not.toContain(filed.reference);
  });

  it('الحساس ما يشوفه إلا صاحب صلاحيته، والإيقاف بمدة ومن صاحب صلاحية الإيقاف', async () => {
    const secret = await report(reporter, 'privacy', target);
    const open = await report(reporter, 'abuse', target);
    const [support, content, owner] = [
      await admin('support'),
      await admin('content'),
      await admin('owner'),
    ];
    const ids = async (api: ApiClient) =>
      (await api('adminReports', { query: {} })).items.map((item) => item.id);
    expect(await ids(support)).not.toContain(secret.id);
    expect(await ids(owner)).toContain(secret.id);
    const decide = (api: ApiClient, id: string, body: object) =>
      api('adminDecideReport', { params: { id }, body: { note: NOTE, ...body } as never });
    expect(await code(decide(support, secret.id, { action: 'dismiss' }))).toBe('NOT_FOUND');
    expect(await code(decide(support, open.id, { action: 'suspension', days: 2 }))).toBe(
      'FORBIDDEN',
    );
    // عقوبات القصة ما تنفع لمخالفة منصة.
    expect(await code(decide(content, open.id, { action: 'case', valueMinor: '100' }))).toBe(
      'VALIDATION',
    );
    await decide(content, open.id, { action: 'suspension', days: 2 });
    expect(await code(decide(content, open.id, { action: 'dismiss' }))).toBe('STAGE_PASSED');
    expect(await code(target.api('home', {}))).toBe('ACCOUNT_SUSPENDED');
    const { reports } = await reporter.api('justice', {});
    expect(reports.find((item) => item.id === open.id)).toMatchObject({ status: 'acted' });
    world.clock.advance({ hours: 49 });
    await work();
    const log = await (await admin('owner'))('adminAudit', { query: {} });
    expect(log.items.some((item) => item.action === 'report.suspension')).toBe(true);
  });

  it('تداول مخالف أكده مشرف: قضية جزائية وعقوبة مؤقتة بعد الرد، والاستئناف يناسبها مع القدرة', async () => {
    const partner = await world.player('شريكه', 2_000_000n);
    const stock = await world.db
      .selectFrom('stocks')
      .select(['id', 'world_id'])
      .where('world_id', '=', target.me.world.id)
      .limit(1)
      .executeTakeFirstOrThrow();
    const flagId = randomUUID();
    await world.db
      .insertInto('stock_flags')
      .values({
        id: flagId,
        world_id: stock.world_id,
        stock_id: stock.id,
        kind: 'circular',
        pair_key: flagId,
        day_key: '2026-07-01',
        parties: json([
          { kind: 'character', id: target.characterId, name: 'مبلغ عنه' },
          { kind: 'character', id: partner.characterId, name: 'شريكه' },
        ]),
        shares: 1_000n,
        value_minor: 60_000_000n,
        trades: 6,
        note: null,
        created_at: world.clock.now(),
        closed_at: null,
      })
      .execute();
    // بلاغ لاعب والرصد ما بعد انراجع: ينتظر المشرف، وما فيه قيد.
    await report(reporter, 'market', target);
    world.clock.advance({ minutes: policy.investigationMinutes + 1 });
    await work();
    expect((await reporter.api('justice', {})).reports[0]!.status).toBe('review');
    expect((await target.api('justice', {})).restrictions).toHaveLength(0);

    const owner = await admin('owner');
    await owner('adminCloseStockFlag', {
      params: { id: flagId },
      body: { outcome: 'confirmed', note: 'صفقات دائرية واضحة' },
    });
    const [mine] = (await target.api('justice', {})).cases;
    expect(mine).toMatchObject({ claim: 'conduct', plaintiff: 'النيابة العامة', status: 'reply' });
    expect((await target.api('justice', {})).restrictions).toHaveLength(0);
    const theirs = (await partner.api('justice', {})).cases[0]!;
    await reply(target, mine!.id);
    await reply(partner, theirs.id);
    const judged = await next(target, mine!.id);
    expect(judged.verdicts[0]!.penalty).toEqual({
      fineMinor: '3000000',
      tradeBanDays: 3,
      custodyHours: 0,
    });
    // حتى الآن ما فيه منع: الحكم ما صار نهائي.
    expect((await target.api('justice', {})).restrictions).toHaveLength(0);
    await accept(target, mine!.id);
    const { restrictions } = await target.api('justice', {});
    expect(restrictions).toMatchObject([{ kind: 'trade', caseId: mine!.id }]);
    const { fines } = await target.api('government', {});
    expect(fines[0]).toMatchObject({ amountMinor: '3000000', status: 'open' });
    // شريكه رصيده أقل: الاستئناف ينزل الغرامة لعُشر أمواله، وما يزيدها.
    await appeal(partner, theirs.id);
    const lighter = await next(partner, theirs.id);
    expect(BigInt(lighter.verdicts[1]!.awardMinor)).toBeLessThan(3_000_000n);
    expect(BigInt(lighter.verdicts[1]!.awardMinor)).toBeGreaterThanOrEqual(50_000n);
    expect(lighter.status).toBe('closed');
    // المدة تنتهي لحالها.
    world.clock.advance({ hours: 24 * 3 + 1 });
    await work();
    expect((await target.api('justice', {})).restrictions).toHaveLength(0);
  });

  it('سداد الأحكام: بلاغ عن حكم تحت التنفيذ ينحفظ بشرح، والتكرار بعد المهلة يصير قضية', async () => {
    const senders = [await doubled(150_000n), await doubled(150_000n)];
    const debtor = senders[0]!.receiver;
    for (const [index, item] of senders.entries()) {
      const receiver = index === 0 ? debtor : item.receiver;
      const opened = await file(item.sender, 'double_transfer', item.second.id);
      await reply(receiver, opened.id, true);
      await spend(world.deps, receiver.characterId, 0n);
      if (index === 1) {
        // نفس المدين: ننقل القضية الثانية عليه بدل ما نعيد كل الخطوات.
        await world.db
          .updateTable('court_cases')
          .set({ defendant_id: debtor.characterId })
          .where('id', '=', opened.id)
          .execute();
      }
    }
    const early = await report(reporter, 'unpaid', debtor);
    world.clock.advance({ minutes: policy.investigationMinutes + 1 });
    await work();
    const { reports } = await reporter.api('justice', {});
    expect(reports.find((item) => item.id === early.id)!.decision).toContain('التنفيذ الآلي');
    await pass(policy.payHours + policy.enforceDays * 24 + 8, 6);
    const again = await report(reporter, 'unpaid', debtor);
    world.clock.advance({ minutes: policy.investigationMinutes + 1 });
    await work();
    const done = (await reporter.api('justice', {})).reports.find((item) => item.id === again.id)!;
    expect(done.status).toBe('acted');
    const cases = (await debtor.api('justice', {})).cases;
    expect(cases.some((item) => item.claim === 'conduct')).toBe(true);
  });
});

describe('سلسلة بين مدينتين (قبول المرحلة الرابعة)', () => {
  it('عقد وتمويل وشحنة واعتراض وتسوية بين الرياض وجدة، وكل ريال له طرفين', async () => {
    const buyer = await world.player('تاجر الرياض', 40_000_000n);
    const seller = await world.player('مورد جدة', 60_000_000n);

    // ١) الرياض: شركة وفرع. جدة: يسافر المورد ويأسس شركته هناك.
    const to = await shopWith(buyer, 'shoes', 1);
    const { flights } = await seller.api('travelOptions', { params: { id: 'jeddah' } });
    const cabin = flights[0]!.cabins.find((item) => item.id === 'economy')!;
    await seller.api(
      'bookTrip',
      {
        body: {
          kind: 'flight',
          key: flights[0]!.key,
          cabin: 'economy',
          priceMinor: cabin.priceMinor,
        },
      },
      once(),
    );
    await pass(8, 0.5);
    const company = await found(seller, 'trade', 20_000_000n, 'مورد جدة');
    const branch = await seller.api(
      'openBranch',
      {
        params: { id: company.id },
        body: {
          name: 'مستودع جدة',
          districtId: DISTRICTS.find((item) => item.cityId === 'jeddah')!.id,
          setupMinor: localMinor(SECTORS.trade.equipment, 'jeddah').toString(),
        },
      },
      once(),
    );
    await pass(0.25);
    await transact(world.deps, (trx) =>
      addStock(trx, world.deps, {
        worldId: seller.me.world.id,
        companyId: company.id,
        branchId: branch.id,
        goodId: 'headphones',
        units: 200,
        costMinor: 2_000_000n,
        quality: 70,
      }),
    );

    // ٢) تمويل موقّع بشروطه من البنك لصاحب شركة الرياض.
    await employ(buyer, 390_000n);
    world.clock.advance({ hours: 26 });
    await work();
    const { products } = await buyer.api('financing', { query: {} });
    const personal = products.find((item) => item.id === 'personal')!;
    const quote = await buyer.api('quoteLoan', {
      body: {
        product: 'personal',
        bankId: personal.lenders[0]!.bankId,
        days: 7,
        amountMinor: personal.maxMinor!,
      },
    });
    expect(quote.checks.filter((item) => !item.met)).toEqual([]);
    const signed = await buyer.api(
      'signLoan',
      { params: { id: quote.id }, body: { version: quote.version } },
      once(),
    );

    // ٣) صفقة بين الشركتين، وشحنتها من جدة للرياض برقم واحد عند الطرفين.
    const row = (await seller.api('branch', { params: { id: branch.id } })).stock.find(
      (item) => item.goodId === 'headphones',
    )!;
    const listing = await seller.api(
      'createListing',
      {
        body: {
          kind: 'stock',
          assetId: row.id,
          quantity: 50,
          unitMinor: '15000',
          negotiable: false,
          companyId: company.id,
        },
      },
      once(),
    );
    await buyer.api(
      'buyListing',
      {
        params: { id: listing.id },
        body: {
          quantity: 50,
          unitMinor: '15000',
          companyId: to.company.id,
          branchId: to.branch.id,
        },
      },
      once(),
    );
    const shipment = (await buyer.api('shipments', {})).items.find(
      (item) => item.kind === 'trade',
    )!;
    expect(shipment.status).toBe('transit');
    await buyer.api('updateBranch', { params: { id: to.branch.id }, body: { paused: true } });
    await pass(24, 0.5);
    const arrived = (await buyer.api('shipments', {})).items.find(
      (item) => item.id === shipment.id,
    )!;
    expect(arrived.status).toBe('received');

    // ٤) أجرة التحميل انرسلت مرتين بالغلط، والمورد يعترض.
    const first = await world.transfer(buyer, seller, 90_000n);
    world.clock.advance({ minutes: 1 });
    const second = await world.transfer(buyer, seller, 90_000n);
    const opened = await file(buyer, 'double_transfer', second.id);
    await attach(buyer, opened.id, 'transfer', first.id);
    const objected = await reply(seller, opened.id);
    expect(objected.status).toBe('hearing');

    // ٥) تسوية موثقة تقفل القضية، والقسط الأول ينسد بوقته.
    const offered = await seller.api(
      'offerSettlement',
      { params: { id: opened.id }, body: { amountMinor: '80000', note: NOTE } },
      once(),
    );
    const before = await world.balance(buyer);
    const settled = await buyer.api(
      'answerSettlement',
      {
        params: { id: opened.id, settlementId: offered.settlement!.id },
        body: { accept: true, amountMinor: '80000' },
      },
      once(),
    );
    expect(settled.status).toBe('settled');
    expect(await world.balance(buyer)).toBe(before + 80_000n);
    world.clock.set(
      new Date(
        new Date((await buyer.api('loan', { params: { id: signed.id } })).nextDueAt!).getTime() +
          60_000,
      ).toISOString(),
    );
    await work();
    expect((await buyer.api('loan', { params: { id: signed.id } })).daysPaid).toBeGreaterThan(0);
  });
});
