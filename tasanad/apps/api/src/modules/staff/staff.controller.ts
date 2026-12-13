import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ALL_PERMISSIONS, type Permission } from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../../config.js';
import { Ctx, OptionalCtx, Perm, Public, Req, type AuthContext, type TasanadRequest } from '../../common/auth-context.js';
import { parse, zUuid } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { Errors } from '../../common/errors.js';
import { setSessionCookie } from '../../common/sessions.service.js';
import { StaffService } from './staff.service.js';

const RoleSchema = z.enum(['GENERAL_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT', 'INVENTORY_MANAGER', 'MARKETING_MANAGER', 'CASHIER', 'KITCHEN', 'EMPLOYEE', 'RECEPTIONIST', 'CUSTOM']);
const PermSchema = z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]);

const GrantsSchema = z.object({
  role: RoleSchema,
  jobTitle: z.string().trim().max(80).nullish(),
  /** null أو [] = كل الفروع */
  branchIds: z.array(zUuid).max(200).nullish(),
  /** null = حد الدور الافتراضي */
  maxDiscountBp: z.number().int().min(0).max(10000).nullish(),
  granted: z.array(PermSchema).max(64).optional(),
  revoked: z.array(PermSchema).max(64).optional(),
});

const InviteSchema = GrantsSchema.extend({
  phone: z.string().trim().min(9).max(20),
  fullName: z.string().trim().min(2).max(120),
});

@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @Perm('staff.view')
  list(@Ctx() ctx: AuthContext) {
    return this.staff.list(ctx);
  }

  @Post('invitations')
  @HttpCode(200)
  @Perm('staff.manage')
  invite(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.staff.invite(ctx, parse(InviteSchema, body));
  }

  @Post('invitations/:id/resend')
  @HttpCode(200)
  @Perm('staff.manage')
  resend(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.staff.resend(ctx, parse(zUuid, id));
  }

  @Delete('invitations/:id')
  @Perm('staff.manage')
  revoke(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.staff.revokeInvitation(ctx, parse(zUuid, id));
  }

  @Put(':id')
  @Perm('staff.manage')
  update(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.staff.update(ctx, parse(zUuid, id), parse(GrantsSchema.partial(), body));
  }

  @Post(':id/disable')
  @HttpCode(200)
  @Perm('staff.manage')
  disable(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.staff.setStatus(ctx, parse(zUuid, id), 'DISABLED');
  }

  @Post(':id/enable')
  @HttpCode(200)
  @Perm('staff.manage')
  enable(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.staff.setStatus(ctx, parse(zUuid, id), 'ACTIVE');
  }
}

/** صفحة الدعوة للموظف (بدون دخول، أو بدخول صاحب الرقم إذا عنده حساب). */
@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly staff: StaffService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Public()
  @Get(':token')
  view(@Param('token') token: string, @OptionalCtx() ctx: AuthContext | null, @Req() req: TasanadRequest) {
    rateLimit(`invite-view:${req.ip}`, 60, 600_000);
    return this.staff.view(token, ctx);
  }

  @Public()
  @Post(':token/otp')
  @HttpCode(200)
  otp(@Param('token') token: string, @Req() req: TasanadRequest) {
    rateLimit(`invite-otp:${req.ip}`, 10, 600_000);
    return this.staff.sendOtp(token);
  }

  @Public()
  @Post(':token/accept')
  @HttpCode(200)
  async accept(@Param('token') token: string, @Body() body: unknown, @OptionalCtx() ctx: AuthContext | null, @Req() req: TasanadRequest, @Res({ passthrough: true }) res: Response) {
    rateLimit(`invite-accept:${req.ip}`, 20, 600_000);
    const input = parse(
      z.object({
        code: z.string().trim().optional(),
        fullName: z.string().trim().min(2).max(120).optional(),
        password: z.string().min(1).max(200).optional(),
        email: z.string().trim().email().max(200).nullish(),
      }),
      body,
    );
    const r = await this.staff.accept(token, ctx, input, { ip: req.ip, userAgent: req.headers['user-agent'] });
    if (!r.ok) {
      throw Errors.badRequest('INVALID_CODE', `الرمز غير صحيح، باقي لك ${Math.max(0, r.attemptsLeft)} محاولات`, 'Incorrect code', { attemptsLeft: Math.max(0, r.attemptsLeft) });
    }
    if (r.session) setSessionCookie(res, r.session.token, this.cfg.secureCookies);
    return { ok: true, tenantId: r.tenantId };
  }
}
