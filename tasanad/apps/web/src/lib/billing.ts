'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './api';

export type PlanCode = 'LAUNCH' | 'GROWTH' | 'PIONEER';

export interface Plan {
  planVersionId: string;
  code: PlanCode;
  version: number;
  nameAr: string;
  nameEn: string;
  annualPrice: number;
  additionalBranchPrice: number;
  additionalBranchDiscountBp: number;
  applicationFee: number;
  cameraAnnualPrice: number;
  isHighlighted: boolean;
}

export interface PlansResponse {
  currency: 'SAR';
  billing: 'ANNUAL_ONLY';
  vat: { mode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'; rateBp: number };
  plans: Plan[];
}

export interface QuoteLine {
  kind: string;
  quantity: number;
  unitPrice: number;
  total: number;
  recurring: boolean;
  descriptionAr: string;
  descriptionEn: string;
}

export interface Quote {
  quoteId: string;
  expiresAt: string;
  planNameAr: string;
  planNameEn: string;
  planCode: PlanCode;
  lines: QuoteLine[];
  subtotal: number;
  recurringSubtotal: number;
  oneTimeSubtotal: number;
  vatMode: string;
  vatRateBp: number;
  vat: number;
  total: number;
}

export interface QuoteInput {
  planCode: PlanCode;
  branchCount: number;
  cameraCount: number;
  withApplication: boolean;
}

export function usePlans() {
  return useQuery<PlansResponse>({ queryKey: ['plans'], queryFn: () => api<PlansResponse>('/plans'), staleTime: 5 * 60_000 });
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** التسعير دائمًا من الخادم: الواجهة لا تحسب المبلغ النهائي بنفسها. */
export function useQuote(input: QuoteInput | null) {
  const debounced = useDebounced(input, 350);
  return useQuery<Quote>({
    queryKey: ['quote', debounced],
    queryFn: () => api<Quote>('/quotes', { body: debounced }),
    enabled: !!debounced,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}
