import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CONFIG, type AppConfig } from '../../config.js';
import { Authenticated, Ctx, OptionalCtx, Perm, Public, Req, TenantStatuses, type AuthContext, type TasanadRequest } from '../../common/auth-context.js';
import { parse } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { Errors } from '../../common/errors.js';
import { PlansService } from './plans.service.js';
import { BillingService } from './billing.service.js';
import { WebhooksService } from '../payments/webhooks.service.js';
import { MockPaymentProvider, MOCK_SIGNATURE_HEADER } from '../payments/mock-provider.js';
import { SettingsService } from '../settings/settings.service.js';
import { BUSINESS_TYPES } from '@tasanad/domain';
import { readCookie } from '../../common/sessions.service.js';
import { REFERRAL_COOKIE } from '../partners/partners.service.js';

const QuoteSchema = z.object({
  planCode: z.enum(['LAUNCH', 'GROWTH', 'PIONEER']),
  branchCount: z.number().int().min(1).max(500),
  cameraCount: z.number().int().min(0).max(2000),
  withApplication: z.boolean().default(false),
  referralCode: z.string().trim().max(40).optional(),
});

@Controller()
export class BillingController {
  constructor(
    private readonly plans: PlansService,
    private readonly billing: BillingService,
    private readonly webhooks: WebhooksService,
    private readonly provider: MockPaymentProvider,
    private readonly settings: SettingsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Public()
  @Get('plans')
  async listPlans() {
    return this.plans.publicPlans();
  }

  @Public()
  @Get('public/config')
  async publicConfig() {
    const [contacts, vat] = await Promise.all([this.settings.get('support.contacts'), this.settings.get('platform.vat')]);
    return {
      support: contacts,
      vat,
      payments: { provider: this.cfg.paymentsProvider, testMode: true },
      // صندوق الرسائل التجريبي: متاح في التطوير فقط، ولا يمكن تفعيله في الإنتاج (config.ts يمنعه).
      devOutbox: this.cfg.env !== 'production' && this.cfg.devOutboxEnabled,
      // لا يوجد مزود إرسال (واتساب/SMS) مربوط بعد: الرسائل تُحفظ في صندوق الإرسال ولا تُرسل فعليًا
      messaging: { whatsappConnected: false, smsConnected: false },
      auth: { apple: !!process.env.APPLE_CLIENT_ID, google: !!process.env.GOOGLE_CLIENT_ID },
      businessTypes: BUSINESS_TYPES.map((b) => ({ code: b.code, group: b.group, nameAr: b.nameAr, nameEn: b.nameEn, modules: b.modules })),
    };
  }

  @Public()
  @Post('quotes')
  async quote(@Body() body: unknown, @OptionalCtx() ctx: AuthContext | null, @Req() req: TasanadRequest) {
    rateLimit(`quote:${req.ip}`, 120, 600_000);
    const input = parse(QuoteSchema, body);
    return this.plans.createQuote(input, ctx?.userId ?? null);
  }

  @Authenticated()
  @Post('checkouts')
  async checkout(@Ctx() ctx: AuthContext, @Body() body: unknown, @Req() req: TasanadRequest, @Headers('idempotency-key') idem?: string) {
    const input = parse(
      z.object({
        quoteId: z.string().uuid(),
        businessNameAr: z.string().trim().min(2).max(120),
        businessTypeCode: z.string().min(2).max(40),
      }),
      body,
    );
    if (!idem || idem.length < 8 || idem.length > 100) {
      throw Errors.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'طلب الدفع يحتاج مفتاح منع التكرار', 'Idempotency-Key header is required');
    }
    return this.billing.checkout(ctx, { ...input, idempotencyKey: idem, referralCookie: readCookie(req.headers.cookie, REFERRAL_COOKIE) });
  }

  @Get('billing/subscription')
  @Perm('settings.manage')
  @TenantStatuses('ACTIVE', 'GRACE', 'SUSPENDED')
  subscription(@Ctx() ctx: AuthContext) {
    return this.billing.subscription(ctx);
  }

  /** تجديد الاشتراك. متاح للمالك/المدير حتى لو كانت المنشأة موقوفة (خلال فترة الاحتفاظ). */
  @Post('billing/renewals')
  @Perm('settings.manage')
  @TenantStatuses('ACTIVE', 'GRACE', 'SUSPENDED')
  renew(@Ctx() ctx: AuthContext, @Headers('idempotency-key') idem?: string) {
    if (!idem || idem.length < 8 || idem.length > 100) {
      throw Errors.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'طلب الدفع يحتاج مفتاح منع التكرار', 'Idempotency-Key header is required');
    }
    return this.billing.renew(ctx, idem);
  }

  @Authenticated()
  @Get('checkouts/:id')
  async checkoutStatus(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    parse(z.string().uuid(), id);
    return this.billing.checkoutStatus(ctx, id);
  }

  /** إشعارات مزود الدفع (المحاكي حاليًا). يقرأ الجسم الخام للتحقق من التوقيع. */
  @Public()
  @Post('webhooks/payments/mock')
  @HttpCode(200)
  async mockWebhook(@Req() req: TasanadRequest, @Headers(MOCK_SIGNATURE_HEADER) sig?: string) {
    return this.webhooks.handleMock(req.rawBody, sig);
  }

  /**
   * محاكي بوابة الدفع (للتطوير والاختبار فقط — معطل في الإنتاج).
   * يبني حدثًا موقعًا ويرسله لنفس مسار معالجة الإشعارات الحقيقي.
   */
  @Public()
  @Post('payments/mock/:ref/simulate')
  @HttpCode(200)
  async simulate(@Param('ref') ref: string, @Body() body: unknown, @Req() req: TasanadRequest) {
    this.billing.assertNotProduction(this.cfg.env);
    rateLimit(`mock-sim:${req.ip}`, 60, 600_000);
    const { outcome } = parse(z.object({ outcome: z.enum(['PAID', 'FAILED']) }), body);
    const found = await this.billing.paymentAmountForRef(ref);
    if (!found) throw Errors.notFound('payment');
    const event = this.provider.buildEvent(ref, outcome, found.amount);
    const raw = JSON.stringify(event);
    return this.webhooks.handleMock(Buffer.from(raw), this.provider.sign(raw));
  }

  @Public()
  @Get('payments/mock/:ref')
  async mockPaymentInfo(@Param('ref') ref: string) {
    this.billing.assertNotProduction(this.cfg.env);
    const found = await this.billing.paymentAmountForRef(ref);
    if (!found) throw Errors.notFound('payment');
    return { ref, amount: found.amount, currency: 'SAR', kind: found.kind, isTest: true };
  }
}
