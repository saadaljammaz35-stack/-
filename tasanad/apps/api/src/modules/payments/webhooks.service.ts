import { Injectable, Logger } from '@nestjs/common';
import { DbService, maybe } from '../../db/db.service.js';
import { AppError } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { BillingService } from '../billing/billing.service.js';
import { OnlineOrdersService } from '../orders/online-orders.service.js';
import { MockPaymentProvider, type ProviderWebhookEvent } from './mock-provider.js';

/**
 * استقبال إشعارات مزود الدفع:
 * ١) التحقق من التوقيع وعمر الحدث.
 * ٢) تسجيل الحدث مرة واحدة (provider, event_id) — الإشعار المكرر لا يُعالج مرتين.
 * ٣) مطابقة المبلغ والعملة ومرجع الدفع قبل اعتماد أي نجاح.
 */
@Injectable()
export class WebhooksService {
  private readonly log = new Logger('Webhooks');

  constructor(
    private readonly db: DbService,
    private readonly provider: MockPaymentProvider,
    private readonly billing: BillingService,
    private readonly onlineOrders: OnlineOrdersService,
  ) {}

  async handleMock(rawBody: Buffer | undefined, signature: string | undefined): Promise<{ received: true; duplicate?: boolean; result?: string | null }> {
    if (!rawBody?.length) throw new AppError(400, 'EMPTY_BODY', 'طلب فارغ', 'Empty body');
    if (!this.provider.verify(rawBody, signature)) {
      // لا نسجل الأحداث غير الموقعة حتى لا يحجز مهاجم معرفات الأحداث الحقيقية
      this.log.warn('Rejected webhook with invalid signature');
      await this.db.platform((db) => audit(db, null, { tenantId: null, action: 'webhook.invalid_signature', entityType: 'payment_event' }));
      throw new AppError(401, 'INVALID_SIGNATURE', 'توقيع غير صالح', 'Invalid signature');
    }
    let event: ProviderWebhookEvent;
    try {
      event = JSON.parse(rawBody.toString('utf8')) as ProviderWebhookEvent;
    } catch {
      throw new AppError(400, 'INVALID_JSON', 'صيغة غير صحيحة', 'Invalid JSON');
    }
    if (!event?.id || !event?.type || !event?.data?.providerRef || !Number.isSafeInteger(event.data.amount)) {
      throw new AppError(400, 'INVALID_EVENT', 'حدث غير مكتمل', 'Malformed event');
    }

    const first = await this.db.platform(async (db) => {
      const ins = await maybe<{ id: string }>(
        db,
        `INSERT INTO payment_events (provider, event_id, payment_ref, event_type, payload, signature_valid)
         VALUES ('MOCK',$1,$2,$3,$4,true) ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`,
        [event.id, event.data.providerRef, event.type, rawBody.toString('utf8')],
      );
      if (!ins) {
        const existing = await maybe<{ processed_at: Date | null; result: string | null }>(
          db,
          `SELECT processed_at, result FROM payment_events WHERE provider='MOCK' AND event_id=$1`,
          [event.id],
        );
        if (existing?.processed_at) return { duplicate: true as const, result: existing.result };
      }
      const result = await this.billing.applyPlatformPaymentEvent(db, event);
      if (result !== null) {
        await db.query(`UPDATE payment_events SET processed_at=now(), result=$2 WHERE provider='MOCK' AND event_id=$1`, [event.id, result]);
        return { duplicate: false as const, result };
      }
      return { duplicate: false as const, result: null, order: true as const };
    });
    if (first.duplicate) return { received: true, duplicate: true, result: first.result };
    if ('order' in first) {
      const result = await this.onlineOrders.applyPaymentEvent(event);
      await this.db.platform((db) =>
        db.query(`UPDATE payment_events SET processed_at=now(), result=$2 WHERE provider='MOCK' AND event_id=$1`, [event.id, result]),
      );
      return { received: true, result };
    }
    return { received: true, result: first.result };
  }
}
