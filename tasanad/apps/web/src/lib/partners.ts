'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/**
 * أنواع برنامج الشركاء كما يرجعها الخادم (/api/partners و /api/os/partners).
 * المبالغ بالهللة دائمًا، والنسب بنقاط الأساس (١٠٠٠ = ١٠٪).
 */

export interface PartnerProgram {
  rateBp: number;
  durationMonths: number;
  minPayout: number;
  holdDays: number;
  includeOneTimeFees: boolean;
  cookieDays: number;
}

export interface PartnerStats {
  visits: number;
  signups: number;
  subscribers: number;
  /** المشتركون ÷ الزيارات، أو null قبل أول زيارة. */
  conversionRate: number | null;
}

export interface PartnerBalances {
  /** عمولات في فترة الانتظار (ما صارت متاحة للسحب). */
  pending: number;
  /** متاح للسحب. قد يكون سالبًا إذا عُكست عمولات بعد صرفها (يُخصم من العمولات القادمة). */
  available: number;
  /** طلبات سحب قيد الاعتماد أو التحويل. */
  inProgress: number;
  paid: number;
  earned: number;
  reversed: number;
}

export type PayoutStatus = 'REQUESTED' | 'APPROVED' | 'PAID' | 'REJECTED';

export interface Payout {
  id: string;
  amount: number;
  status: PayoutStatus;
  /** مقنّع للشريك، كامل في لوحة المؤسس. */
  iban: string;
  beneficiaryName: string;
  accountUpdatedAt: string | null;
  requestedAt: string;
  decidedAt: string | null;
  rejectReason: string | null;
  paidAt: string | null;
  transferRef: string | null;
}

export interface LedgerEntry {
  id: string;
  type: 'EARNED' | 'REVERSED' | 'PAYOUT';
  amount: number;
  at: string;
  availableAt: string | null;
  referralNo: number | null;
  payoutStatus: PayoutStatus | null;
  base: number | null;
  rateBp: number | null;
}

export type ReferralStatus = 'SIGNED_UP' | 'QUALIFIED' | 'REJECTED';

/** الإحالة كما يراها الشريك: رقم تسلسلي بدون أي بيانات عن التاجر. */
export interface PartnerReferral {
  no: number;
  status: ReferralStatus;
  rejectReason: string | null;
  source: 'LINK' | 'CODE';
  createdAt: string;
  qualifiedAt: string | null;
  windowEndsAt: string | null;
  rateBp: number | null;
  earned: number;
}

export type PartnerMe =
  | { partner: null; program: PartnerProgram; canJoin: boolean; blockedReason: 'STAFF' | 'PHONE_NOT_VERIFIED' | null }
  | {
      partner: {
        code: string;
        link: string;
        status: 'ACTIVE' | 'SUSPENDED';
        statusReason: string | null;
        joinedAt: string;
        payoutAccount: { ibanMasked: string; name: string; updatedAt: string } | null;
      };
      program: PartnerProgram;
      stats: PartnerStats;
      balances: PartnerBalances;
      canRequestPayout: boolean;
      referrals: PartnerReferral[];
      ledger: LedgerEntry[];
      payouts: Payout[];
    };

export type JoinedPartner = Extract<PartnerMe, { partner: object }>;

/** ١٠٠٠ نقطة أساس ← «10%». */
export function percentText(bp: number, locale: 'ar' | 'en'): string {
  const v = bp / 100;
  const s = Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '');
  return locale === 'ar' ? `${s}٪` : `${s}%`;
}

/** نسبة التحويل (كسر) ← «50.0%»، أو «—» قبل أول زيارة. */
export function conversionText(rate: number | null, locale: 'ar' | 'en'): string {
  if (rate === null) return '—';
  const s = (rate * 100).toFixed(1);
  return locale === 'ar' ? `${s}٪` : `${s}%`;
}

export const PAYOUT_TONE: Record<PayoutStatus, 'warning' | 'info' | 'success' | 'danger'> = {
  REQUESTED: 'warning',
  APPROVED: 'info',
  PAID: 'success',
  REJECTED: 'danger',
};

export const REFERRAL_TONE: Record<ReferralStatus, 'neutral' | 'success' | 'danger'> = {
  SIGNED_UP: 'neutral',
  QUALIFIED: 'success',
  REJECTED: 'danger',
};

/** بيانات بوابة الشريك كاملة في طلب واحد (نفس المفتاح لكل صفحات /partner). */
export function usePartnerMe(enabled = true) {
  return useQuery<PartnerMe>({ queryKey: ['partner-me'], queryFn: () => api<PartnerMe>('/partners/me'), enabled });
}

/** شروط البرنامج العامة (بدون تسجيل دخول). */
export function usePartnerProgram() {
  return useQuery<PartnerProgram>({ queryKey: ['partner-program'], queryFn: () => api<PartnerProgram>('/partners/program'), staleTime: 5 * 60_000 });
}
