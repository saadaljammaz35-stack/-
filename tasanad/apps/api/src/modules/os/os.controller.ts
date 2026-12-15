import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { ONBOARDING_STAGES, type OnboardingStage } from '@tasanad/domain';
import { Ctx, PlatformPerm, type AuthContext } from '../../common/auth-context.js';
import { parse, zHalalas, zPositiveHalalas, zUuid } from '../../common/validation.js';
import { OnboardingService } from '../onboarding/onboarding.service.js';
import { LifecycleService } from '../lifecycle/lifecycle.service.js';
import { OsService } from './os.service.js';
import { BillingService } from '../billing/billing.service.js';
import type { SettingKey } from '../settings/settings.service.js';

const SettingSchemas: Record<SettingKey, z.ZodType> = {
  'platform.vat': z.object({ mode: z.enum(['NONE', 'EXCLUSIVE', 'INCLUSIVE']), rateBp: z.number().int().min(0).max(10000) }),
  'commission.policy': z.object({
    feePerOrder: zHalalas,
    kioskElectronic: z.boolean(),
    tableQrElectronic: z.boolean(),
    mixedPayment: z.enum(['NONE', 'IF_ANY_ONLINE']),
  }),
  'partners.program': z.object({
    rateBp: z.number().int().min(0).max(5000),
    durationMonths: z.number().int().min(1).max(60),
    minPayout: zPositiveHalalas,
    includeOneTimeFees: z.boolean(),
    holdDays: z.number().int().min(0).max(120),
  }),
  'support.contacts': z.object({
    whatsapp: z.string().trim().regex(/^\+9665\d{8}$/).nullable(),
    email: z.string().trim().email().nullable(),
  }),
  'onboarding.sla': z.object({ minBusinessDays: z.number().int().min(1).max(30), maxBusinessDays: z.number().int().min(1).max(60) }).refine((v) => v.maxBusinessDays >= v.minBusinessDays),
  'subscription.policy': z.object({ graceDays: z.literal(15), retentionDays: z.literal(90) }),
};

@Controller('os')
export class OsController {
  constructor(
    private readonly os: OsService,
    private readonly onboarding: OnboardingService,
    private readonly lifecycle: LifecycleService,
    private readonly billing: BillingService,
  ) {}

  @Get('overview')
  @PlatformPerm('os.overview')
  overview() {
    return this.os.overview();
  }

  @Get('merchants')
  @PlatformPerm('os.merchants.view')
  merchants(@Query() q: Record<string, string>) {
    return this.os.merchants(parse(z.object({ search: z.string().trim().max(60).optional(), status: z.string().max(20).optional() }), q));
  }

  @Get('merchants/:id')
  @PlatformPerm('os.merchants.view')
  merchant(@Param('id') id: string) {
    return this.os.merchant(parse(zUuid, id));
  }

  @Post('merchants/:id/status')
  @HttpCode(200)
  @PlatformPerm('os.merchants.manage')
  merchantStatus(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(3).max(300) }), body);
    return this.os.setMerchantStatus(ctx, parse(zUuid, id), b.status, b.reason);
  }

  // ─────── التجهيز ───────

  @Get('onboarding')
  @PlatformPerm('os.onboarding.manage')
  onboardingList(@Query('stage') stage?: string) {
    return this.onboarding.osList(stage ? parse(z.enum(ONBOARDING_STAGES as unknown as [string, ...string[]]), stage) : undefined);
  }

  @Get('onboarding/:id')
  @PlatformPerm('os.onboarding.manage')
  onboardingDetail(@Param('id') id: string) {
    return this.onboarding.osDetail(parse(zUuid, id));
  }

  @Post('onboarding/:id/transition')
  @HttpCode(200)
  @PlatformPerm('os.onboarding.manage')
  transition(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ to: z.enum(ONBOARDING_STAGES as unknown as [string, ...string[]]), note: z.string().trim().max(1000).nullable().optional() }), body);
    return this.onboarding.osTransition(ctx, parse(zUuid, id), b.to as OnboardingStage, b.note ?? null);
  }

  @Post('onboarding/:id/tasks/:key')
  @HttpCode(200)
  @PlatformPerm('os.onboarding.manage')
  task(@Ctx() ctx: AuthContext, @Param('id') id: string, @Param('key') key: string, @Body() body: unknown) {
    const b = parse(z.object({ done: z.boolean() }), body);
    return this.onboarding.osSetTask(ctx, parse(zUuid, id), parse(z.string().regex(/^[a-z_]{2,40}$/), key), b.done);
  }

  @Put('onboarding/:id/notes')
  @PlatformPerm('os.onboarding.manage')
  notes(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.onboarding.osSaveNotes(ctx, parse(zUuid, id), parse(z.object({ notes: z.string().max(5000) }), body).notes);
  }

  @Post('onboarding/:id/import/:batchId')
  @HttpCode(200)
  @PlatformPerm('os.onboarding.manage')
  importProducts(@Ctx() ctx: AuthContext, @Param('id') id: string, @Param('batchId') batchId: string) {
    return this.onboarding.osImportProducts(ctx, parse(zUuid, id), parse(zUuid, batchId));
  }

  @Post('onboarding/:id/deliver')
  @HttpCode(200)
  @PlatformPerm('os.onboarding.deliver')
  deliver(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.onboarding.osDeliver(ctx, parse(zUuid, id));
  }

  // ─────── الإعدادات والتسعير ───────

  @Get('settings')
  @PlatformPerm('os.settings.manage')
  settings() {
    return this.os.getSettings();
  }

  @Put('settings/:key')
  @PlatformPerm('os.settings.manage')
  setSetting(@Ctx() ctx: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    const k = parse(z.enum(Object.keys(SettingSchemas) as [SettingKey, ...SettingKey[]]), key);
    return this.os.setSetting(ctx, k, parse(SettingSchemas[k], body) as never);
  }

  @Get('pricing')
  @PlatformPerm('os.finance.view')
  pricing() {
    return this.os.planVersions();
  }

  @Post('pricing')
  @HttpCode(200)
  @PlatformPerm('os.pricing.manage')
  createPricing(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const b = parse(
      z.object({
        planCode: z.enum(['LAUNCH', 'GROWTH', 'PIONEER']),
        annualPrice: zPositiveHalalas,
        additionalBranchDiscountBp: z.number().int().min(0).max(10000),
        applicationFee: zHalalas,
        cameraAnnualPrice: zHalalas,
        isHighlighted: z.boolean(),
        effectiveFrom: z.string().datetime({ offset: true }).nullable().optional(),
        changeNote: z.string().trim().min(3).max(500),
      }),
      body,
    );
    return this.os.createPlanVersion(ctx, b);
  }

  // ─────── المالية والنظام ───────

  /** استرداد دفعة اشتراك (كامل أو جزئي). يعكس عمولة الشريك بنسبته. */
  @Post('payments/:id/refund')
  @HttpCode(200)
  @PlatformPerm('os.payments.refund')
  refund(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ amount: zPositiveHalalas, reason: z.string().trim().min(3).max(300) }), body);
    return this.billing.refund(ctx, parse(zUuid, id), b);
  }

  @Get('profitability')
  @PlatformPerm('os.finance.view')
  profitability() {
    return this.os.profitability();
  }

  @Post('costs')
  @HttpCode(200)
  @PlatformPerm('os.finance.manage')
  addCost(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    const b = parse(
      z.object({
        tenantId: zUuid.nullable().optional(),
        category: z.enum(['DOMAIN', 'SERVERS', 'DATABASE', 'STORAGE', 'CAMERAS', 'PAYMENT_FEES', 'APP_PUBLISHING', 'MESSAGING', 'OTHER']),
        amount: zHalalas,
        periodMonth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        note: z.string().max(300).nullable().optional(),
      }),
      body,
    );
    return this.os.addCost(ctx, b);
  }

  @Get('notifications')
  @PlatformPerm('os.system.view')
  outbox() {
    return this.os.outbox();
  }

  @Get('audit')
  @PlatformPerm('os.system.view')
  audit(@Query() q: Record<string, string>) {
    return this.os.auditLog(parse(z.object({ tenantId: zUuid.optional(), action: z.string().max(60).optional() }), q));
  }

  @Post('lifecycle/run')
  @HttpCode(200)
  @PlatformPerm('os.system.view')
  runLifecycle() {
    return this.lifecycle.run();
  }
}
