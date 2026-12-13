import { z } from 'zod';
import { Errors } from './errors.js';

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw Errors.validation(r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })));
  }
  return r.data;
}

export const zUuid = z.string().uuid();
export const zHalalas = z.number().int().min(0).max(1_000_000_000_00);
export const zPositiveHalalas = z.number().int().min(1).max(1_000_000_000_00);

export const zPage = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
