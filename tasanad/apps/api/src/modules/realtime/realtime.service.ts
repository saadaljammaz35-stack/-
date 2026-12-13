import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import pg from 'pg';
import { Subject } from 'rxjs';
import { CONFIG, type AppConfig } from '../../config.js';

export interface RealtimeEvent {
  id: number;
  tenantId: string | null;
  branchId: string | null;
  topic: string;
}

/**
 * التحديث المباشر: اتصال واحد يستمع لقناة tsn_events (LISTEN/NOTIFY) ويوزع الأحداث على الشاشات عبر SSE.
 * الحدث يحمل الموضوع فقط؛ الشاشة تعيد جلب بياناتها عبر الواجهة المحمية بالصلاحيات.
 */
@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Realtime');
  readonly events$ = new Subject<RealtimeEvent>();
  private client: pg.Client | null = null;
  private stopped = false;

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  async onModuleInit(): Promise<void> {
    if (this.cfg.env === 'test' && process.env.REALTIME_IN_TESTS !== 'true') return;
    await this.connect();
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const client = new pg.Client({ connectionString: this.cfg.databaseUrlPlatform, application_name: 'tasanad-realtime' });
    client.on('notification', (msg) => {
      try {
        this.events$.next(JSON.parse(msg.payload ?? '{}') as RealtimeEvent);
      } catch {
        /* تجاهل الرسائل غير الصالحة */
      }
    });
    client.on('error', (e) => {
      this.log.warn(`listener error: ${e.message}`);
      this.client = null;
      setTimeout(() => void this.connect(), 2000);
    });
    try {
      await client.connect();
      await client.query('LISTEN tsn_events');
      this.client = client;
    } catch (e) {
      this.log.warn(`listener connect failed: ${(e as Error).message}`);
      setTimeout(() => void this.connect(), 5000);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.events$.complete();
    await this.client?.end().catch(() => undefined);
  }
}
