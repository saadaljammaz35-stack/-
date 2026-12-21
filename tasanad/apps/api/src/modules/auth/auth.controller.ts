import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CONFIG, type AppConfig } from '../../config.js';
import { Authenticated, Ctx, Public, Req, type AuthContext, type TasanadRequest, userOf } from '../../common/auth-context.js';
import { parse } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { AppError, Errors } from '../../common/errors.js';
import { SESSION_COOKIE, SessionsService, readCookie, setSessionCookie } from '../../common/sessions.service.js';
import { normalizePartnerCode } from '@tasanad/domain';
import { normalizeSaudiPhone } from '../../common/crypto.js';
import { PartnersService, REFERRAL_COOKIE } from '../partners/partners.service.js';
import { AuthService } from './auth.service.js';

const RegisterSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().min(9).max(20),
  password: z.string().min(10).max(200),
  acceptTerms: z.literal(true),
  locale: z.enum(['ar', 'en']).optional(),
  referralCode: z.string().trim().max(40).optional(),
});

// رموز الجوال العامة لتوثيق الجوال فقط؛ رمز الاستعادة له مساره (/auth/password/*) وما يفتح جلسة بدون كلمة مرور جديدة
const PurposeSchema = z.literal('VERIFY_PHONE').default('VERIFY_PHONE');

const IdentifierSchema = z.string().trim().min(3).max(200);
const ForgotSchema = z.object({ identifier: IdentifierSchema });
const ResetSchema = z.object({ identifier: IdentifierSchema, code: z.string().trim().max(12), password: z.string().min(1).max(200) });
const ChangePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });

/** أقل زمن لرد طلب الاستعادة: نفس الزمن تقريبًا سواء الحساب موجود أو لا. */
export const RESET_RESPONSE_FLOOR_MS = 400;

/** مفتاح حد المحاولات للمعرّف: الجوال بصيغة واحدة (05… و+966… نفس المفتاح)، والبريد بأحرف صغيرة. */
const identifierKey = (identifier: string) => normalizeSaudiPhone(identifier) ?? identifier.trim().toLowerCase();

const waitUntil = (t: number) => new Promise((r) => setTimeout(r, Math.max(0, t - Date.now())));

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private setCookie(res: Response, token: string): void {
    setSessionCookie(res, token, this.cfg.secureCookies);
  }

  @Public()
  @Post('register')
  async register(@Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`register:${req.ip}`, 10, 3600_000);
    const { referralCode, ...input } = parse(RegisterSchema, body);
    if (referralCode && !normalizePartnerCode(referralCode)) {
      throw Errors.badRequest('INVALID_REFERRAL_CODE', 'كود الإحالة غير صحيح أو غير فعّال', 'This referral code is not valid');
    }
    const r = await this.auth.register(input, PartnersService.hint(referralCode, readCookie(req.headers.cookie, REFERRAL_COOKIE)));
    return { userId: r.userId, phone: r.phone, otp: { expiresAt: r.expiresAt, resendAvailableAt: r.resendAvailableAt } };
  }

  @Public()
  @Post('verify-otp')
  @HttpCode(200)
  async verifyOtp(@Body() body: unknown, @Req() req: TasanadRequest, @Res({ passthrough: true }) res: Response) {
    const input = parse(z.object({ phone: z.string(), code: z.string().trim(), purpose: PurposeSchema }), body);
    rateLimit(`otp-verify:${req.ip}`, 30, 600_000);
    const r = await this.auth.verifyOtp({ phone: input.phone, code: input.code }, { ip: req.ip, userAgent: req.headers['user-agent'] });
    if (!r.ok) {
      throw Errors.badRequest('INVALID_CODE', `الرمز غير صحيح، باقي لك ${Math.max(0, r.attemptsLeft)} محاولات`, 'Incorrect code', {
        attemptsLeft: Math.max(0, r.attemptsLeft),
      });
    }
    this.setCookie(res, r.session.token);
    return { ok: true, userId: r.userId };
  }

  @Public()
  @Post('resend-otp')
  @HttpCode(200)
  async resend(@Body() body: unknown, @Req() req: TasanadRequest) {
    const input = parse(z.object({ phone: z.string(), purpose: PurposeSchema }), body);
    rateLimit(`otp-resend:${req.ip}`, 10, 600_000);
    return this.auth.resendOtp(input.phone);
  }

  /** «نسيت كلمة المرور»: الرد واحد دائمًا، وأقل زمن ثابت. الحدود على المدخلات فقط فما تكشف وجود الحساب. */
  @Public()
  @Post('password/forgot')
  @HttpCode(200)
  async forgotPassword(@Body() body: unknown, @Req() req: TasanadRequest) {
    const started = Date.now();
    const { identifier } = parse(ForgotSchema, body);
    rateLimit(`pw-forgot:${req.ip}`, 10, 600_000);
    rateLimit(`pw-forgot:${identifierKey(identifier)}`, 5, 3600_000);
    try {
      return await this.auth.requestPasswordReset(identifier, { ip: req.ip });
    } finally {
      await waitUntil(started + RESET_RESPONSE_FLOOR_MS);
    }
  }

  @Public()
  @Post('password/reset')
  @HttpCode(200)
  async resetPassword(@Body() body: unknown, @Req() req: TasanadRequest, @Res({ passthrough: true }) res: Response) {
    const input = parse(ResetSchema, body);
    rateLimit(`pw-reset:${req.ip}`, 20, 600_000);
    rateLimit(`pw-reset:${identifierKey(input.identifier)}`, 10, 3600_000);
    const r = await this.auth.resetPassword(input, { ip: req.ip, userAgent: req.headers['user-agent'] });
    if (!r.ok) {
      throw Errors.badRequest('INVALID_CODE', `الرمز غير صحيح، باقي لك ${Math.max(0, r.attemptsLeft)} محاولات`, 'Incorrect code', { attemptsLeft: Math.max(0, r.attemptsLeft) });
    }
    this.setCookie(res, r.session.token);
    return { ok: true, userId: r.userId };
  }

  @Authenticated()
  @Post('password/change')
  @HttpCode(200)
  async changePassword(@Ctx() ctx: AuthContext, @Body() body: unknown, @Req() req: TasanadRequest) {
    const input = parse(ChangePasswordSchema, body);
    rateLimit(`pw-change:${userOf(ctx)}`, 5, 600_000);
    return this.auth.changePassword(ctx, input, { ip: req.ip });
  }

  @Authenticated()
  @Get('sessions')
  sessionsList(@Ctx() ctx: AuthContext) {
    return this.auth.listSessions(ctx);
  }

  @Authenticated()
  @Post('sessions/revoke-others')
  @HttpCode(200)
  revokeOthers(@Ctx() ctx: AuthContext, @Req() req: TasanadRequest) {
    return this.auth.revokeOtherSessions(ctx, { ip: req.ip });
  }

  @Authenticated()
  @Delete('sessions/:id')
  async revokeSession(@Ctx() ctx: AuthContext, @Param('id') id: string, @Req() req: TasanadRequest, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.revokeSession(ctx, parse(z.string().uuid(), id), { ip: req.ip });
    if (r.current) res.clearCookie(SESSION_COOKIE, { path: '/' });
    return r;
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: TasanadRequest, @Res({ passthrough: true }) res: Response) {
    const input = parse(z.object({ identifier: z.string().min(3).max(200), password: z.string().min(1).max(200) }), body);
    // حدّان: لكل عنوان (60 كل 10 دقائق — يكفي فرعًا كاملًا خلف عنوان إنترنت واحد وقت تبديل الورديات)
    // ولكل عنوان+حساب (20 كل 10 دقائق). قفل الحساب بعد المحاولات الخاطئة يتم في الخدمة.
    rateLimit(`login:${req.ip}`, 60, 600_000);
    rateLimit(`login:${req.ip}:${input.identifier.trim().toLowerCase()}`, 20, 600_000);
    const r = await this.auth.login(input, { ip: req.ip, userAgent: req.headers['user-agent'] });
    if (r.kind === 'LOCKED') {
      throw Errors.badRequest('ACCOUNT_LOCKED', `الحساب مقفل مؤقتًا بسبب محاولات خاطئة، جرّب بعد ${r.minutes} دقيقة`, `Account temporarily locked (${r.minutes} min)`);
    }
    if (r.kind === 'INVALID') throw new AppError(401, 'INVALID_CREDENTIALS', 'البيانات غير صحيحة', 'Invalid credentials');
    if (r.kind === 'OTP_REQUIRED') return { otpRequired: true, phone: r.phone, otp: { expiresAt: r.expiresAt, resendAvailableAt: r.resendAvailableAt } };
    this.setCookie(res, r.session.token);
    return { ok: true, userId: r.userId };
  }

  @Authenticated()
  @Post('logout')
  @HttpCode(200)
  async logout(@Ctx() ctx: AuthContext, @Res({ passthrough: true }) res: Response) {
    if (ctx.sessionId) await this.sessions.revoke(ctx.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Authenticated()
  @Get('me')
  async me(@Ctx() ctx: AuthContext) {
    userOf(ctx);
    return this.auth.me(ctx);
  }

  @Authenticated()
  @Post('switch-tenant')
  @HttpCode(200)
  async switchTenant(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const { tenantId } = parse(z.object({ tenantId: z.string().uuid() }), body);
    return this.auth.switchTenant(ctx.sessionId!, userOf(ctx), tenantId);
  }
}
