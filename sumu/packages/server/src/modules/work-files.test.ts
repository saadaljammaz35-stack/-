/** ملف الموظف (القسمان 13 و14): الحضور والإجازة والزيادة والخصم والعروض والتقييم والفصل. */
import { commissionMinor, dismissalMinor, overtimeMinor } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { book } from './books.ts';

const world = useWorld();
const { work, found, open, hire, setCash } = useBusiness(world);

const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;
/** يوم ساعته بتوقيت الرياض. */
const at = async (day: string, hour: number, minute = 0) => {
  world.clock.set(
    new Date(
      Date.parse(`${day}T00:00:00Z`) + (hour - 3) * 3_600_000 + minute * 60_000,
    ).toISOString(),
  );
  await work();
};
const today = () =>
  new Date(world.clock.now().getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
const next = (day: string, by = 1) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

/** شركة وفرع مفتوح صباح يوم جديد، فكل اختبار يبدأ من نفس الساعة. */
async function cafe(name: string) {
  await at(next(today()), 8);
  const owner = await world.player(`مالك ${name}`, 40_000_000n);
  const company = await found(owner, 'food', 30_000_000n, name);
  const branch = await open(owner, company.id, 'food', 'riyadh_malaz');
  return { owner, company, branch };
}

const details = (player: TestPlayer, id: string) => player.api('contract', { params: { id } });
const fileOf = (owner: TestPlayer, id: string) => owner.api('employeeFile', { params: { id } });
const patch = (id: string, set: { paid_days?: number }) =>
  world.db.updateTable('employment_contracts').set(set).where('id', '=', id).execute();
const moveTo = (player: TestPlayer, city: string) =>
  world.db
    .updateTable('characters')
    .set({ city_id: city })
    .where('id', '=', player.characterId)
    .execute();

async function join(worker: TestPlayer, openingId: string) {
  const application = await worker.api('applyForJob', { body: { openingId } }, once());
  world.clock.advance({ seconds: 30 });
  const { answer } = await world.db
    .selectFrom('job_applications')
    .select('answer')
    .where('id', '=', application.id)
    .executeTakeFirstOrThrow();
  const offer = await worker.api('interview', {
    params: { id: application.id },
    body: { option: answer },
  });
  return worker.api(
    'acceptOffer',
    { params: { id: offer.id }, body: { leaveCurrent: false } },
    once(),
  );
}

describe('شروط العقد والكشف (القسم 14)', () => {
  it('الحد الأدنى للأجر والبدلات والعمولة والتأمين تنكتب وتنصرف سطر سطر', async () => {
    const { owner, company, branch } = await cafe('شروط');
    const worker = await world.player('بدر', 1_000_000n);
    const body = {
      title: 'باريستا أول',
      branchId: branch.id,
      dailyWageMinor: '40000',
      seats: 1,
      shift: [9, 18] as [number, number],
      housingMinor: '6000',
      transportMinor: '4000',
      commissionBps: 100,
    };
    const post = (over: Partial<typeof body>) =>
      owner.api('postJob', { params: { id: company.id }, body: { ...body, ...over } });
    const low = await rejection(post({ dailyWageMinor: '17999' }));
    expect([low.code, low.details]).toEqual(['WAGE_TOO_LOW', { minMinor: '18000' }]);
    expect(await code(post({ housingMinor: '39000' }))).toBe('VALIDATION');
    const contract = await join(worker, (await post({})).id);
    expect(contract).toMatchObject({ dailyWageMinor: '40000', allowanceMinor: '10000' });
    const { file } = await details(worker, contract.id);
    expect(file).toMatchObject({
      housingMinor: '6000',
      transportMinor: '4000',
      commissionBps: 100,
      insured: true,
      claims: [],
    });

    // التأمين منفعة عينية: نصف سعر خدمات الصحة، وما يدخل في الكشف.
    const perk = async (player: TestPlayer) =>
      (await player.api('perks', {})).items.find((item) => item.kind === 'health')!;
    const [covered, full] = [await perk(worker), await perk(owner)];
    expect(covered.covered).toBe(true);
    expect(full.covered).toBe(false);
    expect(BigInt(covered.priceMinor)).toBe(BigInt(full.priceMinor) - BigInt(full.priceMinor) / 2n);

    // عمولة مبيعات يوم كامل تنزل في كشف اليوم اللي بعده، وعليها سقف.
    const start = today();
    await transact(world.deps, (trx) =>
      book(
        trx,
        { worldId: owner.me.world.id, companyId: company.id, branchId: branch.id },
        new Date(`${next(start)}T10:00:00Z`),
        'sales',
        900_000n,
      ),
    );
    await at(next(start), 21, 1);
    await at(next(start, 2), 21, 1);
    const [slip, before] = (await details(worker, contract.id)).payslips;
    expect(before).toMatchObject({ baseMinor: '40000', extraMinor: '0', lines: [] });
    const commission = commissionMinor(900_000n, 100, 40_000n);
    expect(commission).toBe(9_000n);
    expect(slip).toMatchObject({
      baseMinor: '40000',
      allowanceMinor: '10000',
      transportMinor: '4000',
      extraMinor: '9000',
      deductionMinor: '0',
      dueMinor: '59000',
      paidMinor: '59000',
      attendance: 'present',
    });
    expect(slip!.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['commission', '9000'],
    ]);
  }, 120_000);
});

describe('الحضور والخصم المسبب (القسمان 13 و14)', () => {
  it('الغياب من المكان مو من إقفال التطبيق، والخصم يلزمه سجل وله سقف واعتراض', async () => {
    const { owner, company, branch } = await cafe('حضور');
    const worker = await world.player('ماجد');
    const contract = await hire(owner, worker, company.id, branch.id, '60000');
    const attend = (action: 'in' | 'out') =>
      worker.api('attend', { params: { id: contract.id }, body: { action } });
    const first = next(today());

    // تسجيل وقت الوردية ينقبل ويتكرر بلا أثر، وخارجها ما ينقبل.
    await at(first, 10);
    expect(await code(attend('out'))).toBe('STAGE_PASSED');
    await attend('in');
    await attend('in');
    expect((await details(worker, contract.id)).file.today).toMatchObject({
      status: 'present',
      canCheckIn: false,
      canCheckOut: true,
    });
    await attend('out');
    await at(first, 21, 1);

    // يوم ثاني ما فتح التطبيق أبداً: حاضر. ويوم ثالث برّا المدينة: غايب، وراتبه كامل.
    const second = next(first);
    await at(second, 20);
    expect(await code(attend('in'))).toBe('SHIFT_OVER');
    await at(second, 21, 1);
    const third = next(second);
    await moveTo(worker, 'jeddah');
    await at(third, 12);
    expect(await code(attend('in'))).toBe('WRONG_CITY');
    const { employees } = await owner.api('company', { params: { id: company.id } });
    expect(employees[0]!.today).toBe('away');
    await at(third, 21, 1);
    await moveTo(worker, 'riyadh');
    const slips = (await details(worker, contract.id)).payslips.slice(0, 3);
    expect(slips.map((slip) => [slip.attendance, slip.baseMinor])).toEqual([
      ['away', '60000'],
      ['present', '60000'],
      ['present', '60000'],
    ]);

    // خصم: يوم ما فيه غياب ينرفض، والزايد عن النصف ينرفض، والمثبت ينزل في الكشف الجاي.
    const { limits } = await fileOf(owner, contract.id);
    expect(limits.deductions[0]).toMatchObject({
      code: 'absence',
      maxMinor: '30000',
      days: [third],
    });
    const deduct = (over: object) =>
      owner.api(
        'deductPay',
        {
          params: { id: contract.id },
          body: {
            code: 'absence',
            day: third,
            amountMinor: '20000',
            reason: 'غاب عن الوردية',
            ...over,
          },
        },
        once(),
      );
    expect(await code(deduct({ day: second }))).toBe('NO_PROOF');
    expect(await code(deduct({ code: 'mistakes' }))).toBe('NO_PROOF');
    expect(await code(deduct({ amountMinor: '30001' }))).toBe('LIMIT_REACHED');
    const absence = await deduct({});
    expect(absence).toMatchObject({ status: 'pending', canObject: true });
    expect(await code(deduct({}))).toBe('NO_PROOF');
    const other = await deduct({ code: 'other', day: second, amountMinor: '3000' });
    const dropped = await deduct({ code: 'other', day: first, amountMinor: '3000' });
    await owner.api('cancelAdjustment', { params: { id: dropped.id } });

    const fourth = next(third);
    await at(fourth, 21, 1);
    const [slip] = (await details(worker, contract.id)).payslips;
    expect(slip).toMatchObject({ deductionMinor: '23000', dueMinor: '37000', paidMinor: '37000' });
    expect(slip!.lines.map((line) => line.id).toSorted()).toEqual(
      [absence.id, other.id].toSorted(),
    );
    expect(await code(owner.api('cancelAdjustment', { params: { id: absence.id } }))).toBe(
      'STAGE_PASSED',
    );

    // الاعتراض: المثبت في السجل يبقى، والمبني على كلام صاحب العمل يرجع من خزينته مرة وحدة.
    const object = (id: string) =>
      worker.api('objectDeduction', { params: { id }, body: { note: 'ما أوافق على هذا الخصم' } });
    const before = await world.balance(worker);
    expect(await object(absence.id)).toMatchObject({ status: 'applied', canObject: false });
    expect(await world.balance(worker)).toBe(before);
    expect(await object(other.id)).toMatchObject({ status: 'returned' });
    expect(await world.balance(worker)).toBe(before + 3_000n);
    expect(await code(object(other.id))).toBe('STAGE_PASSED');
    expect(await world.balance(worker)).toBe(before + 3_000n);

    const people = await owner.api('companyPeople', { params: { id: company.id } });
    expect(people.objections).toHaveLength(2);
    const notices = (await owner.api('notifications', { query: {} })).items;
    expect(notices.filter((item) => item.kind === 'staff_request')).toHaveLength(2);
  }, 120_000);

  it('خطأين في مهام اليوم يثبتان خصماً محدوداً، وانخفاض الإنتاجية وحده ما هو سبب', async () => {
    const { owner, company, branch } = await cafe('مهام');
    const worker = await world.player('نايف');
    const contract = await hire(owner, worker, company.id, branch.id, '60000');
    const day = next(today());
    await at(day, 10);
    for (let round = 0; round < 2; round += 1) {
      const task = await worker.api('workTask', { params: { id: contract.id } });
      const { answer } = await world.db
        .selectFrom('work_tasks')
        .select('answer')
        .where('id', '=', task.id)
        .executeTakeFirstOrThrow();
      const { correct } = await worker.api('answerWorkTask', {
        params: { id: task.id },
        body: { option: answer === 0 ? 1 : 0 },
      });
      expect(correct).toBe(false);
    }
    const { limits } = await fileOf(owner, contract.id);
    expect(limits.deductions.map((item) => [item.code, item.maxMinor, item.days])).toEqual([
      ['absence', '30000', []],
      ['mistakes', '6000', [day]],
      ['other', '3000', [next(day, -1)]],
    ]);
  }, 60_000);
});

describe('الإجازة المدفوعة (القسم 13)', () => {
  it('جهة النظام توافق مباشرة، والأجر كامل ومهام الدوام تنتظر رجوعه', async () => {
    const worker = await world.player('تركي');
    const { openings } = await worker.api('careers', {});
    const opening = openings.find((item) => item.eligible && item.kind === 'full')!;
    const contract = await join(worker, opening.id);
    const ask = (fromDay: string, days: number) =>
      worker.api(
        'requestLeave',
        { params: { id: contract.id }, body: { fromDay, days, note: '' } },
        once(),
      );
    expect(await code(ask(next(today()), 1))).toBe('LEAVE_SHORT');
    await patch(contract.id, { paid_days: 14 });
    const day = next(today());
    await at(day, 8);
    expect(await code(ask(next(day, -1), 1))).toBe('VALIDATION');
    expect(await code(ask(day, 3))).toBe('LEAVE_SHORT');
    const leave = await ask(day, 1);
    expect(leave).toMatchObject({ status: 'approved', fromDay: day, toDay: day });
    expect(await code(ask(day, 1))).toBe('STAGE_PASSED');
    expect(await code(worker.api('workTask', { params: { id: contract.id } }))).toBe('ON_LEAVE');
    expect(await code(worker.api('cancelLeave', { params: { id: leave.id } }))).toBe(
      'STAGE_PASSED',
    );
    const later = await ask(next(day, 3), 1);
    await worker.api('cancelLeave', { params: { id: later.id } });
    expect((await details(worker, contract.id)).file.leave.balance).toBe(1);
    await at(day, 21, 1);
    const [slip] = (await details(worker, contract.id)).payslips;
    expect(slip).toMatchObject({ attendance: 'leave', baseMinor: contract.dailyWageMinor });
  }, 60_000);

  it('في شركة لاعب: رد بسبب، أو موافقة بانتهاء المهلة، والباقي يتعوض عند الاستقالة', async () => {
    const { owner, company, branch } = await cafe('إجازات');
    const worker = await world.player('سعود');
    const contract = await hire(owner, worker, company.id, branch.id, '60000');
    await patch(contract.id, { paid_days: 28 });
    const start = today();
    const ask = (fromDay: string, days: number) =>
      worker.api(
        'requestLeave',
        { params: { id: contract.id }, body: { fromDay, days, note: 'ظرف عائلي' } },
        once(),
      );
    const decide = (id: string, approve: boolean, reason = '') =>
      owner.api('decideLeave', { params: { id }, body: { approve, reason } });

    const first = await ask(next(start), 2);
    expect(first.status).toBe('requested');
    const waiting = await owner.api('companyPeople', { params: { id: company.id } });
    expect(waiting.leaves.map((item) => item.leave.id)).toEqual([first.id]);
    expect(await code(decide(first.id, false))).toBe('VALIDATION');
    await decide(first.id, false, 'عندنا ضغط هالأسبوع');
    expect(await code(decide(first.id, true))).toBe('STAGE_PASSED');
    expect((await details(worker, contract.id)).file.leave).toMatchObject({
      balance: 4,
      items: [{ status: 'rejected', reason: 'عندنا ضغط هالأسبوع' }],
    });

    const second = await ask(next(start, 2), 1);
    await decide(second.id, true);
    // يوم طلبه وما رد عليه أحد وهو برّا المدينة: ينحسب غياب، ومع انتهاء المهلة يصير إجازة.
    const third = await ask(next(start), 1);
    await moveTo(worker, 'jeddah');
    await world.db
      .updateTable('work_leaves')
      .set({ created_at: new Date(`${start}T20:00:00Z`) })
      .where('id', '=', third.id)
      .execute();
    await at(next(start), 21, 1);
    expect((await fileOf(owner, contract.id)).file.days[0]).toMatchObject({ status: 'away' });
    await at(next(start), 23, 30);
    const file = await fileOf(owner, contract.id);
    expect(file.file.days[0]).toMatchObject({ day: next(start), status: 'leave' });
    expect(file.file.leave.items.find((item) => item.id === third.id)).toMatchObject({
      status: 'approved',
      reason: null,
    });
    await at(next(start, 2), 21, 1);
    await moveTo(worker, 'riyadh');
    const [slip] = (await details(worker, contract.id)).payslips;
    expect(slip).toMatchObject({ attendance: 'leave', baseMinor: '60000' });

    // رصيده يومين ما أخذها، فتنصرف مع الكشف الأخير.
    await worker.api('resign', { params: { id: contract.id } }, once());
    const [final] = (await details(worker, contract.id)).payslips;
    expect(final!.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['leave', '120000'],
    ]);
  }, 120_000);
});

describe('عروض صاحب العمل ومكافآته (القسم 13)', () => {
  it('الترقية من الكشف الجاي، والإضافي بساعة ونصف، والتدريب من خزينة الشركة', async () => {
    const { owner, company, branch } = await cafe('عروض');
    const worker = await world.player('ريان');
    const contract = await hire(owner, worker, company.id, branch.id, '45000');
    const day = next(today());
    await at(day, 10);
    const offer = (body: Parameters<typeof owner.api<'offerWork'>>[1]['body']) =>
      owner.api('offerWork', { params: { id: contract.id }, body }, once());
    const change = {
      kind: 'change' as const,
      title: 'مشرف وردية',
      dailyWageMinor: '70000',
      housingMinor: '5000',
      transportMinor: '3000',
      commissionBps: 50,
    };
    expect(await code(offer({ ...change, dailyWageMinor: '100' }))).toBe('WAGE_TOO_LOW');
    await offer(change);
    expect(await code(offer(change))).toBe('OFFER_WAITING');
    await offer({ kind: 'overtime', hours: 2 });
    const answer = (id: string, accept: boolean) =>
      worker.api('answerWorkOffer', { params: { id }, body: { accept } }, once());
    const openOffers = async () =>
      (await details(worker, contract.id)).file.offers.filter((item) => item.status === 'open');
    const kindOf = async (kind: string) =>
      (await openOffers()).find((item) => item.kind === kind)!.id;

    await answer(await kindOf('change'), true);
    await answer(await kindOf('overtime'), true);
    expect(await code(offer({ kind: 'overtime', hours: 1 }))).toBe('LIMIT_REACHED');
    expect((await details(worker, contract.id)).title).toBe('باريستا');

    const { courses } = await fileOf(owner, contract.id);
    const course = courses.find((item) => BigInt(item.priceMinor) > 0n)!;
    const cash = async () =>
      BigInt((await owner.api('company', { params: { id: company.id } })).cashMinor);
    await offer({ kind: 'training', courseId: course.id });
    const before = await cash();
    await answer(await kindOf('training'), true);
    expect(await cash()).toBe(before - BigInt(course.priceMinor));
    expect(
      (await worker.api('study', {})).courses.find((item) => item.id === course.id)!.status,
    ).toBe('studying');

    await at(day, 21, 1);
    const after = await details(worker, contract.id);
    const overtime = overtimeMinor(45_000n, [9, 18], 2);
    expect(overtime).toBe(15_000n);
    expect(after.payslips[0]).toMatchObject({ baseMinor: '45000', extraMinor: '15000' });
    expect(after).toMatchObject({
      title: 'مشرف وردية',
      dailyWageMinor: '70000',
      allowanceMinor: '8000',
    });
    expect(after.file.offers.map((item) => item.status)).toEqual(['done', 'done', 'done']);

    // رفض عرض، وسحب عرض، وعرض خلصت مهلته.
    await at(next(day), 10);
    await offer({ kind: 'overtime', hours: 1 });
    await answer(await kindOf('overtime'), false);
    await offer({ kind: 'overtime', hours: 1 });
    await owner.api('cancelWorkOffer', { params: { id: await kindOf('overtime') } });
    await offer({ kind: 'overtime', hours: 1 });
    const late = await kindOf('overtime');
    world.clock.set(`${next(day)}T15:30:00.000Z`);
    expect(await code(answer(late, true))).toBe('OFFER_EXPIRED');
    await at(next(day), 21, 1);
    expect((await details(worker, contract.id)).payslips[0]).toMatchObject({
      baseMinor: '70000',
      allowanceMinor: '8000',
      extraMinor: '0',
    });
  }, 120_000);

  it('المكافأة لها سقف حسب الصلاحية ومن الفائض بس، والتقييم أسبوعي وله اعتراض', async () => {
    const { owner, company, branch } = await cafe('مكافآت');
    const [worker, manager] = [await world.player('وليد'), await world.player('هيثم')];
    const contract = await hire(owner, worker, company.id, branch.id, '60000');
    await owner.api('setRole', {
      params: { id: company.id },
      body: { publicNo: manager.publicNo, role: 'branch_manager', branchId: branch.id },
    });
    const bonus = (by: TestPlayer, amountMinor: string, kind: 'bonus' | 'annual' = 'bonus') =>
      by.api(
        'giveBonus',
        { params: { id: contract.id }, body: { kind, amountMinor, reason: 'شغل ممتاز' } },
        once(),
      );
    expect(await code(bonus(manager, '180001'))).toBe('LIMIT_REACHED');
    await bonus(manager, '100000');
    expect(await code(bonus(manager, '80001'))).toBe('LIMIT_REACHED');
    await bonus(owner, '50000', 'annual');
    expect(await code(bonus(owner, '50000', 'annual'))).toBe('TOO_SOON');
    const rich = BigInt((await owner.api('company', { params: { id: company.id } })).cashMinor);
    await setCash(company.id, 200_000n);
    expect(await code(bonus(owner, '100000'))).toBe('INSUFFICIENT_FUNDS');
    await setCash(company.id, rich);

    const review = (stars: number) =>
      owner.api('reviewEmployee', {
        params: { id: contract.id },
        body: { stars, note: 'ملاحظات الأسبوع' },
      });
    const base = (await details(worker, contract.id)).awayProductivityPpm;
    const low = await review(1);
    expect(await code(review(5))).toBe('TOO_SOON');
    const hit = (await details(worker, contract.id)).awayProductivityPpm;
    // أثر المدير محدود: نجمة وحدة من خمس ما تنزل الإنتاجية أكثر من نقطتين في المية.
    expect(base - hit).toBeGreaterThan(0);
    expect(base - hit).toBeLessThanOrEqual(20_000);
    const fixed = await worker.api('objectReview', {
      params: { id: low.id },
      body: { note: 'حضوري كامل' },
    });
    expect(fixed.finalStars).toBeGreaterThanOrEqual(4);
    expect(fixed.canObject).toBe(false);
    expect((await details(worker, contract.id)).awayProductivityPpm).toBeGreaterThan(hit);

    await at(today(), 21, 1);
    const [slip] = (await details(worker, contract.id)).payslips;
    expect(slip!.extraMinor).toBe('150000');
  }, 120_000);
});

describe('الفصل والصلاحيات (القسمان 13 و14)', () => {
  it('فصل بدون سبب له تعويض، وفصل الغياب يلزمه ثلاثة أيام مثبتة', async () => {
    const { owner, company, branch } = await cafe('فصل');
    const [one, two] = [await world.player('زياد'), await world.player('عماد')];
    const first = await hire(owner, one, company.id, branch.id, '60000');
    const second = await hire(owner, two, company.id, branch.id, '60000');
    await patch(first.id, { paid_days: 6 });
    const end = (id: string, cause: 'none' | 'absence') =>
      owner.api('endEmployment', { params: { id }, body: { cause, note: '' } }, once());
    expect(await code(end(first.id, 'absence'))).toBe('NO_PROOF');
    await end(first.id, 'none');
    const left = await details(one, first.id);
    expect(left.status).toBe('ended');
    expect(left.payslips[0]!.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['compensation', dismissalMinor(60_000n, 6).toString()],
    ]);

    await moveTo(two, 'jeddah');
    let day = today();
    for (let round = 0; round < 3; round += 1) {
      day = next(day);
      await at(day, 21, 1);
    }
    expect((await fileOf(owner, second.id)).limits.dismissalForAbsence).toBe(true);
    await end(second.id, 'absence');
    const gone = await details(two, second.id);
    expect(gone.status).toBe('ended');
    expect(gone.payslips.flatMap((slip) => slip.lines)).toEqual([]);
    expect(await code(end(second.id, 'none'))).toBe('STAGE_PASSED');
  }, 120_000);

  it('الملف لمن يدير الفرع فقط، وما فيه إلا بيانات العقد', async () => {
    const { owner, company, branch } = await cafe('صلاحيات');
    const [worker, accountant, manager, stranger] = [
      await world.player('حسن', 7_777_700n),
      await world.player('أحمد'),
      await world.player('خالد'),
      await world.player('غريب'),
    ];
    const contract = await hire(owner, worker, company.id, branch.id, '60000');
    const role = (player: TestPlayer, name: 'accountant' | 'branch_manager') =>
      owner.api('setRole', {
        params: { id: company.id },
        body: {
          publicNo: player.publicNo,
          role: name,
          ...(name === 'branch_manager' ? { branchId: branch.id } : {}),
        },
      });
    await role(accountant, 'accountant');
    await role(manager, 'branch_manager');
    expect(await code(fileOf(stranger, contract.id))).toBe('NOT_FOUND');
    expect(await code(fileOf(accountant, contract.id))).toBe('FORBIDDEN');
    expect(await code(accountant.api('companyPeople', { params: { id: company.id } }))).toBe(
      'FORBIDDEN',
    );
    const file = await fileOf(manager, contract.id);
    expect(file.contract.id).toBe(contract.id);
    const text = JSON.stringify(file);
    expect(text).not.toContain('77777');
    expect(text).not.toContain(worker.accountId);
    expect(await code(worker.api('employeeFile', { params: { id: contract.id } }))).toBe(
      'NOT_FOUND',
    );

    // المالك لو اشتغل في شركته ما يقرر على ملفه.
    const own = await hire(owner, manager, company.id, branch.id, '60000');
    const bonus = manager.api(
      'giveBonus',
      { params: { id: own.id }, body: { kind: 'bonus', amountMinor: '1000', reason: 'لي أنا' } },
      once(),
    );
    expect(await code(bonus)).toBe('OWN_FILE');
  }, 120_000);

  it('المتقدم ياخذ عرضاً مباشراً أو اعتذاراً بسببه', async () => {
    const { owner, company, branch } = await cafe('متقدمين');
    const [one, two] = [await world.player('مشاري'), await world.player('طلال')];
    const job = await owner.api('postJob', {
      params: { id: company.id },
      body: {
        title: 'محاسب كاشير',
        branchId: branch.id,
        dailyWageMinor: '30000',
        seats: 1,
        shift: [9, 18],
      },
    });
    const apply = (player: TestPlayer) =>
      player.api('applyForJob', { body: { openingId: job.id } }, once());
    const [yes, no] = [await apply(one), await apply(two)];
    const people = await owner.api('companyPeople', { params: { id: company.id } });
    expect(people.applicants.map((item) => item.player.displayName)).toEqual(['مشاري', 'طلال']);
    const decide = (by: TestPlayer, id: string, accept: boolean, reason = '') =>
      by.api('decideApplicant', { params: { id }, body: { accept, reason } });
    expect(await code(decide(two, yes.id, true))).toBe('NOT_FOUND');
    expect(await code(decide(owner, no.id, false))).toBe('VALIDATION');
    await decide(owner, yes.id, true);
    await decide(owner, no.id, false, 'نحتاج خبرة أكثر');
    expect(await code(decide(owner, no.id, true))).toBe('STAGE_PASSED');
    const contract = await one.api(
      'acceptOffer',
      { params: { id: yes.id }, body: { leaveCurrent: false } },
      once(),
    );
    expect(contract.title).toBe('محاسب كاشير');
    const { applications } = await two.api('careers', {});
    expect(applications[0]).toMatchObject({ status: 'rejected', reason: 'نحتاج خبرة أكثر' });
  }, 120_000);
});
