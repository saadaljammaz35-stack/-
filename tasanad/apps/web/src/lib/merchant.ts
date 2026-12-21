'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface Branch {
  id: string;
  code: string;
  nameAr: string;
  isMain: boolean;
}

export interface Dashboard {
  tenant: {
    nameAr: string;
    status: string;
    businessType: string;
    vatRegistered: boolean;
    vatRateBp: number;
    subscriptionStatus: string | null;
    subscriptionEndsAt: string | null;
    graceEndsAt: string | null;
    planCode: string | null;
  };
  branches: Branch[];
  /** فارغ لمن ما عنده صلاحية تقارير المبيعات (مثل الكاشير) */
  today: { orders: number; sales: number; refunds: number; open: number } | null;
  lowStockCount: number;
}

export function useDashboard() {
  return useQuery<Dashboard>({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard'), refetchInterval: 60_000 });
}

/** تاريخ اليوم بتوقيت الرياض بصيغة YYYY-MM-DD */
export function riyadhDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
