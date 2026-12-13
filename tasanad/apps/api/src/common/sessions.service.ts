import { Inject, Injectable } from '@nestjs/common';
import { effectivePermissions, DEFAULT_MAX_DISCOUNT_BP, type MerchantRole, type PlatformRole } from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../config.js';
import { DbService, maybe, type Db } from '../db/db.service.js';
import { hmac, randomToken } from './crypto.js';
import type { AuthContext, DeviceKind } from './auth-context.js';

export const SESSION_COOKIE = 'tsn_session';
export const SESSION_TTL_DAYS = 30;

/** كوكي الجلسة: HttpOnly + SameSite=Lax (+ Secure في الإنتاج). */
export function setSessionCookie(res: { cookie: (name: string, value: string, opts: Record<string, unknown>) => unknown }, token: string, secure: boolean): void {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: SESSION_TTL_DAYS * 86_400_000 });
}

interface SessionRow {
  session_id: string;
  user_id: string;
  full_name: string;
  platform_role: PlatformRole | null;
  phone_verified_at: Date | null;
  active_tenant_id: string | null;
  user_status: string;
  last_seen_at: Date;
}

@Injectable()
export class SessionsService {
  constructor(
    private readonly db: DbService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  tokenHash(token: string): Buffer {
    return hmac(this.cfg.sessionSecret, `session:${token}`);
  }

  deviceTokenHash(token: string): Buffer {
    return hmac(this.cfg.deviceTokenPepper, `device:${token}`);
  }

  async create(db: Db, userId: string, meta: { ip?: string | null; userAgent?: string | null; tenantId?: string | null }): Promise<{ token: string; expiresAt: Date }> {
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000);
    let tenantId = meta.tenantId ?? null;
    if (!tenantId) {
      const m = await maybe<{ tenant_id: string }>(
        db,
        `SELECT m.tenant_id FROM memberships m JOIN tenants t ON t.id = m.tenant_id
         WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND NOT t.is_demo
         ORDER BY (m.role = 'OWNER') DESC, m.created_at LIMIT 1`,
        [userId],
      );
      tenantId = m?.tenant_id ?? null;
    }
    await db.query(
      `INSERT INTO sessions (user_id, token_hash, active_tenant_id, ip, user_agent, expires_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [userId, this.tokenHash(token), tenantId, meta.ip ?? null, (meta.userAgent ?? '').slice(0, 300), expiresAt],
    );
    return { token, expiresAt };
  }

  async resolveSession(token: string): Promise<AuthContext | null> {
    return this.db.platform(async (db) => {
      const s = await maybe<SessionRow>(
        db,
        `SELECT s.id AS session_id, s.user_id, u.full_name, u.platform_role, u.phone_verified_at, s.active_tenant_id,
                u.status AS user_status, s.last_seen_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
        [this.tokenHash(token)],
      );
      if (!s || s.user_status !== 'ACTIVE') return null;
      if (Date.now() - new Date(s.last_seen_at).getTime() > 5 * 60_000) {
        await db.query(`UPDATE sessions SET last_seen_at = now() WHERE id = $1`, [s.session_id]);
      }
      const ctx: AuthContext = {
        kind: 'USER',
        userId: s.user_id,
        sessionId: s.session_id,
        fullName: s.full_name,
        platformRole: s.platform_role,
        phoneVerified: !!s.phone_verified_at,
        tenantId: null,
        tenantStatus: null,
        membership: null,
        device: null,
      };
      if (s.active_tenant_id) {
        const m = await maybe<{
          id: string;
          role: MerchantRole;
          granted: string[];
          revoked: string[];
          max_discount_bp: number | null;
          branch_ids: string[] | null;
          tenant_status: string;
        }>(
          db,
          `SELECT m.id, m.role, m.granted, m.revoked, m.max_discount_bp, m.branch_ids, t.status AS tenant_status
           FROM memberships m JOIN tenants t ON t.id = m.tenant_id
           WHERE m.user_id = $1 AND m.tenant_id = $2 AND m.status = 'ACTIVE'`,
          [s.user_id, s.active_tenant_id],
        );
        if (m) {
          ctx.tenantId = s.active_tenant_id;
          ctx.tenantStatus = m.tenant_status;
          ctx.membership = {
            id: m.id,
            role: m.role,
            permissions: effectivePermissions({ role: m.role, granted: m.granted, revoked: m.revoked }),
            maxDiscountBp: m.max_discount_bp ?? DEFAULT_MAX_DISCOUNT_BP[m.role],
            branchIds: m.branch_ids && m.branch_ids.length ? m.branch_ids : null,
          };
        }
      }
      return ctx;
    });
  }

  async resolveDevice(token: string): Promise<AuthContext | null> {
    return this.db.platform(async (db) => {
      const d = await maybe<{ id: string; tenant_id: string; branch_id: string; kind: DeviceKind; tenant_status: string; last_seen_at: Date | null }>(
        db,
        `SELECT d.id, d.tenant_id, d.branch_id, d.kind, t.status AS tenant_status, d.last_seen_at
         FROM devices d JOIN tenants t ON t.id = d.tenant_id
         WHERE d.token_hash = $1 AND d.revoked_at IS NULL`,
        [this.deviceTokenHash(token)],
      );
      if (!d) return null;
      if (!d.last_seen_at || Date.now() - new Date(d.last_seen_at).getTime() > 60_000) {
        await db.query(`UPDATE devices SET last_seen_at = now() WHERE id = $1`, [d.id]);
      }
      return {
        kind: 'DEVICE',
        userId: null,
        sessionId: null,
        fullName: null,
        platformRole: null,
        phoneVerified: false,
        tenantId: d.tenant_id,
        tenantStatus: d.tenant_status,
        membership: null,
        device: { id: d.id, kind: d.kind, branchId: d.branch_id },
      };
    });
  }

  async revoke(sessionId: string): Promise<void> {
    await this.db.platform((db) => db.query(`UPDATE sessions SET revoked_at = now() WHERE id = $1`, [sessionId]));
  }
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}
