import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PASSWORD, rejection, useWorld } from '../testing/index.ts';
import { startDemo } from './demo.ts';

const world = useWorld();
const DEVICE = { name: 'اختبار', platform: 'unknown' } as const;

const register = (username: string, password = PASSWORD) =>
  world.api()('register', { body: { username, password, device: DEVICE } });

describe('الحساب والجلسات', () => {
  it('اسم المستخدم فريد، وتسجيلان متزامنان ينجح منهما واحد', async () => {
    const results = await Promise.allSettled([register('same_name'), register('same_name')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({
      code: 'USERNAME_TAKEN',
    });
  });

  it('يرفض كلمة المرور السهلة أو التي تحوي اسم المستخدم', async () => {
    for (const password of ['12345678', 'weak_user_1', 'aaaabbbb']) {
      expect((await rejection(register('weak_user', password))).code, password).toBe(
        'WEAK_PASSWORD',
      );
    }
  });

  it('الدخول الخاطئ لا يفرّق بين اسم غير موجود وكلمة مرور خاطئة', async () => {
    await register('known_user');
    const wrong = await rejection(
      world.api()('login', {
        body: { username: 'known_user', password: 'something-else', device: DEVICE },
      }),
    );
    const missing = await rejection(
      world.api()('login', {
        body: { username: 'nobody_here', password: 'something-else', device: DEVICE },
      }),
    );
    expect([wrong.code, wrong.status]).toEqual([missing.code, missing.status]);
    expect(wrong.code).toBe('BAD_CREDENTIALS');
  });

  it('إنهاء جهاز يقطعه وحده، وتغيير كلمة المرور يقطع كل ما عداه', async () => {
    const first = await register('devices');
    const second = await world.api()('login', {
      body: {
        username: 'devices',
        password: PASSWORD,
        device: { name: 'جهاز ثاني', platform: 'ios' },
      },
    });
    const third = await world.api()('login', {
      body: { username: 'devices', password: PASSWORD, device: DEVICE },
    });
    const { sessions } = await world.api(first.token)('sessions', {});
    expect(sessions).toHaveLength(3);
    const target = sessions.find((session) => session.deviceName === 'جهاز ثاني')!;
    await world.api(first.token)('revokeSession', { params: { id: target.id } });
    expect((await rejection(world.api(second.token)('me', {}))).code).toBe('UNAUTHENTICATED');
    expect((await world.api(third.token)('me', {})).user.username).toBe('devices');

    await world.api(first.token)('changePassword', {
      body: { currentPassword: PASSWORD, newPassword: 'another-roof-9' },
    });
    expect((await rejection(world.api(third.token)('me', {}))).code).toBe('UNAUTHENTICATED');
    expect((await world.api(first.token)('me', {})).user.username).toBe('devices');
    expect(
      (
        await rejection(
          world.api()('login', {
            body: { username: 'devices', password: PASSWORD, device: DEVICE },
          }),
        )
      ).code,
    ).toBe('BAD_CREDENTIALS');
  });

  it('أي تغيير على الدخول ينبّه اللاعب، والدخول من جهازه الوحيد ما يزعجه', async () => {
    const player = await world.player('حريص');
    const notices = async (api = player.api) =>
      (await api('notifications', { query: {} })).items.filter(({ kind }) => kind === 'security');
    expect(await notices()).toEqual([]);
    const { token } = await world.api()('login', {
      body: { username: player.username, password: PASSWORD, device: DEVICE },
    });
    const [notice] = await notices();
    expect(notice).toMatchObject({ link: { type: 'sessions' }, amountMinor: null, readAt: null });
    const second = world.api(token);
    await second('changePassword', {
      body: { currentPassword: PASSWORD, newPassword: 'another-roof-9' },
    });
    expect(await notices(second)).toHaveLength(2);

    await second('logout', {});
    const { token: again } = await world.api()('login', {
      body: { username: player.username, password: 'another-roof-9', device: DEVICE },
    });
    expect(await notices(world.api(again))).toHaveLength(2);
  });

  it('رمز الاستعادة يعمل مرة ويتبدل', async () => {
    const session = await register('forgetful');
    const body = { username: 'forgetful', newPassword: 'fresh-roof-77', device: DEVICE };
    expect(
      (
        await rejection(
          world.api()('recover', { body: { ...body, recoveryCode: 'AAAAA-AAAAA-AAAAA-AAAAA' } }),
        )
      ).code,
    ).toBe('BAD_RECOVERY_CODE');
    const recovered = await world.api()('recover', {
      body: { ...body, recoveryCode: session.recoveryCode.toLowerCase().replaceAll('-', ' ') },
    });
    expect(recovered.recoveryCode).not.toBe(session.recoveryCode);
    expect((await rejection(world.api(session.token)('me', {}))).code).toBe('UNAUTHENTICATED');
    expect(
      (
        await rejection(
          world.api()('recover', { body: { ...body, recoveryCode: session.recoveryCode } }),
        )
      ).code,
    ).toBe('BAD_RECOVERY_CODE');
  });

  it('رمز جديد من الإعدادات يحتاج كلمة المرور ويعطّل القديم', async () => {
    const { token, recoveryCode: old } = await register('new_code');
    const api = world.api(token);
    expect(
      (await rejection(api('newRecoveryCode', { body: { password: 'not-my-roof-1' } }))).code,
    ).toBe('BAD_CREDENTIALS');
    const { recoveryCode } = await api('newRecoveryCode', { body: { password: PASSWORD } });
    expect(recoveryCode).not.toBe(old);
    const recover = (code: string) =>
      world.api()('recover', {
        body: {
          username: 'new_code',
          recoveryCode: code,
          newPassword: 'third-roof-77',
          device: DEVICE,
        },
      });
    expect((await rejection(recover(old))).code).toBe('BAD_RECOVERY_CODE');
    expect((await recover(recoveryCode)).me.user.username).toBe('new_code');
  });

  it('الجلسة تنتهي بوقتها', async () => {
    const session = await register('sleepy');
    world.clock.advance({ hours: 24 * 61 });
    expect((await rejection(world.api(session.token)('me', {}))).code).toBe('UNAUTHENTICATED');
  });

  it('اللي يدخل باستمرار ما تنتهي جلسته، ولو مرت أشهر', async () => {
    const { token } = await register('daily_player');
    const api = world.api(token);
    for (let month = 0; month < 4; month += 1) {
      world.clock.advance({ hours: 24 * 30 });
      expect((await api('me', {})).user.username).toBe('daily_player');
    }
    world.clock.advance({ hours: 24 * 61 });
    expect((await rejection(api('me', {}))).code).toBe('UNAUTHENTICATED');
  });

  it('لا أسرار مخزنة نصاً', async () => {
    const session = await register('secretive');
    const user = await world.db
      .selectFrom('users')
      .selectAll()
      .where('id', '=', session.me.user.id)
      .executeTakeFirstOrThrow();
    expect(user.password_hash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(user)).not.toContain(PASSWORD);
    expect(JSON.stringify(user)).not.toContain(session.recoveryCode);
    const stored = await world.db
      .selectFrom('sessions')
      .selectAll()
      .where('user_id', '=', user.id)
      .executeTakeFirstOrThrow();
    expect(Buffer.from(stored.token_hash as Uint8Array).toString('base64url')).not.toBe(
      session.token,
    );
  });
});

describe('الشخصية', () => {
  it('شخصية واحدة لكل حساب ولو اختلفت المفاتيح', async () => {
    const session = await register('two_devices');
    const create = (displayName: string) =>
      world.api(session.token)(
        'createCharacter',
        { body: { displayName, avatar: 'falcon', cityId: 'riyadh' } },
        { idempotencyKey: randomUUID() },
      );
    const results = await Promise.allSettled([create('الأول'), create('الثاني')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({
      code: 'CHARACTER_EXISTS',
    });
  });

  it('يرفض مدينة البداية غير المتاحة والأسماء المحجوزة', async () => {
    const session = await register('picky');
    const create = (displayName: string, cityId: string) =>
      rejection(
        world.api(session.token)(
          'createCharacter',
          { body: { displayName, avatar: 'falcon', cityId } },
          { idempotencyKey: randomUUID() },
        ),
      );
    expect((await create('عادي', 'atlantis')).code).toBe('CITY_NOT_AVAILABLE');
    expect((await create('بنك سُمُوّ', 'riyadh')).code).toBe('NAME_NOT_ALLOWED');
  });

  it('المسارات تطلب شخصية، والهوية من الجلسة لا من الطلب', async () => {
    const session = await register('no_character');
    expect((await rejection(world.api(session.token)('home', {}))).code).toBe('CHARACTER_REQUIRED');
    expect((await rejection(world.api()('home', {}))).code).toBe('UNAUTHENTICATED');
    expect((await rejection(world.api('x'.repeat(43))('home', {}))).code).toBe('UNAUTHENTICATED');
  });

  it('الشاشة الرئيسية لحساب جديد: صفر، بلا وظيفة، والمهمة متاحة', async () => {
    const player = await world.player('رنا');
    const home = await player.api('home', {});
    expect(home).toMatchObject({
      account: { availableMinor: '0' },
      job: null,
      nextSalary: null,
      task: { status: 'available', rewardMinor: '5000' },
      unreadNotifications: 1,
      world: { kind: 'play', day: 1 },
    });
    world.clock.advance({ hours: 24 });
    expect((await player.api('home', {})).world.day).toBe(2);
  });

  it('ترتيب التطبيقات يُحفظ على مستوى اللاعب، ولا يُخفى المثبّت', async () => {
    const player = await world.player('هيثم');
    const { phone } = await player.api('home', {});
    const layout = {
      apps: [...phone.layout.apps].reverse(),
      other: phone.layout.other,
      removed: [],
    };
    await player.api('updatePhone', { body: { layout, hideBalances: true } });
    const reopened = await player.api('home', {});
    expect(reopened.phone.layout.apps).toEqual(layout.apps);
    expect(reopened.phone).toMatchObject({ customized: true, hideBalances: true });
    const withoutBank = {
      ...layout,
      apps: layout.apps.filter((id) => id !== 'main_bank'),
      removed: ['main_bank' as const],
    };
    expect(
      (await rejection(player.api('updatePhone', { body: { layout: withoutBank } }))).code,
    ).toBe('VALIDATION');
    await player.api('updatePhone', { body: { layout: null } });
    expect((await player.api('home', {})).phone).toMatchObject({
      customized: false,
      layout: phone.layout,
    });
  });

  it('عالم العرض يقدر يرتب شاشته مع أنها بلا أيقونة إعدادات', async () => {
    const { token } = await world.api()('startDemo', {
      body: { device: { name: 'جوال', platform: 'android' } },
    });
    const visitor = world.api(token);
    const { phone } = await visitor('home', {});
    expect(phone.layout.apps).not.toContain('settings');
    const [first, second, ...rest] = phone.layout.apps;
    const apps = [second!, first!, ...rest];
    await visitor('updatePhone', {
      body: { layout: { apps, other: phone.layout.other, removed: [] } },
    });
    expect((await visitor('home', {})).phone.layout.apps).toEqual(apps);
  });
});

describe('البحث والحظر', () => {
  it('البحث يتجاهل فروق الكتابة، ويحترم إخفاء الظهور والحظر', async () => {
    const seeker = await world.player('باحث');
    const target = await world.player('أُسامة العُمري');
    const find = async (q: string) =>
      (await seeker.api('searchPlayers', { query: { q } })).players.map(
        (player) => player.publicNo,
      );
    expect(await find('اسامه')).toContain(target.publicNo);
    expect(await find('العمري')).toContain(target.publicNo);
    expect(await find('باحث')).toEqual([]);

    await target.api('updateProfile', { body: { searchable: false } });
    expect(await find('اسامه')).toEqual([]);
    expect(await find(target.publicNo)).toEqual([target.publicNo]);

    await target.api('block', { body: { publicNo: seeker.publicNo } });
    expect(await find(target.publicNo)).toEqual([]);
    expect(
      (await rejection(seeker.api('addBeneficiary', { body: { publicNo: target.publicNo } }))).code,
    ).toBe('RECIPIENT_UNAVAILABLE');
    expect((await target.api('blocks', {})).players.map((player) => player.publicNo)).toEqual([
      seeker.publicNo,
    ]);
    await target.api('unblock', { params: { publicNo: seeker.publicNo } });
    expect(await find(target.publicNo)).toEqual([target.publicNo]);
  });

  it('من تحظره يختفي من مستفيدينك ويرجع بعد إلغاء الحظر، وهو يشوفك غير متاح', async () => {
    const a = await world.player('سلطان');
    const b = await world.player('نوف');
    await a.api('addBeneficiary', { body: { publicNo: b.publicNo } });
    await b.api('addBeneficiary', { body: { publicNo: a.publicNo } });
    const list = async (player: typeof a) =>
      (await player.api('beneficiaries', {})).beneficiaries.map(({ available }) => available);
    await a.api('block', { body: { publicNo: b.publicNo } });
    expect(await list(a)).toEqual([]);
    expect(await list(b)).toEqual([false]);
    await a.api('unblock', { params: { publicNo: b.publicNo } });
    expect(await list(a)).toEqual([true]);
    expect(await list(b)).toEqual([true]);
  });

  it('الحظر بعد العرض يمنع التأكيد', async () => {
    const a = await world.player('أيمن', 10_000n);
    const b = await world.player('ديمة');
    const quote = await world.quote(a, b, 1_000n);
    await b.api('block', { body: { publicNo: a.publicNo } });
    const refused = await rejection(
      a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey: randomUUID() }),
    );
    expect(refused.code).toBe('RECIPIENT_UNAVAILABLE');
    expect(await world.balance(a)).toBe(10_000n);
  });
});

describe('حذف الحساب', () => {
  it('يمحو البيانات الشخصية ويبقي دفتر الطرف الآخر سليماً', async () => {
    const leaver = await world.player('راحل', 10_000n);
    const friend = await world.player('باقي');
    const sent = await world.transfer(leaver, friend, 4_000n);
    expect(
      (
        await rejection(
          leaver.api('deleteAccount', {
            body: { password: 'wrong-password', confirm: 'احذف حسابي' },
          }),
        )
      ).code,
    ).toBe('BAD_CREDENTIALS');
    await leaver.api('deleteAccount', { body: { password: PASSWORD, confirm: 'احذف حسابي' } });
    expect((await rejection(leaver.api('me', {}))).code).toBe('UNAUTHENTICATED');
    expect(
      (
        await rejection(
          world.api()('login', {
            body: { username: leaver.username, password: PASSWORD, device: DEVICE },
          }),
        )
      ).code,
    ).toBe('BAD_CREDENTIALS');

    expect(await world.balance(friend)).toBe(4_000n);
    const [entry] = (await friend.api('bankTransactions', { query: {} })).items;
    expect(entry).toMatchObject({ amountMinor: '4000', subject: 'لاعب سابق' });
    expect((await friend.api('transfer', { params: { id: sent.id } })).from.displayName).toBe(
      'لاعب سابق',
    );
    expect((await friend.api('searchPlayers', { query: { q: 'راحل' } })).players).toEqual([]);
    const everything = JSON.stringify(
      await world.db.selectFrom('users').selectAll().where('id', '=', leaver.me.user.id).execute(),
    );
    expect(everything).not.toContain(leaver.username);
    // الاسم يصير متاحاً من جديد.
    expect((await register(leaver.username)).me.character).toBeNull();
  });
});

describe('عالم العرض', () => {
  it('كل زائر في عالمه، ولا تتأثر أرقام غيره', async () => {
    const [one, two] = await Promise.all([
      startDemo(world.deps, 'a', DEVICE),
      startDemo(world.deps, 'b', DEVICE),
    ]);
    const api = world.api(one.token);
    const home = await api('home', {});
    expect(home).toMatchObject({
      world: { kind: 'demo', day: 2 },
      account: { availableMinor: '3675000', last4: '4826' },
      job: { title: 'بائع', dailyWageMinor: '39000' },
      nextSalary: { amountMinor: '39000' },
      task: null,
    });
    const { beneficiaries } = await api('beneficiaries', {});
    expect(beneficiaries.map((item) => item.player.displayName)).toEqual([
      'فهد',
      'نورة',
      'عمر',
      'ريم',
    ]);

    const quote = await api('quoteTransfer', {
      body: {
        fromAccountId: home.account.id,
        beneficiaryId: beneficiaries[0]!.id,
        amountMinor: '100000',
        currency: 'SAR',
      },
    });
    const sent = await api(
      'confirmTransfer',
      { body: { quoteId: quote.id } },
      { idempotencyKey: randomUUID() },
    );
    expect(sent).toMatchObject({ amountMinor: '100000', feeMinor: '0', status: 'posted' });
    expect((await api('home', {})).account.availableMinor).toBe('3575000');
    expect((await world.api(two.token)('home', {})).account.availableMinor).toBe('3675000');
  });

  it('العرض لا يدخل العرض النقدي لعالم اللعب', async () => {
    const supply = await world.db.selectFrom('money_supply').selectAll().execute();
    const demo = supply.filter((row) => row.world_kind === 'demo');
    expect(demo.length).toBeGreaterThan(0);
    const play = supply.find((row) => row.world_kind === 'play');
    expect(play?.issued_minor).toBeLessThan(1_000_000_000_000n);
  });
});

describe('حدود المحاولات', () => {
  const strict = useWorld({ rateLimitFactor: 1 });

  it('يوقف تخمين كلمة المرور ثم يرجع بعد النافذة', async () => {
    await strict.api()('register', {
      body: { username: 'guessed', password: PASSWORD, device: DEVICE },
    });
    const attempt = (password: string) =>
      strict.api()('login', { body: { username: 'guessed', password, device: DEVICE } });
    for (let index = 0; index < 10; index += 1)
      expect((await rejection(attempt(`wrong-guess-${index}`))).code).toBe('BAD_CREDENTIALS');
    const limited = await rejection(attempt(PASSWORD));
    expect(limited).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(limited.details['retryAfterSeconds']).toBeGreaterThan(0);
    strict.clock.advance({ minutes: 16 });
    expect((await attempt(PASSWORD)).me.user.username).toBe('guessed');
  });
});
