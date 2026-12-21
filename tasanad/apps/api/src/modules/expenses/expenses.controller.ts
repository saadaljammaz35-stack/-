import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { EXPENSE_CATEGORY_KEYS, LIMITABLE_ROLES, type ExpenseCategory } from '@tasanad/domain';
import { Ctx, Perm, type AuthContext } from '../../common/auth-context.js';
import { parse, zHalalas, zPage, zPositiveHalalas, zUuid } from '../../common/validation.js';
import { attachmentHeaders } from '../storage/attachments.js';
import { ExpensesService } from './expenses.service.js';

const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const zCategory = z.enum(EXPENSE_CATEGORY_KEYS as [ExpenseCategory, ...ExpenseCategory[]]);
const zText = (max: number) => z.string().trim().max(max).nullish();
const zLimits = z.partialRecord(z.enum(LIMITABLE_ROLES as [string, ...string[]]), zHalalas).default({});

const ExpenseSchema = z.object({
  id: zUuid,
  branchId: zUuid,
  category: zCategory,
  description: z.string().trim().min(2).max(300),
  amount: zPositiveHalalas,
  vat: zHalalas.default(0),
  expenseDate: zDate,
  supplierId: zUuid.nullish(),
  payee: zText(120),
  paymentMethod: z.enum(['CASH', 'BANK', 'PETTY_CASH', 'PAYABLE']),
  advanceId: zUuid.nullish(),
  dueDate: zDate.nullish(),
  emergency: z.boolean().default(false),
  fileId: zUuid.nullish(),
  confirmDuplicate: z.boolean().default(false),
});

const UploadSchema = z.object({ fileName: z.string().trim().min(1).max(200), contentBase64: z.string().min(4).max(8_000_000) });

const AdvanceSchema = z.object({
  id: zUuid,
  branchId: zUuid,
  holderId: zUuid,
  amount: zPositiveHalalas,
  fundedFrom: z.enum(['CASH', 'BANK']),
  purpose: z.string().trim().min(3).max(300),
});

const RecurringSchema = z.object({
  branchId: zUuid,
  category: zCategory,
  description: z.string().trim().min(2).max(300),
  amount: zPositiveHalalas,
  vat: zHalalas.default(0),
  supplierId: zUuid.nullish(),
  payee: zText(120),
  paymentMethod: z.enum(['CASH', 'BANK', 'PAYABLE']),
  dueDays: z.number().int().min(0).max(365).nullish(),
  frequency: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']),
  nextDate: zDate,
  endDate: zDate.nullish(),
});

const RecurringUpdateSchema = z.object({
  description: z.string().trim().min(2).max(300).optional(),
  amount: zPositiveHalalas.optional(),
  vat: zHalalas.optional(),
  nextDate: zDate.optional(),
  endDate: zDate.nullable().optional(),
  payee: z.string().trim().max(120).nullable().optional(),
  active: z.boolean().optional(),
});

const BudgetSchema = z.object({ branchId: zUuid, category: zCategory.nullable(), monthlyAmount: zPositiveHalalas });

const SettingsSchema = z.object({
  expenseLimits: zLimits,
  purchaseLimits: zLimits,
  expenseAutoApproveMax: zHalalas.nullable(),
  purchaseAutoApproveMax: zHalalas.nullable(),
  budgetWarnBp: z.number().int().min(1000).max(9900),
});

/** المصروفات. الصلاحيات الدقيقة (صاحب المصروف، صاحب العهدة، حدود الاعتماد) تُفحص في الخدمة. */
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @Perm()
  list(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    const p = parse(
      zPage.extend({
        status: z.enum(['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
        branchId: zUuid.optional(),
        category: zCategory.optional(),
        from: zDate.optional(),
        to: zDate.optional(),
        advanceId: zUuid.optional(),
        search: z.string().trim().max(60).optional(),
      }),
      q,
    );
    return this.expenses.list(ctx, p);
  }

  @Post()
  @HttpCode(200)
  @Perm()
  create(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.expenses.create(ctx, parse(ExpenseSchema, body));
  }

  @Post('receipt-files')
  @HttpCode(200)
  @Perm()
  upload(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.expenses.uploadReceipt(ctx, parse(UploadSchema, body));
  }

  @Get('report')
  @Perm()
  report(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.expenses.report(ctx, parse(z.object({ month: zMonth.optional(), branchId: zUuid.optional() }), q));
  }

  @Get('break-even')
  @Perm('reports.profit')
  breakEven(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.expenses.breakEven(ctx, parse(z.object({ from: zDate.optional(), to: zDate.optional(), branchId: zUuid.optional() }), q));
  }

  // العهد
  @Get('advances')
  @Perm()
  advances(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.expenses.listAdvances(ctx, parse(z.object({ status: z.enum(['OPEN', 'SETTLED']).optional() }), q));
  }

  @Post('advances')
  @HttpCode(200)
  @Perm('expenses.manage')
  issueAdvance(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.expenses.issueAdvance(ctx, parse(AdvanceSchema, body));
  }

  /** من يقدر يستلم عهدة في الفرع (الاسم والدور فقط) لمن يصرف العهد بدون صلاحية عرض الموظفين. */
  @Get('advance-holders')
  @Perm('expenses.manage')
  advanceHolders(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.expenses.advanceHolders(ctx, parse(z.object({ branchId: zUuid }), q).branchId);
  }

  @Get('advances/:id')
  @Perm()
  advance(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.expenses.getAdvance(ctx, parse(zUuid, id));
  }

  @Post('advances/:id/settle')
  @HttpCode(200)
  @Perm('expenses.manage')
  settleAdvance(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.expenses.settleAdvance(ctx, parse(zUuid, id), parse(z.object({ method: z.enum(['CASH', 'BANK']).nullish() }), body ?? {}));
  }

  // المتكررة
  @Get('recurring')
  @Perm()
  recurring(@Ctx() ctx: AuthContext) {
    return this.expenses.listRecurring(ctx);
  }

  @Post('recurring')
  @HttpCode(200)
  @Perm('expenses.manage')
  createRecurring(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.expenses.createRecurring(ctx, parse(RecurringSchema, body));
  }

  @Put('recurring/:id')
  @Perm('expenses.manage')
  updateRecurring(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.expenses.updateRecurring(ctx, parse(zUuid, id), parse(RecurringUpdateSchema, body));
  }

  // الميزانيات
  @Get('budgets')
  @Perm()
  budgets(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.expenses.budgets(ctx, parse(z.object({ month: zMonth.optional() }), q));
  }

  @Put('budgets')
  @Perm('expenses.manage')
  setBudget(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.expenses.setBudget(ctx, parse(BudgetSchema, body));
  }

  @Delete('budgets/:id')
  @Perm('expenses.manage')
  deleteBudget(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.expenses.deleteBudget(ctx, parse(zUuid, id));
  }

  // إعدادات الاعتماد (مشتركة مع المشتريات)
  @Get('settings')
  @Perm()
  settings(@Ctx() ctx: AuthContext) {
    return this.expenses.getSettings(ctx);
  }

  @Put('settings')
  @Perm('settings.manage')
  updateSettings(@Ctx() ctx: AuthContext, @Body() body: unknown) {
    return this.expenses.updateSettings(ctx, parse(SettingsSchema, body));
  }

  // مصروف واحد (بعد المسارات الثابتة حتى لا تلتقطها :id)
  @Get(':id')
  @Perm()
  get(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.expenses.get(ctx, parse(zUuid, id));
  }

  @Get(':id/file')
  @Perm()
  async file(@Ctx() ctx: AuthContext, @Param('id') id: string, @Res() res: Response) {
    const f = await this.expenses.receiptFile(ctx, parse(zUuid, id));
    res.set(attachmentHeaders(f)).send(f.buffer);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Perm('expenses.approve')
  approve(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.expenses.approve(ctx, parse(zUuid, id));
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Perm('expenses.approve')
  reject(@Ctx() ctx: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.expenses.reject(ctx, parse(zUuid, id), parse(z.object({ reason: z.string().trim().min(3).max(300) }), body).reason);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Perm()
  cancel(@Ctx() ctx: AuthContext, @Param('id') id: string) {
    return this.expenses.cancel(ctx, parse(zUuid, id));
  }
}
