import { Injectable, Logger } from '@nestjs/common';
import { dueLifecycleNotices } from '@tasanad/domain';
import { DbService, many, type Db } from '../../db/db.service.js';
import { audit } from '../../common/audit.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { releaseGiftCardHolds } from '../gift-cards/gift-card-ledger.js';

/**
 * دورة حياة الاشتراك (تعمل كل ساعة من العامل الخلفي):
 * نشط → مهلة ١٥ يوم بعد الانتهاء → إيقاف الخدمات → حفظ البيانات ٩٠ يوم.
 * لا يُحذف أي شيء تلقائيًا: انتهاء مدة الحفظ يرفع المنشأة لمراجعة المؤسس فقط.
 */
@Injectable()
export class LifecycleService {
  private readonly log = new Logger('Lifecycle');

  constructor(
    private readonly db: DbService,
    private readonly notifications: NotificationsService,
  ) {}

  async run(now = new Date()) {
    return this.db.platform(async (db) => {
      const toGrace = await many<{ id: string; tenant_id: string }>(db, `UPDATE subscriptions SET status='GRACE' WHERE status='ACTIVE' AND ends_at <= $1 RETURNING id, tenant_id`, [now]);
      for (const s of toGrace) {
        await db.query(`UPDATE tenants SET status='GRACE' WHERE id=$1 AND status='ACTIVE'`, [s.tenant_id]);
        await audit(db, null, { tenantId: s.tenant_id, action: 'subscription.grace_started', entityType: 'subscription', entityId: s.id });
      }
      const toSuspend = await many<{ id: string; tenant_id: string; retention_ends_at: Date }>(
        db,
        `UPDATE subscriptions SET status='SUSPENDED' WHERE status='GRACE' AND grace_ends_at <= $1 RETURNING id, tenant_id, retention_ends_at`,
        [now],
      );
      for (const s of toSuspend) {
        await db.query(`UPDATE tenants SET status='SUSPENDED', suspended_at=$2, retention_until=$3 WHERE id=$1`, [s.tenant_id, now, s.retention_ends_at]);
        await audit(db, null, { tenantId: s.tenant_id, action: 'subscription.suspended', entityType: 'subscription', entityId: s.id });
      }
      const expired = await many<{ id: string; tenant_id: string }>(
        db,
        `UPDATE subscriptions SET status='RETENTION_EXPIRED' WHERE status='SUSPENDED' AND retention_ends_at <= $1 RETURNING id, tenant_id`,
        [now],
      );
      for (const s of expired) {
        await audit(db, null, { tenantId: s.tenant_id, action: 'tenant.retention_expired_review_required', entityType: 'tenant', entityId: s.tenant_id });
      }
      const notices = await this.notices(db, now);
      const abandoned = await this.cancelAbandonedOnlineOrders(db, now);
      const scheduledMessages = await this.notifications.releaseScheduled(db, now);
      const result = { toGrace: toGrace.length, suspended: toSuspend.length, retentionExpired: expired.length, notices, abandonedOrdersCancelled: abandoned, scheduledMessages };
      if (toGrace.length || toSuspend.length || expired.length || notices || abandoned || scheduledMessages) this.log.log(JSON.stringify(result));
      return result;
    });
  }

  private async notices(db: Db, now: Date): Promise<number> {
    const subs = await many<{ id: string; tenant_id: string; starts_at: Date; ends_at: Date; phone: string }>(
      db,
      `SELECT s.id, s.tenant_id, s.starts_at, s.ends_at, u.phone FROM subscriptions s JOIN tenants t ON t.id=s.tenant_id JOIN users u ON u.id=t.owner_user_id
       WHERE s.status IN ('ACTIVE','GRACE','SUSPENDED') AND s.ends_at IS NOT NULL AND NOT t.is_demo`,
    );
    let n = 0;
    for (const s of subs) {
      for (const notice of dueLifecycleNotices({ paidAt: null, startsAt: new Date(s.starts_at), endsAt: new Date(s.ends_at) }, now)) {
        await this.notifications.enqueue(db, {
          tenantId: s.tenant_id,
          channel: 'WHATSAPP',
          recipient: s.phone,
          template: 'SUBSCRIPTION_NOTICE',
          payload: { notice, endsAt: new Date(s.ends_at).toISOString().slice(0, 10) },
          dedupeKey: `sub-notice:${s.id}:${notice}`,
        });
        n++;
      }
    }
    return n;
  }

  /**
   * طلبات المتجر التي لم يكتمل دفعها خلال ٣٠ دقيقة تُلغى (لم تُخصم من المخزون ولم تُسجل ماليًا).
   * أي مبلغ محجوز من بطاقة هدية لهذا الطلب يرجع للبطاقة.
   */
  private async cancelAbandonedOnlineOrders(db: Db, now: Date): Promise<number> {
    const rows = await many<{ id: string; tenant_id: string }>(
      db,
      `UPDATE orders SET status='CANCELLED', cancelled_at=$1, cancel_reason='انتهت مهلة الدفع'
       WHERE status='PENDING' AND payment_status IN ('UNPAID','PARTIALLY_PAID') AND channel <> 'POS' AND created_at < $1::timestamptz - interval '30 minutes' RETURNING id, tenant_id`,
      [now],
    );
    for (const r of rows) {
      await db.query(`UPDATE order_payments SET status='CANCELLED' WHERE order_id=$1 AND status IN ('PENDING','PROCESSING','REQUIRES_ACTION')`, [r.id]);
      await releaseGiftCardHolds(db, r.tenant_id, r.id, null);
      await db.query(`INSERT INTO order_events (tenant_id, order_id, type, from_status, to_status, data) VALUES ($1,$2,'STATUS','PENDING','CANCELLED','{"reason":"payment_timeout"}')`, [r.tenant_id, r.id]);
    }
    return rows.length;
  }
}
