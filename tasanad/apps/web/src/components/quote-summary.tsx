'use client';

import { useI18n } from '@/i18n';
import type { Quote } from '@/lib/billing';
import { Money } from './ui';

export function QuoteSummary({ quote, stale }: { quote: Quote; stale?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={stale ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-live="polite" data-testid="quote-summary">
      <ul className="divide-y divide-border text-sm">
        {quote.lines.map((l, i) => (
          <li key={i} className="flex items-start justify-between gap-4 py-2.5">
            <span>
              {t(l.descriptionAr, l.descriptionEn)}
              {l.quantity > 1 && (
                <span className="text-muted">
                  {' '}
                  × <bdi className="num">{l.quantity}</bdi>
                </span>
              )}
            </span>
            <Money value={l.total} className="font-semibold" />
          </li>
        ))}
      </ul>
      <div className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm">
        {quote.vatMode !== 'NONE' && (
          <div className="flex justify-between">
            <span className="text-muted">{t('ضريبة القيمة المضافة', 'VAT')}</span>
            <Money value={quote.vat} />
          </div>
        )}
        <div className="flex items-center justify-between text-lg font-bold">
          <span>{t('الإجمالي', 'Total')}</span>
          <Money value={quote.total} className="text-xl" />
        </div>
        {quote.oneTimeSubtotal > 0 && (
          <p className="text-xs text-muted">
            {t('يشمل رسوم لمرة وحدة:', 'Includes one-time fees:')} <Money value={quote.oneTimeSubtotal} />
          </p>
        )}
        <p className="text-xs text-muted">
          {t('التجديد السنوي:', 'Annual renewal:')} <Money value={quote.recurringSubtotal} />
          {quote.vatMode === 'EXCLUSIVE' && t(' + الضريبة', ' + VAT')}
        </p>
      </div>
    </div>
  );
}
