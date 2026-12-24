import { describe, expect, it } from 'vitest';
import { ApiError, createClient, NetworkError } from './client.ts';
import { defaultLayout, MODULES, moduleStatus, resolveLayout } from './modules.ts';
import { buildOpenApi } from './openapi.ts';
import { routes } from './routes.ts';
import { DisplayName, Username } from './schemas.ts';

describe('المسارات', () => {
  it('ما فيه مسار يبلع مسار ثاني بعده', () => {
    const list = Object.values(routes);
    const hidden = list.flatMap((first, index) =>
      list.slice(index + 1).flatMap((later) => {
        const [a, b] = [first.path.split('/'), later.path.split('/')];
        const swallows =
          first.method === later.method &&
          a.length === b.length &&
          a.every((part, at) => part === b[at] || part.startsWith('{'));
        return swallows ? [`${first.path} > ${later.path}`] : [];
      }),
    );
    expect(hidden).toEqual([]);
  });
});

describe('وحدات الجوال', () => {
  it('عالم العرض: 3 بارزة و12 في تطبيقاتي و9 في أخرى كما في الصورة', () => {
    expect(MODULES.filter((module) => module.placement === 'featured')).toHaveLength(3);
    const layout = defaultLayout('demo');
    expect(layout.apps).toHaveLength(12);
    expect(layout.other).toHaveLength(9);
  });

  it('عالم اللعب لا يعرض وحدة غير مبنية', () => {
    const layout = defaultLayout('play');
    for (const id of [...layout.apps, ...layout.other]) {
      expect(
        moduleStatus(
          MODULES.find((module) => module.id === id)!,
          'play',
        ),
      ).toBe('live');
    }
    expect(MODULES.some((module) => moduleStatus(module, 'play') === 'preview')).toBe(false);
  });

  it('الترتيب المحفوظ يبقى عند إضافة وحدات، والمثبّت يرجع دائماً', () => {
    const base = defaultLayout('demo');
    const saved = {
      apps: base.apps.slice(3).reverse(),
      other: base.other,
      removed: ['main_bank', 'contracts'] as const,
    };
    const resolved = resolveLayout('demo', saved);
    expect(resolved.apps.slice(0, 9)).toEqual(saved.apps);
    expect(resolved.apps).toContain('main_bank');
    expect(resolved.apps).not.toContain('contracts');
    expect(new Set([...resolved.apps, ...resolved.other]).size).toBe(
      resolved.apps.length + resolved.other.length,
    );
  });

  it('لا اسم تطبيق أو جهة حقيقية في الأسماء المعروضة', () => {
    const real = [
      'أبشر',
      'توكلنا',
      'ناجز',
      'الراجحي',
      'الأهلي',
      'السعودية',
      'ناس',
      'عقار',
      'نون',
      'جاهز',
      'هنقرستيشن',
      'تداول',
      'صحتي',
      'اعتماد',
    ];
    for (const { name } of MODULES)
      for (const word of name.split(' ')) expect(real, name).not.toContain(word);
  });
});

describe('النصوص', () => {
  it('ينظف الأسماء من المحارف الخفية والمسافات', () => {
    expect(DisplayName.parse('  سعد\u202e\u200b   العتيبي ')).toBe('سعد العتيبي');
    expect(DisplayName.safeParse('\u200b\u200b\u200b').success).toBe(false);
    expect(Username.parse('  Saad_99 ')).toBe('saad_99');
    expect(Username.safeParse('سعد').success).toBe(false);
  });
});

describe('OpenAPI', () => {
  it('كل مسار موصوف، ومعرّفاته فريدة، ومراجعه موجودة', () => {
    const document = buildOpenApi('test') as {
      paths: Record<string, Record<string, { operationId: string }>>;
      components: { schemas: Record<string, unknown> };
    };
    const operations = Object.values(document.paths).flatMap((path) =>
      Object.values(path).map((operation) => operation.operationId),
    );
    expect(operations.sort()).toEqual(Object.keys(routes).sort());
    const references = [
      ...JSON.stringify(document).matchAll(/#\/components\/schemas\/([\w-]+)/g),
    ].map((match) => match[1]!);
    for (const name of new Set(references))
      expect(document.components.schemas, name).toHaveProperty(name);
  });
});

describe('العميل', () => {
  const client = (respond: () => Promise<Response>) =>
    createClient({ baseUrl: () => 'http://x.test', token: () => 'token', fetch: respond });
  const attempt = async (respond: () => Promise<Response>) =>
    client(respond)('health', {}).then(
      () => null,
      (error: unknown) => error,
    );

  it('يفرّق بين رفض مفهوم ونتيجة غامضة', async () => {
    const refused = await attempt(async () =>
      Response.json(
        { error: { code: 'INSUFFICIENT_FUNDS', message: 'رصيدك ما يكفي', requestId: 'r1' } },
        { status: 409 },
      ),
    );
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ code: 'INSUFFICIENT_FUNDS', requestId: 'r1' });
    expect(await attempt(async () => Promise.reject(new TypeError('offline')))).toBeInstanceOf(
      NetworkError,
    );
    expect(
      await attempt(async () => new Response('<html>502</html>', { status: 502 })),
    ).toBeInstanceOf(NetworkError);
    expect(await attempt(async () => Response.json({}, { status: 503 }))).toBeInstanceOf(
      NetworkError,
    );
  });

  it('المهلة تنهي الانتظار كنتيجة غامضة', async () => {
    const slow = createClient({
      baseUrl: () => 'http://x.test',
      token: () => null,
      timeoutMs: 20,
      fetch: (request) =>
        new Promise((_, reject) =>
          request.signal.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    });
    await expect(slow('health', {})).rejects.toBeInstanceOf(NetworkError);
  });
});
