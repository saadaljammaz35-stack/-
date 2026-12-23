import type { TransferQuoteDto } from '@sumu/contracts';
import { type AmountParse, type CurrencyCode, formatMinor, parseAmountInput } from '@sumu/economy';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, hasCode, isOffline, messageOf } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { t } from '../strings/index.ts';

export const PRESETS = [100, 500, 1_000, 5_000] as const;

export type QuoteState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly quote: TransferQuoteDto }
  | {
      readonly status: 'refused';
      readonly field: 'amount' | 'beneficiary' | 'account' | 'connection';
      readonly message: string;
      /** نقص رصيد: نعرض «حوّل المتاح كله» حلاً بضغطة. */
      readonly availableMinor?: string;
    };

interface QuoteInput {
  readonly fromAccountId: string | undefined;
  readonly beneficiaryId: string | null;
  readonly minor: bigint | null;
  readonly currency: CurrencyCode;
  /** رصيد المصدر: إذا تغيّر من جهاز ثاني فالعرض السابق ما عاد صحيح. */
  readonly balanceMinor: string | undefined;
}

/** يحوّل رفض الخادم إلى سبب قرب الحقل المعني مع الحل (القسم 8). */
function refusal(error: unknown, currency: CurrencyCode): QuoteState {
  const problems = t.transfer.problems;
  if (isOffline(error)) {
    return { status: 'refused', field: 'connection', message: problems.offline };
  }
  if (hasCode(error, 'INSUFFICIENT_FUNDS')) {
    const available = String(error.details['availableMinor'] ?? '0');
    return {
      status: 'refused',
      field: 'amount',
      message: problems.funds(money(available, currency)),
      availableMinor: available,
    };
  }
  const limit = (key: string) =>
    hasCode(error, 'AMOUNT_TOO_SMALL', 'LIMIT_PER_TRANSFER', 'LIMIT_PER_DAY')
      ? money(String(error.details[key] ?? '0'), currency)
      : '';
  if (hasCode(error, 'AMOUNT_TOO_SMALL')) {
    return { status: 'refused', field: 'amount', message: problems.minimum(limit('minMinor')) };
  }
  if (hasCode(error, 'LIMIT_PER_TRANSFER')) {
    return {
      status: 'refused',
      field: 'amount',
      message: problems.perTransfer(limit('limitMinor')),
    };
  }
  if (hasCode(error, 'LIMIT_PER_DAY')) {
    return {
      status: 'refused',
      field: 'amount',
      message: problems.perDay(limit('remainingMinor')),
    };
  }
  if (hasCode(error, 'RECIPIENT_UNAVAILABLE', 'SAME_ACCOUNT', 'NOT_FOUND')) {
    return { status: 'refused', field: 'beneficiary', message: problems.recipient };
  }
  if (hasCode(error, 'ACCOUNT_UNAVAILABLE')) {
    return { status: 'refused', field: 'account', message: problems.account };
  }
  return { status: 'refused', field: 'connection', message: messageOf(error) };
}

/**
 * عرض التكلفة من الخادم. يُطلب بعد توقف الكتابة وعند اكتمال المدخلات فقط،
 * وأي تغيير يلغي العرض السابق فوراً حتى لا تبقى أرقام قديمة على الشاشة.
 */
export function useQuote({
  fromAccountId,
  beneficiaryId,
  minor,
  currency,
  balanceMinor,
}: QuoteInput): {
  readonly state: QuoteState;
  readonly retry: () => void;
} {
  const [result, setResult] = useState<{ key: string; state: QuoteState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const complete =
    fromAccountId !== undefined && beneficiaryId !== null && minor !== null && minor > 0n;
  const key = complete
    ? `${fromAccountId}|${beneficiaryId}|${minor}|${balanceMinor ?? ''}|${attempt}`
    : '';
  const latest = useRef(key);
  latest.current = key;

  useEffect(() => {
    if (key === '') return undefined;
    const [from = '', beneficiary = '', amountMinor = ''] = key.split('|');
    const timer = setTimeout(() => {
      api('quoteTransfer', {
        body: { fromAccountId: from, beneficiaryId: beneficiary, amountMinor, currency },
      })
        .then((quote): QuoteState => ({ status: 'ready', quote }))
        .catch((error: unknown) => refusal(error, currency))
        .then((state) => {
          if (latest.current === key) setResult({ key, state });
        })
        .catch(() => undefined);
    }, 350);
    return () => clearTimeout(timer);
  }, [key, currency]);

  const state: QuoteState =
    key === '' ? { status: 'idle' } : result?.key === key ? result.state : { status: 'loading' };
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { state, retry };
}

/** النص الظاهر في الحقل بعد اكتمال الكتابة: ‎1,000.00 */
export function tidyAmount(text: string, currency: CurrencyCode): string {
  const parsed = parseAmountInput(text, currency);
  return parsed.ok ? formatMinor(parsed.minor, currency) : text;
}

export function amountProblem(parsed: AmountParse): string | null {
  return parsed.ok || parsed.reason === 'empty' ? null : t.transfer.problems[parsed.reason];
}
