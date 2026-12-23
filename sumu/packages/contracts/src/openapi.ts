import { z } from './zod.ts';
import { ERRORS } from './errors.ts';
import { routes, type RouteDef } from './routes.ts';
import { ErrorBody } from './schemas.ts';

type Json = Record<string, unknown>;

/** ملف OpenAPI 3.1 من جدول المسارات نفسه، فلا يبتعد التوصيف عن التنفيذ. */
export function buildOpenApi(version: string): Json {
  const components: Json = {};
  const schemaOf = (schema: z.ZodType, io: 'input' | 'output'): Json => {
    const {
      $defs,
      $schema: _dialect,
      ...json
    } = z.toJSONSchema(schema, {
      io,
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }) as Json & { $defs?: Json };
    Object.assign(components, $defs ?? {});
    return JSON.parse(JSON.stringify(json).replaceAll('#/$defs/', '#/components/schemas/')) as Json;
  };

  const paths: Record<string, Json> = {};
  for (const [name, definition] of Object.entries(routes) as [string, RouteDef][]) {
    const parameters: Json[] = [];
    for (const [where, schema] of [
      ['path', definition.params],
      ['query', definition.query],
    ] as const) {
      if (schema === undefined) continue;
      for (const [key, field] of Object.entries(schema.shape) as [string, z.ZodType][]) {
        parameters.push({
          name: key,
          in: where,
          required: where === 'path' || !field.safeParse(undefined).success,
          schema: schemaOf(field, 'input'),
        });
      }
    }
    if (definition.idempotent) {
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
        description: 'مفتاح ثابت للطلب. الإعادة بالمفتاح والبيانات نفسها تعيد النتيجة الأصلية.',
        schema: { type: 'string', format: 'uuid' },
      });
    }
    const failures = [
      ...(definition.params || definition.query || definition.body
        ? (['VALIDATION'] as const)
        : []),
      ...(definition.auth === 'none' ? [] : (['UNAUTHENTICATED'] as const)),
      ...(definition.errors ?? []),
    ];
    const byStatus = new Map<number, string[]>();
    for (const code of failures) {
      const { status } = ERRORS[code];
      byStatus.set(status, [...(byStatus.get(status) ?? []), `${code}: ${ERRORS[code].ar}`]);
    }
    const responses: Json = {
      200: {
        description: 'نجاح',
        content: { 'application/json': { schema: schemaOf(definition.response, 'output') } },
      },
    };
    for (const [status, lines] of byStatus) {
      responses[status] = {
        description: lines.join('\n'),
        content: { 'application/json': { schema: schemaOf(ErrorBody, 'output') } },
      };
    }
    (paths[definition.path] ??= {})[definition.method.toLowerCase()] = {
      operationId: name,
      summary: definition.summary,
      tags: [
        definition.path.startsWith('/admin') ? 'admin' : (definition.path.split('/')[2] ?? ''),
      ],
      ...(definition.auth === 'none' ? { security: [] } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(definition.body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: schemaOf(definition.body, 'input') } },
            },
          }
        : {}),
      responses,
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'SUMU API',
      version,
      description: 'واجهات لعبة سُمُوّ. كل الأموال والوثائق افتراضية داخل اللعبة.',
    },
    security: [{ bearer: [] }],
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: components,
    },
  };
}
