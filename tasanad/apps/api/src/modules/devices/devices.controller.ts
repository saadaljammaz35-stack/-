import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, DeviceKinds, Perm, Public, Req, type AuthContext, type TasanadRequest } from '../../common/auth-context.js';
import { parse, zUuid } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { DevicesService } from './devices.service.js';

@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get()
  @Perm('devices.manage')
  list(@Ctx() ctx: AuthContext) {
    return this.devices.list(ctx);
  }

  @Post('pairings')
  @HttpCode(200)
  @Perm('devices.manage')
  createPairing(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ branchId: zUuid, kind: z.enum(['POS', 'KDS', 'PICKUP_DISPLAY', 'CUSTOMER_DISPLAY', 'MENU_SCREEN', 'KIOSK']), name: z.string().trim().min(2).max(60) }), body);
    return this.devices.createPairing(ctx, b);
  }

  /** الجهاز يستبدل رمز الربط برمز دائم. */
  @Public()
  @Post('pair')
  @HttpCode(200)
  pair(@Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`pair:${req.ip}`, 10, 600_000);
    return this.devices.pair(parse(z.object({ code: z.string().trim().min(6).max(12) }), body).code);
  }

  @Get('me')
  @DeviceKinds('POS', 'KDS', 'PICKUP_DISPLAY', 'CUSTOMER_DISPLAY', 'MENU_SCREEN', 'KIOSK')
  me(@Ctx() ctx: AuthContext) {
    return this.devices.me(ctx);
  }

  @Delete(':id')
  @Perm('devices.manage')
  revoke(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.devices.revoke(ctx, parse(zUuid, id));
  }
}
