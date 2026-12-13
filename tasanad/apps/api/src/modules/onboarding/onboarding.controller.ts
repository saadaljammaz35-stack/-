import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, Perm, TenantStatuses, type AuthContext } from '../../common/auth-context.js';
import { parse } from '../../common/validation.js';
import { OnboardingService } from './onboarding.service.js';

const HoursSchema = z
  .array(
    z.object({
      weekday: z.number().int().min(0).max(6),
      opensAt: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
      closesAt: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
      closed: z.boolean(),
    }),
  )
  .max(7);

export const BusinessSchema = z.object({
  nameAr: z.string().trim().min(2).max(120),
  nameEn: z.string().trim().max(120).nullable().optional(),
  businessTypeCode: z.string().min(2).max(40),
  contactPhone: z.string().trim().min(9).max(20),
  contactEmail: z.string().trim().email(),
  whatsapp: z.string().trim().max(20).nullable().optional(),
  city: z.string().trim().min(2).max(60),
  vatRegistered: z.boolean(),
  vatNumber: z.string().trim().max(20).nullable().optional(),
  pricesIncludeVat: z.boolean().default(true),
  commercialRegistration: z.string().trim().max(20).nullable().optional(),
  brandPrimary: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  brandSecondary: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  desiredDomain: z.string().trim().max(63).regex(/^[a-z0-9-]*$/i).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

const BranchesSchema = z.object({
  branches: z
    .array(
      z.object({
        code: z.string().regex(/^[A-Z0-9-]{1,12}$/).optional(),
        nameAr: z.string().trim().min(2).max(80),
        nameEn: z.string().trim().max(80).nullable().optional(),
        city: z.string().trim().min(2).max(60),
        district: z.string().trim().max(60).nullable().optional(),
        address: z.string().trim().max(200).nullable().optional(),
        lat: z.number().min(16).max(33).nullable().optional(),
        lng: z.number().min(34).max(56).nullable().optional(),
        phone: z.string().trim().max(20).nullable().optional(),
        hours: HoursSchema.default([]),
      }),
    )
    .min(1)
    .max(500),
});

const UploadSchema = z.object({
  purpose: z.enum(['LOGO', 'PRODUCTS', 'MENU', 'DOCUMENT']),
  fileName: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(4).max(12_000_000),
});

/** واجهات التاجر لتجهيز نشاطه. متاحة أثناء التجهيز (وبعد التفعيل للعرض). */
@Controller('onboarding')
@TenantStatuses('ONBOARDING', 'ACTIVE', 'GRACE')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @Perm('settings.manage')
  state(@Ctx() ctx: AuthContext) {
    return this.onboarding.state(ctx);
  }

  @Put('business')
  @Perm('settings.manage')
  @TenantStatuses('ONBOARDING')
  saveBusiness(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.onboarding.saveBusiness(ctx, parse(BusinessSchema, body));
  }

  @Put('branches')
  @Perm('settings.manage')
  @TenantStatuses('ONBOARDING')
  saveBranches(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.onboarding.saveBranches(ctx, parse(BranchesSchema, body).branches);
  }

  @Post('files')
  @Perm('settings.manage')
  @TenantStatuses('ONBOARDING')
  upload(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.onboarding.uploadFile(ctx, parse(UploadSchema, body));
  }

  @Post('submit')
  @HttpCode(200)
  @Perm('settings.manage')
  @TenantStatuses('ONBOARDING')
  submit(@Ctx() ctx: AuthContext) {
    return this.onboarding.submit(ctx);
  }
}
