import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, DeviceKinds, Perm, type AuthContext } from '../../common/auth-context.js';
import { parse, zUuid } from '../../common/validation.js';
import { KitchenService } from './kitchen.service.js';

function branchFor(ctx: AuthContext, q?: string): string {
  return ctx.device?.branchId ?? parse(zUuid, q);
}

@Controller()
export class KitchenController {
  constructor(private readonly kitchen: KitchenService) {}

  @Get('kitchen/board')
  @Perm('kitchen.operate')
  @DeviceKinds('KDS')
  board(@Ctx() ctx: AuthContext, @Query('branchId') branchId?: string) {
    return this.kitchen.board(ctx, branchFor(ctx, branchId));
  }

  @Post('kitchen/tickets/:id')
  @HttpCode(200)
  @Perm('kitchen.operate')
  @DeviceKinds('KDS')
  advance(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ status: z.enum(['PREPARING', 'READY', 'SERVED']) }), body);
    return this.kitchen.advance(ctx, parse(zUuid, id), b.status);
  }

  @Get('pickup/board')
  @Perm('orders.view')
  @DeviceKinds('PICKUP_DISPLAY', 'KDS', 'POS', 'CUSTOMER_DISPLAY')
  pickup(@Ctx() ctx: AuthContext, @Query('branchId') branchId?: string) {
    return this.kitchen.pickupBoard(ctx, branchFor(ctx, branchId));
  }
}
