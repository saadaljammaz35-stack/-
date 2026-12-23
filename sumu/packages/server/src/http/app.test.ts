import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { useWorld } from '../testing/index.ts';

const world = useWorld();
const call = (path: string, init?: RequestInit) =>
  createApp(world.deps).request(`http://sumu.test${path}`, init);

describe('طبقة HTTP', () => {
  it('الصحة تعيد ساعة الخادم وترويسات آمنة', async () => {
    const response = await call('/v1/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      serverTime: world.clock.now().toISOString(),
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('الخطأ له رمز وعبارة ومعرّف تتبع، بلا تفاصيل داخلية', async () => {
    const response = await call('/v1/auth/login', {
      method: 'POST',
      body: '{ مكسور',
      headers: { 'content-type': 'application/json' },
    });
    expect(response.status).toBe(400);
    const { error } = (await response.json()) as { error: Record<string, unknown> };
    expect(error).toMatchObject({
      code: 'VALIDATION',
      message: expect.stringContaining('راجعها'),
      requestId: expect.stringMatching(/^[0-9a-f]{16}$/),
    });
    expect((await call('/v1/none-such')).status).toBe(404);
  });

  it('أسماء الحقول الناقصة تظهر، وقيمها لا', async () => {
    const response = await call('/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'x', password: 'secret-value-1' }),
      headers: { 'content-type': 'application/json' },
    });
    const body = JSON.stringify(await response.json());
    expect(body).toContain('body.username');
    expect(body).not.toContain('secret-value-1');
  });

  it('يرفض جسماً ضخماً، ويطلب مفتاح عدم التكرار للكتابات الحساسة', async () => {
    const big = await call('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ x: 'a'.repeat(70_000) }),
      headers: { 'content-type': 'application/json' },
    });
    expect(big.status).toBe(400);
    const player = await world.player('مفتاح');
    const response = await call('/v1/transfers', {
      method: 'POST',
      body: JSON.stringify({ quoteId: randomUUID() }),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${player.token}` },
    });
    expect(await response.json()).toMatchObject({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED' } });
  });

  it('عطل داخلي لا يسرّب رسالته، ويُسجل بمعرّف التتبع', async () => {
    const lines: string[] = [];
    const log = {
      info() {},
      warn() {},
      error: (event: string, fields?: Record<string, unknown>) =>
        void lines.push(JSON.stringify({ event, ...fields })),
    };
    const broken = createApp({
      ...world.deps,
      log,
      clock: {
        now: () => {
          throw new Error('كلمة-داخلية');
        },
      },
    });
    const response = await broken.request('http://sumu.test/v1/health');
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain('كلمة-داخلية');
    const { requestId } = (JSON.parse(text) as { error: { requestId: string } }).error;
    expect(lines.join()).toContain(requestId);
    expect(lines.join()).toContain('كلمة-داخلية');
  });
});
