import { Controller, Get, Inject } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../../config.js';
import { Public } from '../../common/auth-context.js';
import { AppError } from '../../common/errors.js';
import { DbService, many } from '../../db/db.service.js';
import { TEMPLATES } from '../notifications/notifications.service.js';

/**
 * صندوق الرسائل التجريبي (للتطوير فقط). يعرض رسائل OTP والإشعارات التي التُقطت بدل إرسالها.
 * معطل تمامًا في الإنتاج (يرجع 404)، والإعدادات ترفض تفعيله هناك.
 */
@Controller('dev')
export class DevController {
  constructor(
    private readonly db: DbService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Public()
  @Get('outbox')
  async outbox() {
    if (this.cfg.env === 'production' || !this.cfg.devOutboxEnabled) throw new AppError(404, 'NOT_FOUND', 'غير متاح', 'Not available');
    const rows = await this.db.platform((db) =>
      many<{ id: string; channel: string; recipient: string; template: string; payload: Record<string, unknown>; created_at: Date }>(
        db,
        `SELECT id, channel, recipient, template, payload, created_at FROM notification_outbox WHERE status='DEV_CAPTURED' ORDER BY created_at DESC LIMIT 50`,
      ),
    );
    return {
      notice: 'بيئة تطوير: هذه الرسائل لم تُرسل فعليًا',
      messages: rows.map((r) => ({ ...r, text: TEMPLATES[r.template]?.(r.payload) ?? null })),
    };
  }
}
