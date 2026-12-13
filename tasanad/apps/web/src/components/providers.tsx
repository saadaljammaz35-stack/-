'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { I18nProvider, type Locale, type ThemePref } from '@/i18n';
import { ApiError } from '@/lib/api';

export function Providers({ locale, theme, children }: { locale: Locale; theme: ThemePref; children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            // لا نعيد المحاولة على أخطاء الصلاحيات أو المدخلات؛ فقط أخطاء الشبكة والخادم المؤقتة.
            retry: (count, e) => count < 2 && (!(e instanceof ApiError) || e.status === 0 || e.status >= 500),
          },
          mutations: { retry: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale={locale} initialTheme={theme}>
        {children}
      </I18nProvider>
    </QueryClientProvider>
  );
}
