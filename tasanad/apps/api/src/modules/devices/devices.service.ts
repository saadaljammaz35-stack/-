import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { DbService, many, maybe, one } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { randomToken } from '../../common/crypto.js';
import { assertBranchAccess, tenantOf, type AuthContext, type DeviceKind } from '../../common/auth-context.js';
import { SessionsService } from '../../common/sessions.service.js';

const PAIRING_TTL_MS = 10 * 60_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * ربط الأجهزة والشاشات (كاشير، مطبخ، استلام، عرض العميل، منيو، كشك).
 * المدير يولّد رمز ربط قصير العمر؛ الجهاز يستبدله برمز سري يُحفظ عليه (القاعدة تحفظ بصمته فقط).
 */
@Injectable()
export class DevicesService {
  constructor(
    private readonly db: DbService,
    private readonly sessions: SessionsService,
  ) {}

  async createPairing(ctx: AuthContext, input: { branchId: string; kind: DeviceKind; name: string }) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    return this.db.tenant(tenantId, async (db) => {
      const b = await maybe(db, `SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, input.branchId]);
      if (!b) throw Errors.notFound('branch');
      const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(0, ALPHABET.length)]).join('');
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
      await db.query(`INSERT INTO device_pairings (tenant_id, branch_id, kind, name, code, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [tenantId, input.branchId, input.kind, input.name, code, expiresAt, ctx.userId]);
      await audit(db, ctx, { tenantId, action: 'device.pairing_created', entityType: 'branch', entityId: input.branchId, after: { kind: input.kind, name: input.name } });
      return { code, expiresAt };
    });
  }

  /** يستدعيه الجهاز نفسه (بدون تسجيل دخول) لاستبدال رمز الربط برمز دائم. */
  async pair(code: string) {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{8}$/.test(normalized)) throw Errors.badRequest('INVALID_CODE', 'رمز الربط غير صحيح', 'Invalid pairing code');
    return this.db.platform(async (db) => {
      const p = await maybe<{ id: string; tenant_id: string; branch_id: string; kind: DeviceKind; name: string; expires_at: Date; created_by: string | null }>(
        db,
        `SELECT id, tenant_id, branch_id, kind, name, expires_at, created_by FROM device_pairings WHERE code=$1 AND consumed_at IS NULL FOR UPDATE`,
        [normalized],
      );
      if (!p || new Date(p.expires_at).getTime() < Date.now()) throw Errors.badRequest('INVALID_CODE', 'رمز الربط غير صحيح أو منتهي', 'Invalid or expired pairing code');
      const token = randomToken(32);
      const d = await one<{ id: string }>(
        db,
        `INSERT INTO devices (tenant_id, branch_id, kind, name, token_hash, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [p.tenant_id, p.branch_id, p.kind, p.name, this.sessions.deviceTokenHash(token), p.created_by],
      );
      await db.query(`UPDATE device_pairings SET consumed_at=now(), device_id=$2 WHERE id=$1`, [p.id, d.id]);
      await audit(db, null, { tenantId: p.tenant_id, action: 'device.paired', entityType: 'device', entityId: d.id, after: { kind: p.kind } });
      const branch = await one<{ name_ar: string }>(db, `SELECT name_ar FROM branches WHERE id=$1`, [p.branch_id]);
      return { deviceId: d.id, token, kind: p.kind, name: p.name, branchId: p.branch_id, branchName: branch.name_ar };
    });
  }

  async me(ctx: AuthContext) {
    if (!ctx.device) throw Errors.forbidden('device');
    const tenantId = tenantOf(ctx);
    const device = ctx.device;
    return this.db.tenant(tenantId, async (db) => {
      const d = await one(
        db,
        `SELECT d.id, d.kind, d.name, d.settings, d.branch_id AS "branchId", b.name_ar AS "branchName", t.name_ar AS "tenantName", t.brand, t.status AS "tenantStatus"
         FROM devices d JOIN branches b ON b.id=d.branch_id JOIN tenants t ON t.id=d.tenant_id WHERE d.id=$1`,
        [device.id],
      );
      return d;
    });
  }

  async list(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT d.id, d.kind, d.name, d.branch_id AS "branchId", b.name_ar AS "branchName", d.paired_at AS "pairedAt", d.last_seen_at AS "lastSeenAt", d.revoked_at AS "revokedAt",
                (d.last_seen_at IS NOT NULL AND d.last_seen_at > now() - interval '3 minutes') AS online
         FROM devices d JOIN branches b ON b.id=d.branch_id WHERE d.tenant_id=$1 AND ($2::uuid[] IS NULL OR d.branch_id = ANY($2::uuid[])) ORDER BY d.revoked_at NULLS FIRST, d.paired_at DESC`,
        [tenantId, ctx.membership?.branchIds ?? null],
      ),
    );
  }

  async revoke(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const d = await maybe<{ branch_id: string }>(db, `UPDATE devices SET revoked_at=coalesce(revoked_at, now()) WHERE tenant_id=$1 AND id=$2 RETURNING branch_id`, [tenantId, id]);
      if (!d) throw Errors.notFound('device');
      assertBranchAccess(ctx, d.branch_id);
      await audit(db, ctx, { tenantId, action: 'device.revoked', entityType: 'device', entityId: id });
      return { revoked: true };
    });
  }
}
