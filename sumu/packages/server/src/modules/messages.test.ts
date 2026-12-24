import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { once, useBusiness } from '../testing/business.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { createAdmin } from './admin.ts';

const world = useWorld();
const { work } = useBusiness(world);
const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;

const open = async (player: TestPlayer, other: TestPlayer) =>
  player.api('openDirect', { body: { publicNo: other.publicNo } });
const send = (player: TestPlayer, id: string, body: string, media?: string) =>
  player.api('sendMessage', { params: { id }, body: { body, media } }, once());
const list = (player: TestPlayer, tab: 'active' | 'request' = 'active') =>
  player.api('threads', { query: { tab } });
const read = (player: TestPlayer, id: string, before?: number) =>
  player.api('thread', { params: { id }, query: { before } });
const answer = (player: TestPlayer, id: string, accept: boolean) =>
  player.api('answerRequest', { params: { id }, body: { accept } });
const alerts = async (player: TestPlayer) =>
  (await player.api('notifications', { query: {} })).items.filter(
    (item) => item.kind === 'message',
  );

describe('المحادثات', () => {
  it('محادثة وحدة لكل اثنين حتى لو فتحوها سوا، والرسالة ما تتكرر', async () => {
    const [a, b] = [await world.player('خالد'), await world.player('مها')];
    await a.api('follow', { body: { target: { publicNo: b.publicNo }, on: true } });
    await b.api('follow', { body: { target: { publicNo: a.publicNo }, on: true } });
    const opened = await Promise.all([open(a, b), open(b, a), open(a, b)]);
    expect(new Set(opened.map((item) => item.id)).size).toBe(1);
    const id = opened[0]!.id;
    // المحادثة الفاضية ما تطلع بالقائمة.
    expect((await list(b)).items).toEqual([]);
    const key = once();
    const body = { params: { id }, body: { body: 'السلام عليكم' } };
    await Promise.all([a.api('sendMessage', body, key), a.api('sendMessage', body, key)]);
    await Promise.all([send(a, id, 'وش أخبارك؟'), send(a, id, 'وش علومك؟')]);
    const view = await read(b, id);
    expect(view.messages).toHaveLength(3);
    expect(view.messages.map((item) => item.seq)).toEqual([1, 2, 3]);
    expect(view.messages[0]).toMatchObject({ body: 'السلام عليكم', mine: false });
    expect((await list(b)).items[0]).toMatchObject({ id, kind: 'direct', name: 'خالد' });
    expect((await list(b)).unread).toBeGreaterThan(0);
    // أول رسالة غير مقروءة تنبّه، والباقي يكتفي بالعداد.
    expect(await alerts(b)).toHaveLength(1);
    await b.api('readThread', { params: { id }, body: { seq: 3 } });
    expect((await list(b)).unread).toBe(0);
    expect((await alerts(b)).every((item) => item.readAt !== null)).toBe(true);
    await send(a, id, 'نكمل بكرة');
    expect(await alerts(b)).toHaveLength(2);
    expect((await list(b)).items[0]?.unread).toBe(1);
  });

  it('رسالة الغريب طلب بدون تنبيه: ثلاث رسايل بدون صور، والرفض يقفلها بصمت', async () => {
    const [stranger, target] = [await world.player('غريب'), await world.player('مشهورة')];
    const { id } = await open(stranger, target);
    await send(stranger, id, 'مرحبا');
    const picture = await stranger.api('uploadMedia', {
      body: {
        data: (
          await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
            .jpeg()
            .toBuffer()
        ).toString('base64'),
      },
    });
    expect(await code(send(stranger, id, 'صورة', picture.id))).toBe('VALIDATION');
    await send(stranger, id, 'عندي عرض');
    await send(stranger, id, 'ردي علي');
    expect(await code(send(stranger, id, 'رابعة'))).toBe('MESSAGES_CLOSED');
    expect(await alerts(target)).toEqual([]);
    const inbox = await list(target);
    expect(inbox).toMatchObject({ items: [], requests: 1, unread: 0 });
    expect((await list(target, 'request')).items[0]).toMatchObject({ id, unread: 3 });
    await answer(target, id, false);
    expect((await list(target)).requests).toBe(0);
    // المرسل ما يعرف إنها رفضته، لكن رسايله ما توصل.
    expect(await code(send(stranger, id, 'وينك'))).toBe('MESSAGES_CLOSED');
    // إذا هي فتحت المحادثة رجعت طبيعية.
    const again = await open(target, stranger);
    expect(again.id).toBe(id);
    await send(target, id, 'هلا، تفضل');
    await send(stranger, id, 'شكراً');
    expect((await read(target, id)).messages.at(-1)?.body).toBe('شكراً');
  });

  it('الرد على الطلب قبول له، والإعدادات والحظر والمعلومات الخاصة محترمة', async () => {
    const [a, b, c] = [
      await world.player('سالم'),
      await world.player('منى'),
      await world.player('راشد'),
    ];
    const { id } = await open(a, b);
    await send(a, id, 'عندك محل للإيجار؟');
    await send(b, id, 'إيه موجود');
    expect((await list(b)).items.map((item) => item.id)).toEqual([id]);
    expect(await code(send(a, id, 'هذا جوالي 0501234567'))).toBe('CONTENT_PRIVATE');

    await b.api('updateSocial', { body: { messagePolicy: 'closed' } });
    expect(await code(open(c, b))).toBe('MESSAGES_CLOSED');
    await b.api('follow', { body: { target: { publicNo: c.publicNo }, on: true } });
    world.clock.advance({ seconds: 5 });
    const direct = await open(c, b);
    await send(c, direct.id, 'تابعتني فراسلتك');
    expect((await list(b)).items[0]?.id).toBe(direct.id);

    // الحظر يقفل المحادثة القائمة للطرفين، وما يوصل منها تنبيه ولا تظهر بالبحث.
    await b.api('block', { body: { publicNo: a.publicNo } });
    const before = (await alerts(b)).length;
    expect(await code(send(a, id, 'ليش؟'))).toBe('MESSAGES_CLOSED');
    expect(await code(send(b, id, 'انتهى'))).toBe('MESSAGES_CLOSED');
    expect(await alerts(b)).toHaveLength(before);
    expect((await a.api('searchPlayers', { query: { q: 'منى' } })).players).toEqual([]);
    expect((await read(a, id)).canSend).toBe(false);
  });

  it('المجموعة: الدعوة بموافقة، والأدوار، والمالك إذا طلع تنتقل لأقدم عضو', async () => {
    const [owner, friend, invited, outsider] = [
      await world.player('المؤسس'),
      await world.player('الصديق'),
      await world.player('المدعو'),
      await world.player('خارجي'),
    ];
    await friend.api('follow', { body: { target: { publicNo: owner.publicNo }, on: true } });
    const { id } = await owner.api(
      'createGroup',
      { body: { name: 'تجار الملز', members: [friend.publicNo, invited.publicNo] } },
      once(),
    );
    expect((await list(friend)).items.map((item) => item.id)).toContain(id);
    expect((await list(invited)).requests).toBe(1);
    expect(await code(read(outsider, id))).toBe('NOT_FOUND');
    expect(await code(send(outsider, id, 'أنا هنا'))).toBe('NOT_FOUND');
    await send(owner, id, 'حيّاكم الله');
    await answer(invited, id, true);
    await send(invited, id, 'شكراً على الدعوة');
    const change = (player: TestPlayer, body: { add: string[]; remove?: string }) =>
      player.api('changeMembers', { params: { id }, body });
    expect(await code(change(friend, { add: [outsider.publicNo] }))).toBe('FORBIDDEN');
    await change(owner, { add: [], remove: invited.publicNo });
    expect(await code(send(invited, id, 'رجعوني'))).toMatch(/NOT_FOUND|MESSAGES_CLOSED/);
    await owner.api('updateGroup', { params: { id }, body: { name: 'تجار الرياض' } });
    const messages = (await read(friend, id)).messages;
    const events = messages.filter((item) => item.kind === 'event').map((item) => item.body);
    expect(events.join('|')).toContain('أنشأ المجموعة');
    expect(events.join('|')).toContain('أخرج المدعو');
    expect(events.join('|')).toContain('غيّر الاسم إلى «تجار الرياض»');
    await owner.api('leaveThread', { params: { id } });
    const after = await read(friend, id);
    expect(after.thread.name).toBe('تجار الرياض');
    expect(after.members.find((item) => item.player.publicNo === friend.publicNo)?.role).toBe(
      'owner',
    );
    await change(friend, { add: [outsider.publicNo] });
    expect((await list(outsider)).requests).toBe(1);
  });

  it('حذف الرسالة يمسح نصها عند الكل، والصفحات ما تفوّت شي', async () => {
    const [a, b] = [await world.player('ناصر'), await world.player('أمل')];
    await b.api('follow', { body: { target: { publicNo: a.publicNo }, on: true } });
    const { id } = await open(a, b);
    for (let i = 1; i <= 35; i += 1) await send(a, id, `رسالة ${i}`);
    const last = await read(b, id);
    expect(last.messages).toHaveLength(30);
    expect(last.messages.at(-1)?.body).toBe('رسالة 35');
    const older = await read(b, id, last.messages[0]!.seq);
    expect(older.messages.map((item) => item.body)).toEqual([
      'رسالة 1',
      'رسالة 2',
      'رسالة 3',
      'رسالة 4',
      'رسالة 5',
    ]);
    const target = last.messages.at(-1)!;
    expect(await code(b.api('deleteMessage', { params: { id: target.id } }))).toBe('NOT_FOUND');
    await a.api('deleteMessage', { params: { id: target.id } });
    const gone = (await read(b, id)).messages.at(-1)!;
    expect(gone).toMatchObject({ id: target.id, status: 'deleted', body: '' });
    expect(JSON.stringify(await list(b))).not.toContain('رسالة 35');
  });

  it('البلاغ عن رسالة يوصل للمشرف بنصها، وحذف الحساب يمسح رسايله', async () => {
    const [bad, victim] = [await world.player('مزعج'), await world.player('متضرر')];
    const { id } = await open(bad, victim);
    await send(bad, id, 'كلام مزعج جداً');
    const [message] = (await read(victim, id)).messages;
    await victim.api(
      'fileReport',
      {
        body: {
          category: 'abuse',
          target: { kind: 'character', publicNo: bad.publicNo },
          ref: { kind: 'message', id: message!.id },
          note: 'أزعجني في الرسايل بكلام جارح',
        },
      },
      once(),
    );
    await work();
    await createAdmin(world.deps, {
      username: 'mod1',
      password: PASSWORD,
      name: 'مشرف',
      roles: ['content'],
      origin: 'dev',
    });
    const { token } = await world.api()('adminLogin', {
      body: { username: 'mod1', password: PASSWORD },
    });
    const { items } = await world.api(token)('adminReports', { query: {} });
    expect(items.some((item) => item.content === 'كلام مزعج جداً')).toBe(true);
    await bad.api('deleteAccount', { body: { password: PASSWORD, confirm: 'احذف حسابي' } }, once());
    const view = await read(victim, id);
    expect(JSON.stringify(view)).not.toContain('كلام مزعج');
    expect(view.canSend).toBe(false);
  });
});
