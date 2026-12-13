import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { platformCan, type Permission, type PlatformPermission } from '@tasanad/domain';
import {
  type DeviceKind,
  META_AUTHENTICATED,
  META_DEVICE_KINDS,
  META_PERMS,
  META_PLATFORM_PERM,
  META_PUBLIC,
  META_TENANT_STATUSES,
  type TasanadRequest,
} from './auth-context.js';
import { Errors } from './errors.js';
import { readCookie, SESSION_COOKIE, SessionsService } from './sessions.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * الحارس العام: كل مسار مغلق افتراضيًا ما لم يُعلَّم @Public().
 * الصلاحيات تُفحص هنا في الخادم — لا يعتمد على إخفاء الأزرار ولا على قيم من الواجهة.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<TasanadRequest>();
    const targets = [context.getHandler(), context.getClass()];
    const get = <T>(key: string) => this.reflector.getAllAndOverride<T | undefined>(key, targets);

    const isPublic = get<boolean>(META_PUBLIC) === true;
    const perms = get<Permission[]>(META_PERMS);
    const platformPerm = get<PlatformPermission>(META_PLATFORM_PERM);
    const tenantStatuses = get<string[]>(META_TENANT_STATUSES) ?? ['ACTIVE', 'GRACE'];
    const deviceKinds = get<DeviceKind[]>(META_DEVICE_KINDS) ?? [];
    const needsAuth = get<boolean>(META_AUTHENTICATED) === true;

    // 1) استخراج بيانات الاعتماد
    const authz = req.headers.authorization;
    let viaCookie = false;
    if (authz?.startsWith('Device ')) {
      req.auth = (await this.sessions.resolveDevice(authz.slice(7).trim())) ?? undefined;
      if (!req.auth && !isPublic) throw Errors.unauthenticated();
    } else {
      const token = readCookie(req.headers.cookie, SESSION_COOKIE) ?? (authz?.startsWith('Bearer ') ? authz.slice(7).trim() : null);
      viaCookie = !!readCookie(req.headers.cookie, SESSION_COOKIE);
      if (token) req.auth = (await this.sessions.resolveSession(token)) ?? undefined;
    }

    if (isPublic) return true;
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();

    // 2) حماية CSRF للطلبات المعتمدة على الكوكي
    if (viaCookie && !SAFE_METHODS.has(req.method) && req.headers['x-requested-with'] !== 'tasanad') {
      throw Errors.forbidden('csrf');
    }

    // 3) مسارات فريق تسنّد (TASANAD OS)
    if (platformPerm) {
      if (auth.kind !== 'USER' || !platformCan(auth.platformRole, platformPerm)) throw Errors.forbidden(platformPerm);
      return true;
    }

    // 4) مسارات المنشأة
    if (perms || deviceKinds.length) {
      if (auth.kind === 'DEVICE') {
        if (!auth.device || !deviceKinds.includes(auth.device.kind)) throw Errors.forbidden('device');
      } else {
        if (!auth.tenantId || !auth.membership) throw Errors.forbidden('membership');
        for (const p of perms ?? []) if (!auth.membership.permissions.has(p)) throw Errors.forbidden(p);
      }
      if (!auth.tenantStatus || !tenantStatuses.includes(auth.tenantStatus)) throw Errors.tenantInactive(auth.tenantStatus ?? 'NONE');
      return true;
    }

    if (needsAuth) {
      if (auth.kind !== 'USER') throw Errors.forbidden();
      return true;
    }
    // افتراضيًا: أي مسار غير معلّم يرفض (آمن افتراضيًا)
    throw Errors.forbidden('route-not-annotated');
  }
}
