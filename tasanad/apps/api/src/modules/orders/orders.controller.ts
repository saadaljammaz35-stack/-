import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, Perm, Public, Req, type AuthContext, type TasanadRequest } from '../../common/auth-context.js';
import { parse, zPage, zUuid } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { OrdersService } from './orders.service.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { OnlineOrdersService } from './online-orders.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { DbService, many, maybe } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { CarInfoSchema, OnlineOrderSchema, RefundSchema, SaleSchema } from './schemas.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly online: OnlineOrdersService,
  ) {}

  /** بيع من الكاشير */
  @Post()
  @HttpCode(200)
  @Perm('pos.sell')
  create(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.orders.createSale(ctx, parse(SaleSchema, body));
  }

  @Get()
  @Perm('orders.view')
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const parsed = parse(
      zPage.extend({ branchId: zUuid.optional(), status: z.string().max(20).optional(), from: date.optional(), to: date.optional(), search: z.string().trim().max(60).optional() }),
      q,
    );
    return this.orders.list(ctx, parsed);
  }

  @Get(':id')
  @Perm('orders.view')
  get(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.orders.get(ctx, parse(zUuid, id));
  }

  @Post(':id/refunds')
  @HttpCode(200)
  @Perm('pos.refund')
  refund(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.refund(ctx, parse(zUuid, id), parse(RefundSchema, body));
  }

  @Post(':id/status')
  @HttpCode(200)
  @Perm('orders.manage')
  status(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ status: z.enum(['CONFIRMED', 'PREPARING', 'READY', 'COMPLETED']), reason: z.string().max(200).optional() }), body);
    return this.orders.setStatus(ctx, parse(zUuid, id), b.status, b.reason);
  }

  @Post(':id/handover')
  @HttpCode(200)
  @Perm('pos.sell')
  handover(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.orders.setStatus(ctx, parse(zUuid, id), 'COMPLETED');
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Perm('pos.cancel_order')
  cancel(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(200) }), body);
    return this.orders.setStatus(ctx, parse(zUuid, id), 'CANCELLED', b.reason);
  }

  /** تحصيل طلب "الدفع عند الاستلام" */
  @Post(':id/collect')
  @HttpCode(200)
  @Perm('pos.sell')
  collect(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ method: z.enum(['CASH', 'CARD_TERMINAL']), tendered: z.number().int().min(0).nullable().optional(), reference: z.string().max(60).nullable().optional() }), body);
    return this.online.collect(ctx, parse(zUuid, id), b);
  }
}

/** المتجر الإلكتروني وصفحة تتبع الطلب (عامة بدون تسجيل دخول). */
@Controller()
export class StoreController {
  constructor(
    private readonly online: OnlineOrdersService,
    private readonly catalog: CatalogService,
    private readonly db: DbService,
    private readonly bookings: BookingsService,
  ) {}

  @Public()
  @Get('store/:slug')
  async store(@Param('slug') slug: string) {
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) throw Errors.notFound('store');
    const { tenantId } = await this.online.resolveStore(slug);
    return this.db.tenant(tenantId, async (db) => {
      const t = await maybe(db, `SELECT name_ar AS "nameAr", name_en AS "nameEn", brand, business_type_code AS "businessType", show_powered_by AS "showPoweredBy", vat_registered AS "vatRegistered", prices_include_vat AS "pricesIncludeVat", vat_rate_bp AS "vatRateBp" FROM tenants WHERE id=$1`, [tenantId]);
      const branches = await many(
        db,
        `SELECT b.id, b.name_ar AS "nameAr", b.city, b.district, b.address, b.lat, b.lng,
                coalesce((SELECT json_agg(json_build_object('weekday', h.weekday, 'opensAt', to_char(h.opens_at,'HH24:MI'), 'closesAt', to_char(h.closes_at,'HH24:MI'), 'closed', h.closed) ORDER BY h.weekday) FROM branch_hours h WHERE h.branch_id=b.id), '[]') AS hours
         FROM branches b WHERE b.tenant_id=$1 AND b.status='ACTIVE' ORDER BY b.is_main DESC, b.code`,
        [tenantId],
      );
      // زر «احجز موعد» يظهر فقط إذا فيه موظف ظاهر للعملاء يقدّم خدمة قابلة للحجز
      const bookingEnabled = await this.bookings.storeEnabled(db, tenantId);
      return { ...t, slug, branches, bookingEnabled };
    });
  }

  @Public()
  @Get('store/:slug/menu')
  async menu(@Param('slug') slug: string, @Query('branchId') branchId: string) {
    const { tenantId } = await this.online.resolveStore(slug);
    const b = parse(zUuid, branchId);
    return this.db.tenant(tenantId, async (db) => {
      if (!(await maybe(db, `SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2 AND status='ACTIVE'`, [tenantId, b]))) throw Errors.notFound('branch');
      return this.catalog.menu(db, tenantId, b);
    });
  }

  @Public()
  @Post('store/:slug/orders')
  @HttpCode(200)
  createOrder(@Param('slug') slug: string, @Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`store-order:${req.ip}`, 20, 600_000);
    return this.online.createOrder(slug, parse(OnlineOrderSchema, body));
  }

  @Public()
  @Get('track/:token')
  track(@Param('token') token: string, @Req() req: TasanadRequest) {
    rateLimit(`track:${req.ip}`, 120, 60_000);
    return this.online.track(token);
  }

  @Public()
  @Post('track/:token/arrived')
  @HttpCode(200)
  arrived(@Param('token') token: string, @Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`arrived:${req.ip}`, 10, 60_000);
    const b = parse(z.object({ carInfo: CarInfoSchema }), body ?? {});
    return this.online.arrived(token, b.carInfo ?? null);
  }
}

