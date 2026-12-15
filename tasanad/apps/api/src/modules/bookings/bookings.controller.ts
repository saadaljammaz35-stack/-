import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { SLOT_INTERVALS, isIsoDate } from '@tasanad/domain';
import { Ctx, Perm, Public, Req, type AuthContext, type TasanadRequest } from '../../common/auth-context.js';
import { parse, zPage, zUuid } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { Errors } from '../../common/errors.js';
import { OnlineOrdersService } from '../orders/online-orders.service.js';
import { BookingsService } from './bookings.service.js';

const zDate = z.string().refine(isIsoDate, 'invalid date');
const zDateTime = z.string().datetime({ offset: true });
/** معرّف اختياري في الاستعلام: النص الفارغ = بدون */
const zOptionalUuid = z.preprocess((v) => (v === '' ? undefined : v), zUuid.optional());

const CustomerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().max(20).nullish(),
  marketingConsent: z.boolean().optional(),
});

const OnlineCreateSchema = z.object({
  id: zUuid,
  branchId: zUuid,
  serviceId: zUuid,
  resourceId: zUuid.nullable(),
  startsAt: zDateTime,
  customer: CustomerSchema,
  notes: z.string().trim().max(300).nullish(),
});

const StaffCreateSchema = OnlineCreateSchema.extend({
  internalNote: z.string().trim().max(300).nullish(),
  allowOutsideHours: z.boolean().optional(),
});

const RescheduleSchema = z.object({
  startsAt: zDateTime,
  resourceId: zUuid.nullish(),
  allowOutsideHours: z.boolean().optional(),
});

const ResourceSchema = z.object({
  branchId: zUuid,
  nameAr: z.string().trim().min(1).max(60),
  nameEn: z.string().trim().max(60).nullish(),
  onlineBookable: z.boolean().default(true),
  active: z.boolean().default(true),
  sort: z.number().int().min(0).max(10_000).optional(),
  serviceIds: z.array(zUuid).max(200).default([]),
  hours: z
    .array(
      z.object({
        weekday: z.number().int().min(0).max(6),
        startMin: z.number().int().min(0).max(1435).multipleOf(5),
        endMin: z.number().int().min(5).max(1440).multipleOf(5),
      }),
    )
    .max(70)
    .nullable(),
});

const SettingsSchema = z.object({
  onlineEnabled: z.boolean(),
  slotIntervalMin: z.number().int().refine((v) => (SLOT_INTERVALS as readonly number[]).includes(v), 'invalid interval'),
  minLeadMin: z.number().int().min(0).max(10_080),
  maxDaysAhead: z.number().int().min(1).max(365),
  cancelCutoffMin: z.number().int().min(0).max(10_080),
  reminderMin: z.number().int().min(30).max(10_080).nullable(),
});

const BlockSchema = z.object({ startsAt: zDateTime, endsAt: zDateTime, reason: z.string().trim().max(200).nullish() });
const CancelSchema = z.object({ reason: z.string().trim().min(3).max(300) });
const SlotsQuery = z.object({ branchId: zUuid, serviceId: zUuid, resourceId: zOptionalUuid, date: zDate });

/** الحجوزات في لوحة التاجر. كل المسارات تتطلب صلاحية إدارة الحجوزات، والفرع يُفحص في الخدمة. */
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get('settings')
  @Perm('bookings.manage')
  settings(@Ctx() ctx: AuthContext) {
    return this.bookings.getSettings(ctx);
  }

  /** سياسة الحجز قرار المنشأة: لصاحب صلاحية الإعدادات */
  @Put('settings')
  @Perm('settings.manage')
  updateSettings(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.bookings.updateSettings(ctx, parse(SettingsSchema, body));
  }

  @Get('resources')
  @Perm('bookings.manage')
  resources(@Ctx() ctx: AuthContext, @Query('branchId') branchId?: string) {
    return this.bookings.listResources(ctx, branchId ? parse(zUuid, branchId) : null);
  }

  @Post('resources')
  @HttpCode(200)
  @Perm('bookings.manage')
  createResource(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.bookings.saveResource(ctx, null, parse(ResourceSchema, body));
  }

  @Put('resources/:id')
  @Perm('bookings.manage')
  updateResource(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.bookings.saveResource(ctx, parse(zUuid, id), parse(ResourceSchema, body));
  }

  @Post('resources/:id/blocks')
  @HttpCode(200)
  @Perm('bookings.manage')
  addBlock(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.bookings.addBlock(ctx, parse(zUuid, id), parse(BlockSchema, body));
  }

  @Post('blocks/:id/remove')
  @HttpCode(200)
  @Perm('bookings.manage')
  removeBlock(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.bookings.removeBlock(ctx, parse(zUuid, id));
  }

  @Get('day')
  @Perm('bookings.manage')
  day(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ branchId: zUuid, date: zDate }), q);
    return this.bookings.day(ctx, p.branchId, p.date);
  }

  @Get('availability')
  @Perm('bookings.manage')
  availability(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const p = parse(SlotsQuery, q);
    return this.bookings.availability(ctx, { ...p, resourceId: p.resourceId ?? null });
  }

  @Get()
  @Perm('bookings.manage')
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const p = parse(
      zPage.extend({
        branchId: zOptionalUuid,
        status: z.enum(['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional(),
        from: zDate.optional(),
        to: zDate.optional(),
        search: z.string().trim().max(60).optional(),
      }),
      q,
    );
    return this.bookings.list(ctx, p);
  }

  @Post()
  @HttpCode(200)
  @Perm('bookings.manage')
  create(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.bookings.createStaff(ctx, parse(StaffCreateSchema, body));
  }

  @Get(':id')
  @Perm('bookings.manage')
  get(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.bookings.get(ctx, parse(zUuid, id));
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  @Perm('bookings.manage')
  reschedule(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.bookings.reschedule(ctx, parse(zUuid, id), parse(RescheduleSchema, body));
  }

  @Post(':id/check-in')
  @HttpCode(200)
  @Perm('bookings.manage')
  checkIn(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.bookings.act(ctx, parse(zUuid, id), 'CHECK_IN');
  }

  @Post(':id/complete')
  @HttpCode(200)
  @Perm('bookings.manage')
  complete(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.bookings.act(ctx, parse(zUuid, id), 'COMPLETE');
  }

  @Post(':id/no-show')
  @HttpCode(200)
  @Perm('bookings.manage')
  noShow(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.bookings.act(ctx, parse(zUuid, id), 'NO_SHOW');
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Perm('bookings.manage')
  cancel(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.bookings.act(ctx, parse(zUuid, id), 'CANCEL', parse(CancelSchema, body).reason);
  }
}

/** الحجز من المتجر الإلكتروني وصفحة الحجز للعميل (بدون تسجيل دخول). */
@Controller()
export class BookingsPublicController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly online: OnlineOrdersService,
  ) {}

  private async tenant(slug: string): Promise<string> {
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) throw Errors.notFound('store');
    return (await this.online.resolveStore(slug)).tenantId;
  }

  @Public()
  @Get('store/:slug/booking')
  async options(@Param('slug') slug: string, @Query('branchId') branchId: string, @Req() req: TasanadRequest) {
    rateLimit(`booking-options:${req.ip}`, 120, 60_000);
    return this.bookings.storeOptions(await this.tenant(slug), parse(zUuid, branchId));
  }

  @Public()
  @Get('store/:slug/booking/availability')
  async availability(@Param('slug') slug: string, @Query() q: Record<string, string>, @Req() req: TasanadRequest) {
    rateLimit(`booking-slots:${req.ip}`, 120, 60_000);
    const p = parse(SlotsQuery, q);
    return this.bookings.storeAvailability(await this.tenant(slug), { ...p, resourceId: p.resourceId ?? null });
  }

  @Public()
  @Post('store/:slug/bookings')
  @HttpCode(200)
  async create(@Param('slug') slug: string, @Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`booking-create:${req.ip}`, 10, 600_000);
    return this.bookings.createOnline(await this.tenant(slug), parse(OnlineCreateSchema, body));
  }

  @Public()
  @Get('booking/:token')
  view(@Param('token') token: string, @Req() req: TasanadRequest) {
    rateLimit(`booking-view:${req.ip}`, 60, 60_000);
    return this.bookings.viewByToken(token);
  }

  @Public()
  @Post('booking/:token/cancel')
  @HttpCode(200)
  cancel(@Param('token') token: string, @Req() req: TasanadRequest) {
    rateLimit(`booking-cancel:${req.ip}`, 10, 600_000);
    return this.bookings.cancelByToken(token);
  }
}
