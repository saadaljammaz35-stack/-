import { LOCALES, dir, getDictionary, isLocale } from "@bayyinah/localization";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AdminGate } from "@/components/AdminGate";
import { I18nProvider } from "@/lib/i18n";
import "../globals.css";

const PREFS_SCRIPT = `(function(){try{var d=document.documentElement;var t=localStorage.getItem('bayyinah-theme')||'system';var dark=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);d.dataset.theme=dark?'dark':'light';}catch(e){document.documentElement.dataset.theme='light';}})();`;

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export const metadata: Metadata = { title: "BAYYINAH Admin", robots: { index: false, follow: false }, icons: { icon: "/icon.png" } };

export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale} dir={dir(locale)} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREFS_SCRIPT }} />
      </head>
      <body>
        <I18nProvider locale={locale} dict={getDictionary(locale)}>
          <AdminGate>{children}</AdminGate>
        </I18nProvider>
      </body>
    </html>
  );
}
