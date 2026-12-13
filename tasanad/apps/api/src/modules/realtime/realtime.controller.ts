import { Controller, Query, Sse, type MessageEvent } from '@nestjs/common';
import { filter, interval, map, merge, type Observable } from 'rxjs';
import { assertBranchAccess, Ctx, DeviceKinds, Perm, tenantOf, type AuthContext } from '../../common/auth-context.js';
import { parse, zUuid } from '../../common/validation.js';
import { RealtimeService } from './realtime.service.js';

/**
 * بث الأحداث الحية (SSE). يحمل اسم الحدث فقط، والشاشة تجلب بياناتها عبر الواجهات المحمية.
 * الأجهزة ترسل رمزها في ترويسة Authorization (عبر fetch وليس EventSource) حتى لا يظهر الرمز في الروابط.
 */
@Controller('realtime')
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  @Sse('stream')
  @Perm('orders.view')
  @DeviceKinds('POS', 'KDS', 'PICKUP_DISPLAY', 'CUSTOMER_DISPLAY', 'MENU_SCREEN', 'KIOSK')
  stream(@Ctx() ctx: AuthContext, @Query('branchId') branchId?: string): Observable<MessageEvent> {
    const tenantId = tenantOf(ctx);
    const branch = ctx.device?.branchId ?? (branchId ? parse(zUuid, branchId) : null);
    if (branch) assertBranchAccess(ctx, branch);
    const allowed = ctx.membership?.branchIds ?? null;
    const events = this.realtime.events$.pipe(
      filter((e) => e.tenantId === tenantId),
      filter((e) => (branch ? !e.branchId || e.branchId === branch : !e.branchId || !allowed || allowed.includes(e.branchId))),
      map((e) => ({ type: e.topic, data: { topic: e.topic, branchId: e.branchId, id: e.id } }) as MessageEvent),
    );
    const heartbeat = interval(25_000).pipe(map(() => ({ type: 'ping', data: { t: Date.now() } }) as MessageEvent));
    return merge(events, heartbeat);
  }
}
