import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { REFERRAL_COOKIE_DAYS } from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../../config.js';
import { Authenticated, Ctx, PlatformPerm, Public, Req, type AuthContext, type TasanadRequest, userOf } from '../../common/auth-context.js';
import { parse, zPositiveHalalas, zUuid } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { AppError, Errors } from '../../common/errors.js';
import { readCookie } from '../../common/sessions.service.js';
import { PartnersService, REFERRAL_COOKIE } from './partners.service.js';

/** برنامج الشركاء: الصفحة العامة، تسجيل زيارة الرابط، ولوحة الشريك. */
@Controller('partners')
export class PartnersController {
  constructor(
    private readonly partners: PartnersService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  /** شروط البرنامج الحالية (للصفحة العامة): من إعدادات المؤسس مباشرة. */
  @Public()
  @Get('program')
  program() {
    return this.partners.program();
  }

  /**
   * زيارة رابط الشريك (من صفحة /r/[code] بعد تحميلها في المتصفح، فلا تُعد معاينات الروابط والزواحف).
   * يحفظ كوكي الإحالة ٦٠ يوم. يتطلب ترويسة الواجهة: النماذج من مواقع أخرى ما تقدر ترسلها (حماية من حشو الكوكي).
   */
  @Public()
  @Post('visits')
  @HttpCode(200)
  async visit(@Body() body: unknown, @Req() req: TasanadRequest, @Res({ passthrough: true }) res: Response) {
    if (req.headers['x-requested-with'] !== 'tasanad') throw Errors.forbidden('csrf');
    const { code } = parse(z.object({ code: z.string().trim().min(1).max(40) }), body);
    let countable = true;
    try {
      rateLimit(`partner-visit:${req.ip}`, 30, 3600_000);
    } catch (e) {
      if (!(e instanceof AppError) || e.status !== 429) throw e;
      // فوق الحد: الكوكي تنحفظ (الزائر حقيقي غالبًا) لكن الزيارة ما تنعد
      countable = false;
    }
    const saved = await this.partners.recordVisit(code, {
      existingCookie: readCookie(req.headers.cookie, REFERRAL_COOKIE),
      userId: req.auth?.kind === 'USER' ? req.auth.userId : null,
      countable,
    });
    if (saved) {
      res.cookie(REFERRAL_COOKIE, saved, {
        httpOnly: true,
        sameSite: 'lax',
        secure: this.cfg.secureCookies,
        path: '/',
        maxAge: REFERRAL_COOKIE_DAYS * 86_400_000,
      });
    }
    return { valid: !!saved };
  }

  @Authenticated()
  @Get('me')
  me(@Ctx() ctx: AuthContext) {
    return this.partners.me(ctx);
  }

  @Authenticated()
  @Post('join')
  @HttpCode(200)
  join(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    parse(z.object({ acceptTerms: z.literal(true) }), body);
    return this.partners.join(ctx);
  }

  @Authenticated()
  @Put('me/payout-account')
  payoutAccount(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    rateLimit(`partner-account:${userOf(ctx)}`, 5, 900_000);
    const b = parse(
      z.object({
        iban: z.string().trim().min(15).max(40),
        name: z.string().trim().min(3).max(120),
        password: z.string().min(1).max(200),
      }),
      body,
    );
    return this.partners.setPayoutAccount(ctx, b);
  }

  @Authenticated()
  @Post('me/payouts')
  @HttpCode(200)
  requestPayout(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    rateLimit(`partner-payout:${userOf(ctx)}`, 10, 3600_000);
    const b = parse(z.object({ amount: zPositiveHalalas.optional() }), body ?? {});
    return this.partners.requestPayout(ctx, b);
  }
}

/** إدارة الشركاء والصرف في TASANAD OS. */
@Controller('os')
export class PartnersOsController {
  constructor(private readonly partners: PartnersService) {}

  @Get('partners')
  @PlatformPerm('os.partners.view')
  list(@Query() q: Record<string, string>) {
    return this.partners.osList(parse(z.object({ search: z.string().trim().max(60).optional(), status: z.enum(['ACTIVE', 'SUSPENDED']).optional() }), q));
  }

  @Get('partners/:id')
  @PlatformPerm('os.partners.view')
  detail(@Param('id') id: string) {
    return this.partners.osDetail(parse(zUuid, id));
  }

  @Post('partners/:id/status')
  @HttpCode(200)
  @PlatformPerm('os.partners.manage')
  status(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(3).max(300) }), body);
    return this.partners.osSetStatus(ctx, parse(zUuid, id), b.status, b.reason);
  }

  @Get('partner-payouts')
  @PlatformPerm('os.partners.view')
  payouts(@Query() q: Record<string, string>) {
    return this.partners.osPayouts(parse(z.object({ status: z.enum(['OPEN', 'REQUESTED', 'APPROVED', 'PAID', 'REJECTED']).optional() }), q));
  }

  @Post('partner-payouts/:id/approve')
  @HttpCode(200)
  @PlatformPerm('os.partners.manage')
  approve(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.partners.osDecidePayout(ctx, parse(zUuid, id), { action: 'APPROVE' });
  }

  @Post('partner-payouts/:id/reject')
  @HttpCode(200)
  @PlatformPerm('os.partners.manage')
  reject(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(300) }), body);
    return this.partners.osDecidePayout(ctx, parse(zUuid, id), { action: 'REJECT', reason: b.reason });
  }

  @Post('partner-payouts/:id/paid')
  @HttpCode(200)
  @PlatformPerm('os.partners.manage')
  paid(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ transferRef: z.string().trim().min(3).max(80) }), body);
    return this.partners.osDecidePayout(ctx, parse(zUuid, id), { action: 'PAID', transferRef: b.transferRef });
  }
}
