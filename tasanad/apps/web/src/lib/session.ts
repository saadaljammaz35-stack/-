'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';

export interface Membership {
  tenantId: string;
  role: string;
  nameAr: string;
  nameEn: string | null;
  slug: string;
  status: string;
  businessType: string;
  isDemo: boolean;
}

export interface Me {
  /** البريد اختياري لمن انضم بدعوة موظف (الجوال هو المعرّف). */
  user: { id: string; fullName: string; email: string | null; phone: string; locale: string; platformRole: string | null; phoneVerified: boolean };
  memberships: Membership[];
  activeTenantId: string | null;
  /** صلاحيات العضوية النشطة كما يحسبها الخادم. للعرض فقط؛ الخادم يتحقق من كل طلب. */
  active: {
    tenantId: string;
    tenantStatus: string;
    role: string;
    permissions: string[];
    maxDiscountBp: number;
    branchIds: string[] | null;
  } | null;
  platformPermissions: string[];
}

export function useMe() {
  return useQuery<Me | null>({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<Me>('/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 30_000,
  });
}

export function useCan() {
  const { data } = useMe();
  return (perm: string) => !!data?.active?.permissions.includes(perm);
}

export function useRefreshSession() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['me'] });
}

export interface PublicConfig {
  support: { whatsapp: string | null; email: string | null };
  vat: { mode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'; rateBp: number };
  payments: { provider: string; testMode: boolean };
  devOutbox: boolean;
  /** هل فيه مزود رسائل مربوط فعليًا؟ (حاليًا لا) */
  messaging?: { whatsappConnected: boolean; smsConnected?: boolean };
  auth: { apple: boolean; google: boolean };
  businessTypes: { code: string; group: string; nameAr: string; nameEn: string; modules: string[] }[];
}

export function usePublicConfig() {
  return useQuery<PublicConfig>({ queryKey: ['public-config'], queryFn: () => api<PublicConfig>('/public/config'), staleTime: 5 * 60_000 });
}
