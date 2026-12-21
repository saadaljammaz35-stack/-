import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Ctx, Perm, type AuthContext } from '../../common/auth-context.js';
import { parse, zHalalas, zPage, zPositiveHalalas, zUuid } from '../../common/validation.js';
import { attachmentHeaders } from '../storage/attachments.js';
import { PayablesService } from './payables.service.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { SuppliersService } from './suppliers.service.js';

const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** كمية بثلاث خانات عشرية بحد أقصى (١٫٢٥٠ كرتون) */
const zQty = z
  .number()
  .positive()
  .max(1_000_000)
  .refine((v) => Math.abs(Math.round(v * 1000) - v * 1000) < 1e-6, 'max 3 decimals');
const zQtyOrZero = z
  .number()
  .min(0)
  .max(1_000_000)
  .refine((v) => Math.abs(Math.round(v * 1000) - v * 1000) < 1e-6, 'max 3 decimals');
const zText = (max: number) => z.string().trim().max(max).nullish();

const SupplierSchema = z.object({
  nameAr: z.string().trim().min(2).max(120),
  nameEn: zText(120),
  contactName: zText(80),
  phone: zText(25),
  email: z.string().trim().email().max(160).nullish().or(z.literal('').transform(() => null)),
  vatNumber: zText(20),
  crNumber: zText(20),
  city: zText(60),
  address: zText(300),
  paymentTermsDays: z.number().int().min(0).max(365).default(0),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  notes: zText(1000),
});

const SupplierItemSchema = z.object({
  itemId: zUuid,
  packLabel: z.string().trim().min(1).max(60),
  packSize: zQty,
  unitPrice: zHalalas,
  leadTimeDays: z.number().int().min(0).max(365).nullish(),
  supplierSku: zText(60),
  preferred: z.boolean().default(false),
  active: z.boolean().default(true),
});

const PoLineSchema = z.object({
  itemId: zUuid,
  quantity: zQty,
  unitPrice: zHalalas.nullish(),
  packLabel: zText(60),
  packSize: zQty.nullish(),
});

const PoCreateSchema = z.object({
  id: zUuid,
  branchId: zUuid,
  supplierId: zUuid,
  expectedDate: zDate.nullish(),
  notes: zText(1000),
  lines: z.array(PoLineSchema).min(1).max(200),
});

const PoUpdateSchema = PoCreateSchema.pick({ expectedDate: true, notes: true, lines: true });

const ReasonSchema = z.object({ reason: z.string().trim().min(3).max(300) });
const NoteSchema = z.object({ note: z.string().trim().min(3).max(300) });
const SendSchema = z.object({ via: z.enum(['PRINT', 'WHATSAPP', 'EMAIL', 'PHONE', 'OTHER']) });

const ReceiveSchema = z.object({
  id: zUuid,
  deliveryRef: zText(60),
  qualityRating: z.number().int().min(1).max(5).nullish(),
  note: zText(300),
  lines: z
    .array(
      z.object({
        poLineId: zUuid,
        quantity: zQtyOrZero,
        rejectedQuantity: zQtyOrZero.default(0),
        rejectReason: z.enum(['DAMAGED', 'WRONG_ITEM', 'EXPIRED', 'OTHER']).nullish(),
        unitPrice: zHalalas.nullish(),
        note: zText(300),
      }),
    )
    .min(1)
    .max(200),
});

const ReturnSchema = z.object({
  id: zUuid,
  reason: z.string().trim().min(3).max(300),
  lines: z.array(z.object({ receiptLineId: zUuid, quantity: zQty })).min(1).max(200),
});

const InvoiceCreateSchema = z.object({
  id: zUuid,
  supplierId: zUuid,
  invoiceNo: z.string().trim().min(1).max(60),
  invoiceDate: zDate,
  dueDate: zDate.nullish(),
  supplierTotal: zHalalas,
  receiptIds: z.array(zUuid).min(1).max(100),
  fileId: zUuid.nullish(),
  note: zText(300),
});

const InvoiceUpdateSchema = z.object({
  dueDate: zDate.optional(),
  supplierTotal: zHalalas.optional(),
  fileId: zUuid.nullish(),
  note: zText(300),
  addReceiptIds: z.array(zUuid).max(100).optional(),
});

const UploadSchema = z.object({ fileName: z.string().trim().min(1).max(200), contentBase64: z.string().min(4).max(12_000_000) });

const PaymentSchema = z.object({
  id: zUuid,
  supplierId: zUuid,
  amount: zPositiveHalalas,
  method: z.enum(['CASH', 'BANK_TRANSFER']),
  branchId: zUuid.nullish(),
  shiftId: zUuid.nullish(),
  reference: zText(80),
  note: zText(300),
});

/** الموردون وأسعارهم. العرض يكفيه أي صلاحية مشتريات (تُفحص في الخدمة)، والتعديل يحتاج إدارة المشتريات. */
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @Perm()
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.suppliers.list(ctx, parse(zPage.extend({ search: z.string().trim().max(60).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }), q));
  }

  @Post()
  @HttpCode(200)
  @Perm('purchasing.manage')
  create(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.suppliers.create(ctx, parse(SupplierSchema, body));
  }

  /** مقارنة عروض الموردين لصنف واحد (السعر لكل وحدة مخزون، آخر شراء، وتقييم كل مورد). */
  @Get('compare/:itemId')
  @Perm()
  compare(@Ctx() ctx: AuthContext, @Param('itemId') itemId: string) {
    return this.suppliers.compare(ctx, parse(zUuid, itemId));
  }

  @Get('items/:supplierItemId/prices')
  @Perm()
  itemPrices(@Ctx() ctx: AuthContext, @Param('supplierItemId') id: string) {
    return this.suppliers.itemPrices(ctx, parse(zUuid, id));
  }

  @Get(':id')
  @Perm()
  get(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.suppliers.get(ctx, parse(zUuid, id));
  }

  @Put(':id')
  @Perm('purchasing.manage')
  update(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.suppliers.update(ctx, parse(zUuid, id), parse(SupplierSchema, body));
  }

  @Put(':id/items')
  @Perm('purchasing.manage')
  upsertItem(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.suppliers.upsertItem(ctx, parse(zUuid, id), parse(SupplierItemSchema, body));
  }

  @Get(':id/statement')
  @Perm()
  statement(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.suppliers.statement(ctx, parse(zUuid, id));
  }
}

/** أوامر الشراء: إنشاء ← اعتماد ← إرسال ← استلام (جزئي أو كامل) ← إقفال. */
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  @Perm()
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const p = parse(
      zPage.extend({
        status: z.enum(['OPEN', 'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED']).optional(),
        supplierId: zUuid.optional(),
        branchId: zUuid.optional(),
        search: z.string().trim().max(60).optional(),
      }),
      q,
    );
    return this.orders.list(ctx, p);
  }

  @Post()
  @HttpCode(200)
  @Perm('purchasing.manage')
  create(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.orders.create(ctx, parse(PoCreateSchema, body));
  }

  @Get(':id')
  @Perm()
  get(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.orders.get(ctx, parse(zUuid, id));
  }

  @Put(':id')
  @Perm('purchasing.manage')
  update(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.update(ctx, parse(zUuid, id), parse(PoUpdateSchema, body));
  }

  @Post(':id/submit')
  @HttpCode(200)
  @Perm('purchasing.manage')
  submit(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.orders.submit(ctx, parse(zUuid, id));
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Perm('purchasing.approve')
  approve(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.orders.approve(ctx, parse(zUuid, id));
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Perm('purchasing.approve')
  reject(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.reject(ctx, parse(zUuid, id), parse(NoteSchema, body).note);
  }

  /** يسجّل كيف وصل الأمر للمورد (طباعة أو واتساب من جوال التاجر...). تسنّد ما ترسل للمورد بنفسها. */
  @Post(':id/send')
  @HttpCode(200)
  @Perm('purchasing.manage')
  send(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.send(ctx, parse(zUuid, id), parse(SendSchema, body).via);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Perm('purchasing.manage')
  cancel(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.cancel(ctx, parse(zUuid, id), parse(ReasonSchema, body).reason);
  }

  @Post(':id/close')
  @HttpCode(200)
  @Perm('purchasing.manage')
  close(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.close(ctx, parse(zUuid, id), parse(ReasonSchema, body).reason);
  }

  @Post(':id/receipts')
  @HttpCode(200)
  @Perm('purchasing.receive')
  receive(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.receive(ctx, parse(zUuid, id), parse(ReceiveSchema, body));
  }
}

@Controller('purchase-receipts')
export class PurchaseReceiptsController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  @Perm()
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ supplierId: zUuid, uninvoiced: z.enum(['0', '1']).optional() }), q);
    return this.orders.receipts(ctx, { supplierId: p.supplierId, uninvoiced: p.uninvoiced === '1' });
  }

  /** إرجاع بضاعة من استلام سابق للمورد. */
  @Post(':id/returns')
  @HttpCode(200)
  @Perm('purchasing.manage')
  returnGoods(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.returnGoods(ctx, parse(zUuid, id), parse(ReturnSchema, body));
  }
}

/** مستحقات الموردين: فواتيرهم، دفعاتهم، وأعمار الديون. */
@Controller('payables')
export class PayablesController {
  constructor(private readonly payables: PayablesService) {}

  @Get('summary')
  @Perm()
  summary(@Ctx() ctx: AuthContext) {
    return this.payables.summary(ctx);
  }

  @Get('invoices')
  @Perm()
  listInvoices(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.payables.listInvoices(ctx, parse(zPage.extend({ supplierId: zUuid.optional(), status: z.enum(['OPEN', 'OVERDUE', 'PAID']).optional() }), q));
  }

  @Post('invoices')
  @HttpCode(200)
  @Perm('purchasing.pay')
  createInvoice(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.payables.createInvoice(ctx, parse(InvoiceCreateSchema, body));
  }

  @Post('invoice-files')
  @HttpCode(200)
  @Perm('purchasing.pay')
  upload(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.payables.uploadInvoiceFile(ctx, parse(UploadSchema, body));
  }

  @Get('invoices/:id')
  @Perm()
  getInvoice(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.payables.getInvoice(ctx, parse(zUuid, id));
  }

  @Put('invoices/:id')
  @Perm('purchasing.pay')
  updateInvoice(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.payables.updateInvoice(ctx, parse(zUuid, id), parse(InvoiceUpdateSchema, body));
  }

  /** صورة فاتورة المورد، تُعرض داخل المتصفح لمن عنده صلاحية مشتريات. */
  @Get('invoices/:id/file')
  @Perm()
  async invoiceFile(@Ctx() ctx: AuthContext, @Param('id') id: string, @Res() res: Response) {
    const file = await this.payables.invoiceFile(ctx, parse(zUuid, id));
    res.set(attachmentHeaders(file)).send(file.buffer);
  }

  @Get('payments')
  @Perm()
  listPayments(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.payables.listPayments(ctx, parse(zPage.extend({ supplierId: zUuid.optional() }), q));
  }

  @Post('payments')
  @HttpCode(200)
  @Perm('purchasing.pay')
  createPayment(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.payables.createPayment(ctx, parse(PaymentSchema, body));
  }

  @Get('open-shifts')
  @Perm('purchasing.pay')
  openShifts(@Ctx() ctx: AuthContext) {
    return this.payables.openShifts(ctx);
  }
}
