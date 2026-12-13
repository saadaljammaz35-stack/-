import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { PricingError, MoneyError, OrderTotalsError, UnbalancedJournalError } from '@tasanad/domain';
import { AppError } from './errors.js';
import type { TasanadRequest } from './auth-context.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<TasanadRequest>();
    const err = this.normalize(exception);
    if (err.status >= 500) {
      this.log.error(`[${req.requestId}] ${req.method} ${req.url}: ${(exception as Error)?.stack ?? exception}`);
    }
    if (err.code === 'RATE_LIMITED') {
      const d = err.details as { retryAfterSec?: number } | undefined;
      if (d?.retryAfterSec) res.setHeader('Retry-After', String(d.retryAfterSec));
    }
    res.status(err.status).json({
      error: {
        code: err.code,
        message: req.locale === 'en' ? err.messageEn : err.messageAr,
        messageAr: err.messageAr,
        messageEn: err.messageEn,
        details: err.details,
        requestId: req.requestId,
      },
    });
  }

  private normalize(e: unknown): AppError {
    if (e instanceof AppError) return e;
    if (e instanceof PricingError) return new AppError(400, e.code, e.message, e.message);
    if (e instanceof MoneyError || e instanceof OrderTotalsError) return new AppError(400, 'INVALID_AMOUNT', 'المبلغ أو الكمية غير صحيحة', e.message);
    if (e instanceof UnbalancedJournalError) return new AppError(422, 'UNBALANCED', 'العملية المالية غير متوازنة ولم تُحفظ', e.message);
    if (e instanceof HttpException) {
      const status = e.getStatus();
      if (status === 404) return new AppError(404, 'NOT_FOUND', 'الصفحة أو المسار غير موجود', 'Route not found');
      if (status === 413) return new AppError(413, 'PAYLOAD_TOO_LARGE', 'حجم الملف أو البيانات أكبر من المسموح', 'Payload too large');
      return new AppError(status, 'HTTP_ERROR', 'تعذر تنفيذ الطلب', e.message);
    }
    const pg = e as { code?: string; message?: string };
    if (pg?.code === '23505') return new AppError(409, 'DUPLICATE', 'هذي البيانات موجودة مسبقًا', 'Already exists');
    if (pg?.code === '23503') return new AppError(400, 'INVALID_REFERENCE', 'فيه ربط ببيانات غير موجودة أو لا تتبع منشأتك', 'Invalid reference');
    if (pg?.code === '23514') return new AppError(400, 'CONSTRAINT_FAILED', 'البيانات ما تطابق الشروط المطلوبة', pg.message ?? 'Check constraint failed');
    if (pg?.code === '42501') return new AppError(403, 'FORBIDDEN', 'ما عندك صلاحية لهذي العملية', 'Permission denied');
    if (pg?.code === '40001') return new AppError(409, 'RETRY', 'صار تعارض بسيط، حاول مرة ثانية', 'Serialization conflict, retry');
    return new AppError(500, 'INTERNAL', 'صار خطأ غير متوقع، فريقنا بيتابعه', 'Unexpected error');
  }
}
