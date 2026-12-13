import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Ctx, Perm, type AuthContext } from '../../common/auth-context.js';
import { parse, zPage, zUuid } from '../../common/validation.js';
import { ReportsService } from './reports.service.js';
import { riyadhDate } from '../accounting/ledger.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Range = z.object({ from: date, to: date, branchId: zUuid.optional() });

@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** الصفحة الرئيسية للتاجر */
  @Get('dashboard')
  @Perm()
  dashboard(@Ctx() ctx: AuthContext) {
    return this.reports.dashboard(ctx, riyadhDate());
  }

  @Get('reports/overview')
  @Perm('reports.sales')
  overview(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.reports.overview(ctx, parse(Range, q));
  }

  @Get('reports/inventory')
  @Perm('inventory.view')
  inventory(@Ctx() ctx: AuthContext, @Query('branchId') branchId?: string) {
    return this.reports.inventory(ctx, branchId ? parse(zUuid, branchId) : undefined);
  }

  @Get('accounting/trial-balance')
  @Perm('accounting.view')
  trialBalance(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.reports.trialBalance(ctx, parse(z.object({ from: date, to: date }), q));
  }

  @Get('accounting/income-statement')
  @Perm('accounting.view')
  incomeStatement(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.reports.incomeStatement(ctx, parse(Range, q));
  }

  @Get('accounting/journal')
  @Perm('accounting.view')
  journal(@Ctx() ctx: AuthContext, @Query() q: Record<string, string>) {
    return this.reports.journal(ctx, parse(zPage.extend({ from: date, to: date }), q));
  }
}
