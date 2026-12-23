import { z } from './zod.ts';
import type { ErrorCode } from './errors.ts';
import { Id } from './schemas.ts';

export type RouteAuth = 'none' | 'user' | 'player' | 'admin';

export interface RouteDef {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly path: `/v1/${string}` | `/admin/v1/${string}`;
  readonly auth: RouteAuth;
  readonly summary: string;
  readonly idempotent?: true;
  readonly params?: z.ZodObject;
  readonly query?: z.ZodObject;
  readonly body?: z.ZodType;
  readonly response: z.ZodType;
  readonly errors?: readonly ErrorCode[];
}

export const route = <const R extends RouteDef>(definition: R): R => definition;
export const Ok = z.object({ ok: z.literal(true) });
export const byId = z.object({ id: Id });
export const cursor = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
