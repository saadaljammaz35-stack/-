import type { HomeDto, PhoneSettingsDto } from '@sumu/contracts';
import { useCallback } from 'react';
import { api, messageOf } from '../lib/api.ts';
import { keys, useHome } from '../lib/queries.ts';
import { queryClient } from '../lib/query.ts';
import { showToast } from '../lib/toast.ts';

type PhoneChange = Parameters<typeof api<'updatePhone'>>[1]['body'];

/** إعدادات جوال اللاعب. تتغير على الشاشة فوراً، وترجع لوضعها لو رفضها الخادم. */
export function usePhone(): PhoneSettingsDto | undefined {
  return useHome().data?.phone;
}

export function useHidden(): boolean {
  // قبل وصول الإعدادات نعتبرها مخفية: كشف الرصيد لحظة أسوأ من إخفائه لحظة.
  return usePhone()?.hideBalances ?? true;
}

export async function changePhone(change: PhoneChange): Promise<boolean> {
  const before = queryClient.getQueryData<HomeDto>(keys.home);
  const { layout: _layout, ...simple } = change;
  if (before !== undefined) {
    queryClient.setQueryData<HomeDto>(keys.home, {
      ...before,
      phone: { ...before.phone, ...(simple as Partial<PhoneSettingsDto>) },
    });
  }
  try {
    const phone = await api('updatePhone', { body: change });
    queryClient.setQueryData<HomeDto>(keys.home, (home) =>
      home === undefined ? home : { ...home, phone },
    );
    return true;
  } catch (error) {
    if (before !== undefined) {
      queryClient.setQueryData<HomeDto>(keys.home, (home) =>
        home === undefined ? home : { ...home, phone: before.phone },
      );
    }
    showToast({ tone: 'warning', title: messageOf(error) });
    return false;
  }
}

export function useToggleHidden(): () => void {
  const hidden = useHidden();
  return useCallback(() => void changePhone({ hideBalances: !hidden }), [hidden]);
}
