import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { Permission, PlatformPermission, PlatformRole, MerchantRole } from '@tasanad/domain';
import { Errors } from './errors.js';

export type DeviceKind = 'POS' | 'KDS' | 'PICKUP_DISPLAY' | 'CUSTOMER_DISPLAY' | 'MENU_SCREEN' | 'KIOSK';

export interface MembershipCtx {
  id: string;
  role: MerchantRole;
  permissions: Set<Permission>;
  maxDiscountBp: number;
  branchIds: string[] | null;
}

export interface AuthContext {
  kind: 'USER' | 'DEVICE';
  userId: string | null;
  sessionId: string | null;
  fullName: string | null;
  platformRole: PlatformRole | null;
  phoneVerified: boolean;
  tenantId: string | null;
  tenantStatus: string | null;
  membership: MembershipCtx | null;
  device: { id: string; kind: DeviceKind; branchId: string } | null;
}

export interface TasanadRequest extends Request {
  auth?: AuthContext;
  requestId: string;
  rawBody?: Buffer;
  locale: 'ar' | 'en';
}

export const META_PUBLIC = 'tsn:public';
export const META_AUTHENTICATED = 'tsn:authenticated';
export const META_PERMS = 'tsn:perms';
export const META_PLATFORM_PERM = 'tsn:platformPerm';
export const META_TENANT_STATUSES = 'tsn:tenantStatuses';
export const META_DEVICE_KINDS = 'tsn:deviceKinds';

/** مسار عام بدون تسجيل دخول */
export const Public = () => SetMetadata(META_PUBLIC, true);
/** يتطلب مستخدمًا مسجلًا فقط (بدون منشأة) */
export const Authenticated = () => SetMetadata(META_AUTHENTICATED, true);
/** يتطلب عضوية في المنشأة الحالية مع الصلاحيات المحددة (كلها) */
export const Perm = (...perms: Permission[]) => SetMetadata(META_PERMS, perms);
/** يتطلب صلاحية من صلاحيات فريق تسنّد */
export const PlatformPerm = (perm: PlatformPermission) => SetMetadata(META_PLATFORM_PERM, perm);
/** حالات المنشأة المسموحة (الافتراضي: ACTIVE و GRACE) */
export const TenantStatuses = (...s: string[]) => SetMetadata(META_TENANT_STATUSES, s);
/** يسمح لأجهزة مقترنة من هذه الأنواع بدل المستخدم */
export const DeviceKinds = (...k: DeviceKind[]) => SetMetadata(META_DEVICE_KINDS, k);

export const Ctx = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<TasanadRequest>();
  if (!req.auth) throw Errors.unauthenticated();
  return req.auth;
});

export const OptionalCtx = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext | null => {
  return ctx.switchToHttp().getRequest<TasanadRequest>().auth ?? null;
});

export const Req = createParamDecorator((_: unknown, ctx: ExecutionContext): TasanadRequest => ctx.switchToHttp().getRequest());

/** يرجع معرف المنشأة أو يرمي خطأ */
export function tenantOf(ctx: AuthContext): string {
  if (!ctx.tenantId) throw Errors.forbidden();
  return ctx.tenantId;
}

export function userOf(ctx: AuthContext): string {
  if (!ctx.userId) throw Errors.unauthenticated();
  return ctx.userId;
}

export function assertBranchAccess(ctx: AuthContext, branchId: string): void {
  if (ctx.device) {
    if (ctx.device.branchId !== branchId) throw Errors.forbidden('branch');
    return;
  }
  const allowed = ctx.membership?.branchIds;
  if (allowed && !allowed.includes(branchId)) throw Errors.forbidden('branch');
}

export function hasPerm(ctx: AuthContext, p: Permission): boolean {
  return !!ctx.membership?.permissions.has(p);
}
