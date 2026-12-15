import { z } from 'zod';
import { zHalalas, zPositiveHalalas, zUuid } from '../../common/validation.js';

export const LineSchema = z.object({
  lineId: zUuid,
  productId: zUuid,
  variantId: zUuid.nullable().optional(),
  quantity: z.number().positive().max(9999),
  modifierOptionIds: z.array(zUuid).max(30).optional(),
  lineDiscount: zHalalas.optional(),
  notes: z.string().trim().max(200).nullable().optional(),
});

export const CarInfoSchema = z
  .object({ plate: z.string().trim().max(20).optional(), color: z.string().trim().max(30).optional(), model: z.string().trim().max(40).optional() })
  .nullable()
  .optional();

export const SaleSchema = z.object({
  id: zUuid,
  branchId: zUuid,
  shiftId: zUuid.nullable().optional(),
  fulfillment: z.enum(['TAKEAWAY', 'DINE_IN', 'CAR_PICKUP', 'SERVICE']).default('TAKEAWAY'),
  lines: z.array(LineSchema).min(1).max(200),
  discount: z
    .object({ kind: z.enum(['PERCENT', 'AMOUNT']), value: z.number().int().min(0).max(1_000_000_000), reason: z.string().trim().max(200).optional() })
    .nullable()
    .optional(),
  discountReason: z.string().trim().max(200).nullable().optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(['CASH', 'CARD_TERMINAL', 'BANK_TRANSFER', 'GIFT_CARD']),
        amount: zPositiveHalalas,
        tendered: zHalalas.nullable().optional(),
        reference: z.string().trim().max(60).nullable().optional(),
        /** رمز بطاقة الهدية (لطريقة GIFT_CARD فقط) */
        giftCardCode: z.string().trim().max(40).nullable().optional(),
      }),
    )
    .max(5),
  customer: z
    .object({ phone: z.string().trim().max(20).nullable().optional(), name: z.string().trim().max(80).nullable().optional(), marketingConsent: z.boolean().optional() })
    .nullable()
    .optional(),
  notes: z.string().trim().max(300).nullable().optional(),
  carInfo: CarInfoSchema,
  clientCreatedAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const RefundSchema = z.object({
  id: zUuid,
  items: z.array(z.object({ orderItemId: zUuid, quantity: z.number().positive().max(9999) })).min(1).max(200),
  reason: z.string().trim().min(3).max(300),
  restock: z.boolean().default(false),
  method: z.enum(['CASH', 'CARD_TERMINAL', 'BANK_TRANSFER', 'ONLINE_GATEWAY', 'GIFT_CARD']).nullable().optional(),
});

export const OnlineOrderSchema = z.object({
  id: zUuid,
  branchId: zUuid,
  fulfillment: z.enum(['TAKEAWAY', 'CAR_PICKUP', 'SCHEDULED_PICKUP']),
  scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
  lines: z.array(LineSchema.omit({ lineDiscount: true })).min(1).max(100),
  customer: z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().min(9).max(20), marketingConsent: z.boolean().optional() }),
  carInfo: CarInfoSchema,
  notes: z.string().trim().max(300).nullable().optional(),
  /** GIFT_CARD = البطاقة تغطي الطلب كاملًا؛ غير ذلك فالبطاقة (إن وجدت) تغطي جزءًا والباقي بالطريقة المختارة */
  paymentMethod: z.enum(['ONLINE_GATEWAY', 'PAY_AT_PICKUP', 'GIFT_CARD']),
  giftCard: z.object({ code: z.string().trim().min(1).max(40), amount: zPositiveHalalas }).nullable().optional(),
});
