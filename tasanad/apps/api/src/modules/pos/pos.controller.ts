import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, Perm, type AuthContext } from '../../common/auth-context.js';
import { parse, zHalalas, zPositiveHalalas, zUuid } from '../../common/validation.js';
import { ShiftsService } from './shifts.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { SyncService } from '../sync/sync.service.js';
import { SaleSchema } from '../orders/schemas.js';

@Controller('pos')
export class PosController {
  constructor(
    private readonly shifts: ShiftsService,
    private readonly catalog: CatalogService,
    private readonly sync: SyncService,
  ) {}

  /** المنيو بالأسعار الحالية للفرع (للعرض فقط؛ الخادم يعيد التسعير عند البيع). */
  @Get('menu')
  @Perm('pos.sell')
  menu(@Ctx() ctx: AuthContext, @Query('branchId') branchId: string) {
    return this.catalog.posMenu(ctx, parse(zUuid, branchId));
  }

  @Get('shifts/current')
  @Perm('pos.shift_manage')
  current(@Ctx() ctx: AuthContext, @Query('branchId') branchId: string) {
    return this.shifts.current(ctx, parse(zUuid, branchId));
  }

  @Get('shifts')
  @Perm('pos.shift_approve')
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.shifts.list(ctx, parse(z.object({ branchId: zUuid.optional(), status: z.enum(['OPEN', 'CLOSED', 'APPROVED']).optional() }), q));
  }

  @Get('shifts/:id')
  @Perm('pos.shift_manage')
  get(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.shifts.get(ctx, parse(zUuid, id));
  }

  @Post('shifts')
  @HttpCode(200)
  @Perm('pos.shift_manage')
  open(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.shifts.open(ctx, parse(z.object({ id: zUuid, branchId: zUuid, openingFloat: zHalalas }), body));
  }

  @Post('shifts/:id/cash')
  @HttpCode(200)
  @Perm('pos.shift_manage')
  cash(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ id: zUuid, kind: z.enum(['PAY_IN', 'PAY_OUT', 'EXPENSE']), amount: zPositiveHalalas, reason: z.string().trim().min(2).max(200) }), body);
    return this.shifts.cashMovement(ctx, parse(zUuid, id), b);
  }

  @Post('shifts/:id/close')
  @HttpCode(200)
  @Perm('pos.shift_manage')
  close(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.shifts.close(ctx, parse(zUuid, id), parse(z.object({ countedCash: zHalalas, note: z.string().trim().max(300).nullable().optional() }), body));
  }

  @Post('shifts/:id/approve')
  @HttpCode(200)
  @Perm('pos.shift_approve')
  approve(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.shifts.approve(ctx, parse(zUuid, id));
  }

  /** مزامنة عمليات البيع التي تمت دون اتصال */
  @Post('sync')
  @HttpCode(200)
  @Perm('pos.sell')
  syncBatch(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ ops: z.array(z.object({ opId: zUuid, kind: z.literal('order.create'), payload: SaleSchema })).min(1).max(100) }), body);
    return this.sync.batch(ctx, b.ops);
  }

  @Get('sync/rejected')
  @Perm('orders.manage')
  rejected(@Ctx() ctx: AuthContext) {
    return this.sync.rejected(ctx);
  }
}
