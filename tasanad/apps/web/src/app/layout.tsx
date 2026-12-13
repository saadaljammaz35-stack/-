import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import './globals.css';
import { Providers } from '@/components/providers';
import { LOCALE_COOKIE, THEME_COOKIE, type Locale, type ThemePref } from '@/i18n/constants';

export const metadata: Metadata = {
  title: { default: 'تسنّد | TASANAD', template: '%s · تسنّد' },
  description: 'تسنّد — نظام سعودي متكامل لإدارة نشاطك التجاري: نقطة بيع، طلبات، مخزون، محاسبة. تجارتك لها سند.',
  icons: { icon: '/brand/tasanad-logo.png' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FAF8F4' },
    { media: '(prefers-color-scheme: dark)', color: '#211D1B' },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const locale: Locale = jar.get(LOCALE_COOKIE)?.value === 'en' ? 'en' : 'ar';
  const rawTheme = jar.get(THEME_COOKIE)?.value;
  const theme: ThemePref = rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : 'system';
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} data-theme={theme === 'system' ? undefined : theme} suppressHydrationWarning>
      <body className="min-h-dvh">
        <Providers locale={locale} theme={theme}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
