import type { PostDto } from '@sumu/contracts';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { once, useBusiness } from '../testing/business.ts';
import { fundForTest } from '../testing/fund.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { createAdmin } from './admin.ts';
import { runDueJobs } from './jobs.ts';

const world = useWorld();
const { found, work, give, owned } = useBusiness(world);
const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;

type NewPost = Partial<{
  companyId: string;
  media: string[];
  poll: { options: string[]; hours: number };
  attachment: { kind: 'listing' | 'news'; id: string };
  replyTo: string;
  share: string;
  sponsorable: boolean;
}>;
const write = (player: TestPlayer, body: string, extra: NewPost = {}) =>
  player.api('createPost', { body: { body, ...extra } }, once());
const feed = async (
  player: TestPlayer,
  tab: 'city' | 'latest' | 'public' | 'following' = 'latest',
) => (await player.api('feed', { query: { tab } })).items;
const read = (player: TestPlayer, id: string) => player.api('post', { params: { id }, query: {} });
const like = (player: TestPlayer, id: string, on = true) =>
  player.api('likePost', { params: { id }, body: { on } });
const follow = (player: TestPlayer, target: TestPlayer, on = true) =>
  player.api('follow', { body: { target: { publicNo: target.publicNo }, on } });
const page = (viewer: TestPlayer, target: TestPlayer) =>
  viewer.api('playerPage', { params: { publicNo: target.publicNo } });
const inbox = async (player: TestPlayer, kind: string) =>
  (await player.api('notifications', { query: {} })).items.filter((item) => item.kind === kind);
const ids = (posts: readonly PostDto[]) => posts.map((item) => item.id);

let staff = 0;
async function moderator(role: 'content' | 'support' | 'finance' = 'content') {
  staff += 1;
  const username = `staff${staff}`;
  await createAdmin(world.deps, {
    username,
    password: PASSWORD,
    name: 'مشرف المحتوى',
    roles: [role],
    origin: 'dev',
  });
  const { token } = await world.api()('adminLogin', { body: { username, password: PASSWORD } });
  return world.api(token);
}

describe('المنشورات', () => {
  it('ينشر مرة وحدة بالمفتاح نفسه، ويظهر لأهل مدينته وبوسومه', async () => {
    const [sara, omar] = [await world.player('سارة'), await world.player('عمر')];
    const key = once();
    const body = { body: 'أول منشور لي في سُمُوّ\n\n\n\nوش رايكم؟ #بداية_الطريق #بداية_الطريق' };
    const [a, b] = await Promise.all([
      sara.api('createPost', { body }, key),
      sara.api('createPost', { body }, key),
    ]);
    expect(a.id).toBe(b.id);
    expect(a.body).toBe('أول منشور لي في سُمُوّ\n\nوش رايكم؟ #بداية_الطريق #بداية_الطريق');
    expect(a.tags).toEqual(['بداية_الطريق']);
    expect(ids(await feed(omar, 'city')).filter((id) => id === a.id)).toHaveLength(1);
    expect(ids(await feed(omar, 'public'))).toContain(a.id);
    expect(ids(await feed(omar, 'following'))).not.toContain(a.id);
    const tagged = await omar.api('feed', { query: { tab: 'latest', tag: '#بدايه_الطريق' } });
    expect(ids(tagged.items)).toEqual([a.id]);
    await write(omar, 'وأنا بعد #بداية_الطريق');
    await write(omar, 'تكرار من نفس الشخص #بداية_الطريق');
    const { items } = await sara.api('trends', {});
    // الترند بعدد الكتّاب المختلفين، فتكرار شخص واحد ما يرفعه.
    expect(items[0]).toEqual({ tag: 'بداية_الطريق', posts: 3, authors: 2 });
  });

  it('رقم الاتصال والبريد والموقع الحقيقي ما تنشر، وأرقام اللعبة عادية', async () => {
    const player = await world.player('ماجد');
    for (const text of [
      'كلموني على 0512345678',
      'رقمي ٠٥١٢ ٣٤٥ ٦٧٨',
      'واتساب +966512345678',
      'راسلوني someone@example.com',
      'هذا موقعي https://maps.app.goo.gl/abc',
      'أنا عند 24.71355, 46.67529',
    ]) {
      expect(await code(write(player, text)), text).toBe('CONTENT_PRIVATE');
    }
    expect(await code(player.api('updateSocial', { body: { bio: 'جوالي 0551234567' } }))).toBe(
      'CONTENT_PRIVATE',
    );
    await write(player, `رقم لاعبي ${player.publicNo} ورصيدي 1,250,000 ريال وربحت 12.5٪`);
    expect(await code(write(player, '   \n '))).toBe('VALIDATION');
  });

  it('الإعجاب والرد والمشاركة تنحسب مرة لكل شخص، والتنبيه ما يتكرر', async () => {
    const [author, fan] = [await world.player('هند'), await world.player('بدر')];
    const mine = await write(author, 'افتتحت متجري اليوم');
    await Promise.all([like(fan, mine.id), like(fan, mine.id), like(fan, mine.id)]);
    expect((await read(author, mine.id)).post).toMatchObject({ likes: 1, liked: false });
    expect(await like(fan, mine.id, false)).toEqual({ likes: 0, liked: false });
    expect(await like(fan, mine.id)).toEqual({ likes: 1, liked: true });
    expect(await inbox(author, 'post_like')).toHaveLength(1);

    const reply = await write(fan, 'مبروك عليك', { replyTo: mine.id });
    expect(reply).toMatchObject({ kind: 'reply', replyTo: { id: mine.id, name: 'هند' } });
    const again = await write(fan, '', { share: mine.id });
    expect(again.shared).toMatchObject({ id: mine.id, body: 'افتتحت متجري اليوم' });
    expect(await code(write(fan, '', { share: mine.id }))).toBe('ANSWERED');
    const opened = await read(author, mine.id);
    expect(opened.post).toMatchObject({ likes: 1, replies: 1, shares: 1 });
    expect(opened.replies.map((item) => item.body)).toEqual(['مبروك عليك']);
    const alerts = await inbox(author, 'post_reply');
    expect(alerts.map((item) => item.subject)).toEqual(['بدر أعاد نشر منشورك', 'بدر: مبروك عليك']);
    // الرد ما يدخل الموجز، وحذف الأصل يخلي المشاركة بدون محتواه.
    expect(ids(await feed(author))).not.toContain(reply.id);
    await author.api('deletePost', { params: { id: mine.id } });
    expect((await read(fan, again.id)).post).toMatchObject({ kind: 'share', shared: null });
    expect(await code(read(fan, mine.id))).toBe('NOT_FOUND');
    expect(
      await code(
        fan.api('deletePost', { params: { id: again.id } }).then(() => read(author, again.id)),
      ),
    ).toBe('NOT_FOUND');
  });

  it('استطلاع: صوت واحد لكل لاعب، والنتيجة تبان بعد ما يصوّت', async () => {
    const [author, a, b] = [
      await world.player('لمى'),
      await world.player('زياد'),
      await world.player('وليد'),
    ];
    const poll = { options: ['الأغذية', 'التقنية'], hours: 6 };
    expect(await code(write(author, 'أي قطاع؟', { poll: { ...poll, hours: 5 } }))).toBe(
      'VALIDATION',
    );
    const mine = await write(author, 'أي قطاع أفضل؟', { poll });
    const vote = (player: TestPlayer, choice: number) =>
      player.api('votePoll', { params: { id: mine.id }, body: { choice } });
    expect((await read(a, mine.id)).post.poll).toMatchObject({
      options: [
        { text: 'الأغذية', votes: null },
        { text: 'التقنية', votes: null },
      ],
      total: 0,
    });
    const results = await Promise.allSettled([vote(a, 1), vote(a, 0), vote(a, 1)]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(await code(vote(b, 3))).toBe('VALIDATION');
    const after = (await read(a, mine.id)).post.poll!;
    expect(after.total).toBe(1);
    expect(after.options.reduce((sum, item) => sum + (item.votes ?? 0), 0)).toBe(1);
    expect((await read(b, mine.id)).post.poll?.options[0]?.votes).toBeNull();
    world.clock.advance({ hours: 6, minutes: 1 });
    expect(await code(vote(b, 0))).toBe('STAGE_PASSED');
    expect((await read(b, mine.id)).post.poll).toMatchObject({ closed: true, total: 1 });
  });

  it('مرفق العرض يتغير لحظة ما ينباع، والشراء ما يصير من المنشور', async () => {
    const [seller, buyer] = [await world.player('تاجر'), await world.player('مشتري', 1_000_000n)];
    await give(seller, 'headphones', 1, 20_000n);
    const item = (await owned(seller, 'headphones'))!;
    const listing = await seller.api(
      'createListing',
      {
        body: {
          kind: 'belonging',
          assetId: item.id,
          quantity: 1,
          unitMinor: '20000',
          negotiable: false,
        },
      },
      once(),
    );
    const post = await write(seller, 'سماعات للبيع', {
      attachment: { kind: 'listing', id: listing.id },
    });
    expect(post.attachment).toMatchObject({
      live: true,
      status: 'معروض',
      priceMinor: '20000',
      currency: 'SAR',
      link: { type: 'module', id: 'city_market', ref: `listing:${listing.id}` },
    });
    const mine = () => seller.api('attachables', {});
    expect((await mine()).items).toEqual([
      expect.objectContaining({ kind: 'listing', id: listing.id }),
    ]);
    expect((await buyer.api('attachables', {})).items).toEqual([]);
    await buyer.api(
      'buyListing',
      { params: { id: listing.id }, body: { quantity: 1, unitMinor: '20000' } },
      once(),
    );
    expect((await read(buyer, post.id)).post.attachment).toMatchObject({
      live: false,
      status: 'انباع',
    });
    expect((await mine()).items).toEqual([]);
    expect(
      await code(write(seller, 'مرفق مو موجود', { attachment: { kind: 'listing', id: post.id } })),
    ).toBe('NOT_FOUND');
  });
});

describe('المتابعة والخصوصية', () => {
  it('العدادات صحيحة تحت التزامن، والحظر يفك المتابعة ويخفي كل شي', async () => {
    const [star, ...fans] = [
      await world.player('نجم المجتمع'),
      await world.player('متابع أول'),
      await world.player('متابع ثاني'),
      await world.player('متابع ثالث'),
    ];
    await Promise.all(fans.flatMap((fan) => [follow(fan, star), follow(fan, star)]));
    await follow(star, fans[0]!);
    expect(await page(fans[0]!, star)).toMatchObject({
      followers: 3,
      following: 1,
      iFollow: true,
      followsMe: true,
      canMessage: true,
    });
    expect(await inbox(star, 'new_follower')).toHaveLength(3);
    expect(await code(follow(star, star))).toBe('VALIDATION');

    const post = await write(star, 'منشور قبل الحظر');
    expect(ids(await feed(fans[0]!, 'following'))).toContain(post.id);
    await star.api('block', { body: { publicNo: fans[0]!.publicNo } });
    expect(await page(fans[1]!, star)).toMatchObject({ followers: 2, following: 0 });
    // المحظور ما يشوف صفحته ولا منشوراته، ولا يعرف إنه محظور.
    expect(await code(page(fans[0]!, star))).toBe('NOT_FOUND');
    expect(await code(read(fans[0]!, post.id))).toBe('NOT_FOUND');
    expect(await code(like(fans[0]!, post.id))).toBe('NOT_FOUND');
    expect(await code(follow(fans[0]!, star))).toBe('NOT_FOUND');
    for (const tab of ['city', 'latest', 'public', 'following'] as const) {
      expect(ids(await feed(fans[0]!, tab)), tab).not.toContain(post.id);
    }
    const seen = await page(star, fans[0]!);
    expect(seen).toMatchObject({ blocked: true, bio: '', posts: 0, canMessage: false });

    // الكتم يخفي من الموجز بس.
    await fans[1]!.api('mutePlayer', { body: { publicNo: star.publicNo, on: true } });
    expect(ids(await feed(fans[1]!))).not.toContain(post.id);
    expect((await page(fans[1]!, star)).muted).toBe(true);
    expect((await read(fans[1]!, post.id)).post.id).toBe(post.id);
    const people = await fans[1]!.api('people', {
      query: { publicNo: star.publicNo, side: 'followers' },
    });
    expect(people.items.map((item) => item.displayName).sort()).toEqual([
      'متابع ثالث',
      'متابع ثاني',
    ]);
  });

  it('الصورة تنظف من بيانات الموقع، وما تنخدم إلا بعد نشرها، وتوقف مع الحذف', async () => {
    const [author, thief] = [await world.player('مصور'), await world.player('ناقل')];
    const photo = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#0B7A5E' },
    })
      .withExif({
        IFD0: { Make: 'SecretPhone' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '24/1 42/1 48/1' },
      })
      .jpeg()
      .toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const upload = (player: TestPlayer, bytes: Uint8Array) =>
      player.api('uploadMedia', { body: { data: Buffer.from(bytes).toString('base64') } });
    const picture = await upload(author, photo);
    expect(picture).toMatchObject({ width: 64, height: 48 });
    expect((await world.fetch(picture.path)).status).toBe(404);
    expect(await code(write(thief, 'صورتي', { media: [picture.id] }))).toBe('MEDIA_INVALID');

    const post = await write(author, '', { media: [picture.id] });
    const response = await world.fetch(post.pictures[0]!.path);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('cache-control')).toContain('private');
    const served = new Uint8Array(await response.arrayBuffer());
    expect(Buffer.from(served).includes('SecretPhone')).toBe(false);
    const clean = await sharp(served).metadata();
    expect(clean).toMatchObject({ width: 64, height: 48, format: 'jpeg' });
    expect(clean.exif).toBeUndefined();
    expect(await code(write(author, 'مرة ثانية', { media: [picture.id] }))).toBe('MEDIA_INVALID');

    const png = await sharp({ create: { width: 20, height: 20, channels: 4, background: '#fff' } })
      .withExif({ IFD0: { Make: 'SecretPhone' } })
      .png()
      .toBuffer();
    const second = await upload(author, png);
    await write(author, 'صورة ثانية', { media: [second.id] });
    const file = Buffer.from(await (await world.fetch(second.path)).arrayBuffer());
    expect(file.includes('SecretPhone')).toBe(false);
    expect((await sharp(file).metadata()).format).toBe('png');
    for (const bad of [Buffer.from('<svg onload="x">'.repeat(20)), photo.subarray(0, 200)]) {
      expect(await code(upload(author, bad))).toBe('MEDIA_INVALID');
    }

    await author.api('deletePost', { params: { id: post.id } });
    expect((await world.fetch(picture.path)).status).toBe(404);
  });
});

describe('الإشراف والتوثيق', () => {
  it('البلاغ يشيل المنشور بسبب، وصاحبه يعترض، والقبول يرجعه', async () => {
    const [author, reporter] = [await world.player('كاتب'), await world.player('مبلّغ')];
    const [content, support] = [await moderator(), await moderator('support')];
    const post = await write(author, 'كلام يحتاج مراجعة');
    await reporter.api(
      'fileReport',
      {
        body: {
          category: 'abuse',
          target: { kind: 'character', publicNo: author.publicNo },
          ref: { kind: 'post', id: post.id },
          note: 'هذا المنشور فيه إساءة واضحة للناس',
        },
      },
      once(),
    );
    await work();
    const { items } = await content('adminReports', { query: {} });
    const report = items.find((item) => item.content === 'كلام يحتاج مراجعة')!;
    await content('adminDecideReport', {
      params: { id: report.id },
      body: { action: 'removal', note: 'فيه إساءة مباشرة للاعبين' },
    });
    expect(await code(read(reporter, post.id))).toBe('NOT_FOUND');
    const mine = (await read(author, post.id)).post;
    expect(mine).toMatchObject({ status: 'removed', removal: { appeal: null } });
    expect(mine.removal?.reason).toContain('إساءة');
    expect((await inbox(author, 'system'))[0]?.subject).toContain('النظام شال منشورك');

    const appeal = () =>
      author.api('appealPost', {
        params: { id: post.id },
        body: { note: 'المنشور مزح بين أصحاب وما فيه إساءة' },
      });
    expect((await appeal()).removal?.appeal).toBe('open');
    expect(await code(appeal())).toBe('STAGE_PASSED');
    const decide = (api: typeof content) =>
      api('adminDecideRemoval', {
        params: { id: post.id },
        body: { accepted: true, decision: 'راجعناه وما فيه مخالفة' },
      });
    expect(await code(decide(support))).toBe('FORBIDDEN');
    expect((await support('adminContent', { query: {} })).appeals).toHaveLength(1);
    await decide(content);
    expect((await read(reporter, post.id)).post.status).toBe('live');
  });

  it('التوثيق قرار مشرف، وما يجي مع العضوية', async () => {
    const player = await world.player('طالب توثيق');
    const content = await moderator();
    await player.api('startTrial', { body: { tier: 'diamond' } }, once());
    expect((await page(player, player)).player?.verified).toBe(false);
    const ask = () =>
      player.api(
        'requestVerification',
        { body: { note: 'حسابي الرسمي داخل اللعبة وعندي متابعين' } },
        once(),
      );
    await ask();
    expect(await code(ask())).toBe('CASE_EXISTS');
    const { verifications } = await content('adminContent', { query: {} });
    const row = verifications.find((item) => item.player.publicNo === player.publicNo)!;
    await content('adminDecideVerification', {
      params: { id: row.id },
      body: { accepted: true, decision: 'حساب نشيط ومعروف' },
    });
    expect((await page(player, player)).player?.verified).toBe(true);
    expect((await player.api('studio', {})).verification).toMatchObject({
      verified: true,
      status: 'accepted',
    });
    await content('adminRevokeVerification', {
      body: { target: { publicNo: player.publicNo }, reason: 'انتحال صفة جهة ثانية' },
    });
    expect((await page(player, player)).player?.verified).toBe(false);
  });
});

describe('الإعلان وأرباح المحتوى', () => {
  it('الوصول ينحسب مرة لكل شخص، والأرباح مرة وحدة، والباقي يرجع', async () => {
    const [author, buyer, fresh] = [
      await world.player('صانع محتوى'),
      await world.player('معلن', 10_000_000n),
      await world.player('حساب جديد'),
    ];
    const viewers = await Promise.all(
      Array.from({ length: 10 }, (_, index) => world.player(`مشاهد ${index + 1}`)),
    );
    world.clock.advance({ hours: 24 * 8 });
    for (const viewer of viewers) await follow(viewer, author);
    const posts: PostDto[] = [];
    for (let i = 0; i < 5; i += 1) posts.push(await write(author, `فكرة رقم ${i + 1}`));
    const studio = await author.api('studio', {});
    expect(studio.creator).toMatchObject({ eligible: true });
    expect(studio.creator.needs.every((item) => item.done)).toBe(true);
    expect((await buyer.api('studio', {})).creator.eligible).toBe(false);

    const own = await write(buyer, 'متجرنا فتح، حيّاكم الله');
    const start = (budgetMinor: string) =>
      buyer.api('startCampaign', { body: { postId: own.id, budgetMinor, days: 3 } }, once());
    expect(await code(start('19999'))).toBe('AMOUNT_TOO_SMALL');
    const before = await world.balance(buyer);
    const campaign = await start('20000');
    expect(campaign).toMatchObject({ label: 'ad', status: 'active', budgetMinor: '20000' });
    expect(await world.balance(buyer)).toBe(before - 20_000n);
    expect(await code(start('20000'))).toBe('AD_OPEN');

    // منشورات جديدة تبعد المنشور عن أول صفحة. اللي يشوفه بمكانه الطبيعي ما ينحسب على المعلن.
    await feed(viewers[9]!, 'latest');
    expect((await buyer.api('studio', {})).campaigns[0]!.reach).toBe(0);
    world.clock.advance({ minutes: 1 });
    for (let i = 0; i < 21; i += 1) await write(fresh, `يوميات ${i + 1}`);
    // الإعلان موسوم، وكل شخص ينحسب مرة، والمعلن نفسه والمسجل اليوم ما ينحسبون.
    const newcomer = await world.player('داخل اليوم');
    for (const viewer of [...viewers.slice(0, 4), author, buyer, newcomer]) {
      await Promise.all([feed(viewer, 'latest'), feed(viewer, 'latest')]);
    }
    const [shown] = (await feed(viewers[5]!, 'city')).filter((item) => item.sponsored !== null);
    expect(shown).toMatchObject({ id: own.id, sponsored: { label: 'ad', by: 'معلن' } });
    const running = (await buyer.api('studio', {})).campaigns[0]!;
    expect(running.reach).toBe(6);
    expect(running.spentMinor).toBe('1200');

    // تفاعل من ثلاثة أشخاص، وواحد منهم كرر عشر مرات.
    for (const viewer of viewers.slice(0, 3)) await like(viewer, posts[0]!.id);
    for (const post of posts) await like(viewers[0]!, post.id);
    world.clock.set('2026-07-09T18:25:00Z');
    const creatorBefore = await world.balance(author);
    await Promise.all([runDueJobs(world.deps, 'w1', 300), runDueJobs(world.deps, 'w2', 300)]);
    await work();
    expect((await world.balance(author)) - creatorBefore).toBe(720n);
    const [earning] = (await author.api('studio', {})).earnings;
    expect(earning).toMatchObject({ source: 'pool', engaged: 3, sharePpm: 1_000_000 });

    const stopped = await buyer.api('stopCampaign', { params: { id: campaign.id } }, once());
    expect(stopped).toMatchObject({ status: 'done', refundedMinor: '18800', reach: 6 });
    expect(await world.balance(buyer)).toBe(before - 1_200n);
  });

  it('الرعاية بموافقة صاحب المنشور، ورفضها يرجع المبلغ كامل', async () => {
    const [author, brand, viewer] = [
      await world.player('مؤثر'),
      await world.player('راعي', 5_000_000n),
      await world.player('متفرج'),
    ];
    world.clock.advance({ hours: 25 });
    const closed = await write(author, 'بدون رعاية');
    const open = await write(author, 'مراجعة لسيارات السوق', { sponsorable: true });
    const sponsor = (postId: string) =>
      brand.api('startCampaign', { body: { postId, budgetMinor: '50000', days: 1 } }, once());
    expect(await code(sponsor(closed.id))).toBe('NOT_SPONSORABLE');
    const answer = (id: string, accept: boolean, who = author) =>
      who.api('answerCampaign', { params: { id }, body: { accept } }, once());

    const first = await sponsor(open.id);
    expect(first).toMatchObject({ label: 'sponsor', status: 'asked' });
    expect(await code(answer(first.id, true, viewer))).toBe('NOT_FOUND');
    const balance = await world.balance(brand);
    expect((await answer(first.id, false)).status).toBe('refused');
    expect((await world.balance(brand)) - balance).toBe(50_000n);
    expect(await code(answer(first.id, true))).toBe('STAGE_PASSED');

    const second = await sponsor(open.id);
    await answer(second.id, true);
    const shown = (await feed(viewer, 'latest')).filter((item) => item.sponsored !== null);
    // المنشور نفسه ما ينعرض مرتين: إما في مكانه أو كإعلان في صفحة ما هو فيها.
    expect(shown.filter((item) => item.id === open.id).length).toBeLessThanOrEqual(1);
    // ما أحد رد خلال يومين: يرجع المبلغ تلقائياً.
    const other = await write(author, 'منشور ثاني للرعاية', { sponsorable: true });
    const third = await sponsor(other.id);
    const held = await world.balance(brand);
    world.clock.advance({ hours: 49 });
    await work();
    expect((await world.balance(brand)) - held).toBeGreaterThanOrEqual(50_000n);
    const { campaigns } = await brand.api('studio', {});
    expect(campaigns.find((item) => item.id === third.id)?.status).toBe('refused');
    expect(campaigns.find((item) => item.id === second.id)?.status).toBe('done');
  });
});

describe('الأخبار', () => {
  it('الخبر من حدث فعلي وبوقته ومرة وحدة، وينفصل عن رأي اللاعب', async () => {
    const owner = await world.player('مؤسسة', 30_000_000n);
    const at = world.clock.now().toISOString();
    const company = await found(owner, 'trade', 20_000_000n, 'نخلة');
    await write(owner, 'رأيي إن السوق بيرتفع');
    const { items, topics } = await owner.api('news', { query: { topic: 'company' } });
    expect(topics).toHaveLength(9);
    const own = items.filter((item) => item.title.includes(company.name));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      topic: 'company',
      cityName: 'الرياض',
      happenedAt: at,
      shareable: true,
      link: { type: 'module', id: 'community', ref: `company:${company.id}` },
    });
    expect(JSON.stringify(items)).not.toContain('رأيي');
    const shared = await write(owner, 'خبرنا وصل', {
      attachment: { kind: 'news', id: own[0]!.id },
    });
    expect(shared.attachment).toMatchObject({ kind: 'news', title: own[0]!.title });
    expect(JSON.stringify(items)).not.toContain('300,000');

    // صفحات الأخبار ما تكرر ولا تفوّت شي، ومعها أخبار الأسهم من سجلها.
    await world.db
      .insertInto('news')
      .values(
        Array.from({ length: 45 }, (_, index) => ({
          id: crypto.randomUUID(),
          world_id: owner.me.world.id,
          topic: 'city' as const,
          city_id: null,
          title: `خبر ${index}`,
          body: 'اختبار الصفحات',
          link: null,
          source_key: `test:${index}`,
          happened_at: new Date(world.clock.now().getTime() - Math.floor(index / 3) * 60_000),
          created_at: world.clock.now(),
        })),
      )
      .execute();
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const next = await owner.api('news', { query: { topic: 'city', cursor } });
      seen.push(...next.items.map((item) => item.id));
      cursor = next.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThanOrEqual(45);
  });

  it('صفحة الشركة فيها عروضها، والنشر باسمها لمن يديرها بس', async () => {
    const [owner, other] = [
      await world.player('مالكة', 40_000_000n),
      await world.player('غريب', 1_000_000n),
    ];
    const company = await found(owner, 'food', 20_000_000n, 'مذاق');
    const post = await write(owner, 'افتتاحنا اليوم', { companyId: company.id });
    expect(post.author).toMatchObject({ kind: 'company', id: company.id, verified: false });
    expect(await code(write(other, 'منتحل', { companyId: company.id }))).toMatch(
      /FORBIDDEN|NOT_FOUND/,
    );
    await other.api('follow', { body: { target: { companyId: company.id }, on: true } });
    const view = await other.api('companyPage', { params: { id: company.id } });
    expect(view).toMatchObject({
      kind: 'company',
      followers: 1,
      posts: 1,
      iFollow: true,
      mine: false,
    });
    expect(ids(await feed(other, 'following'))).toContain(post.id);
    expect(ids((await other.api('pagePosts', { query: { companyId: company.id } })).items)).toEqual(
      [post.id],
    );
  });
});

describe('حذف الحساب', () => {
  it('منشوراته ومتابعاته تنشال، وإعلانه يوقف قبل ما ينقفل حسابه', async () => {
    const [leaver, friend] = [await world.player('مغادر', 1_000_000n), await world.player('صديق')];
    await follow(leaver, friend);
    await follow(friend, leaver);
    const post = await write(leaver, 'آخر منشور');
    const theirs = await write(friend, 'منشور صديقي');
    await like(leaver, theirs.id);
    await leaver.api(
      'startCampaign',
      { body: { postId: post.id, budgetMinor: '30000', days: 1 } },
      once(),
    );
    await leaver.api(
      'deleteAccount',
      { body: { password: PASSWORD, confirm: 'احذف حسابي' } },
      once(),
    );
    expect(await code(read(friend, post.id))).toBe('NOT_FOUND');
    expect(await page(friend, friend)).toMatchObject({ followers: 0, following: 0 });
    expect((await read(friend, theirs.id)).post.likes).toBe(0);
    const open = await world.db
      .selectFrom('campaigns')
      .select('status')
      .where('post_id', '=', post.id)
      .executeTakeFirstOrThrow();
    expect(open.status).toBe('done');
    await fundForTest(world.deps, friend.characterId, 1n);
  });
});
