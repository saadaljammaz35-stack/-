import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { GIFT_CARD_DESIGN_KEYS, type GiftCardDesign } from '@tasanad/domain';
import { Ctx, Perm, Public, Req, type AuthContext, type TasanadRequest } from '../../common/auth-context.js';
import { parse, zPage, zPositiveHalalas, zUuid } from '../../common/validation.js';
import { rateLimit } from '../../common/rate-limit.js';
import { Errors } from '../../common/errors.js';
import { OnlineOrdersService } from '../orders/online-orders.service.js';
import { GiftCardsService } from './gift-cards.service.js';

const CodeSchema = z.object({ code: z.string().trim().min(1).max(40) });

const IssueSchema = z.object({
  id: zUuid,
  branchId: zUuid,
  amount: zPositiveHalalas,
  design: z.enum(GIFT_CARD_DESIGN_KEYS as [GiftCardDesign, ...GiftCardDesign[]]).default('CLASSIC'),
  senderName: z.string().trim().max(60).nullish(),
  recipientName: z.string().trim().max(60).nullish(),
  recipientPhone: z.string().trim().max(20).nullish(),
  message: z.string().trim().max(300).nullish(),
  sendAt: z.string().datetime({ offset: true }).nullish(),
  payment: z.object({
    method: z.enum(['CASH', 'CARD_TERMINAL', 'BANK_TRANSFER', 'COMPLIMENTARY']),
    tendered: z.number().int().min(0).max(100_000_000).nullish(),
    reference: z.string().trim().max(120).nullish(),
  }),
});

const CancelSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  refundMethod: z.enum(['CASH', 'CARD_TERMINAL', 'BANK_TRANSFER']).nullish(),
  branchId: zUuid.nullish(),
  reference: z.string().trim().max(120).nullish(),
});

/** بطاقات الهدايا داخل لوحة التاجر والكاشير. الصلاحيات تُفحص في الخدمة (بيع/عرض/إدارة). */
@Controller('gift-cards')
export class GiftCardsController {
  constructor(private readonly cards: GiftCardsService) {}

  @Post()
  @HttpCode(200)
  @Perm()
  issue(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.cards.issue(ctx, parse(IssueSchema, body));
  }

  @Get()
  @Perm()
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const p = parse(zPage.extend({ status: z.enum(['ACTIVE', 'CANCELLED']).optional(), search: z.string().trim().max(60).optional() }), q);
    return this.cards.list(ctx, p);
  }

  /** الرمز في جسم الطلب لا في الرابط، حتى لا يظهر في سجلات الخادم. */
  @Post('lookup')
  @HttpCode(200)
  @Perm()
  lookup(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.cards.lookup(ctx, parse(CodeSchema, body).code);
  }

  @Get(':id')
  @Perm()
  get(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.cards.get(ctx, parse(zUuid, id));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Perm('giftcards.manage')
  cancel(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.cards.cancel(ctx, parse(zUuid, id), parse(CancelSchema, body));
  }

  @Post(':id/replace-code')
  @HttpCode(200)
  @Perm('giftcards.manage')
  replaceCode(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.cards.replaceCode(ctx, parse(zUuid, id));
  }
}

/** صفحة البطاقة للمستلم وفحصها في المتجر الإلكتروني (بدون تسجيل دخول). */
@Controller()
export class GiftCardsPublicController {
  constructor(
    private readonly cards: GiftCardsService,
    private readonly online: OnlineOrdersService,
  ) {}

  @Public()
  @Post('gift/view')
  @HttpCode(200)
  view(@Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`gift-view:${req.ip}`, 30, 600_000);
    return this.cards.publicView(parse(CodeSchema, body).code);
  }

  @Public()
  @Post('store/:slug/gift-cards/check')
  @HttpCode(200)
  async check(@Param('slug') slug: string, @Body() body: unknown, @Req() req: TasanadRequest) {
    rateLimit(`gift-check:${req.ip}`, 15, 600_000);
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) throw Errors.notFound('store');
    const { tenantId } = await this.online.resolveStore(slug);
    return this.cards.storeCheck(tenantId, parse(CodeSchema, body).code);
  }
}
