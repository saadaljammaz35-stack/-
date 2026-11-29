import { type Locale, LOCALES, dir, getDictionary, isLocale } from "@bayyinah/localization";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AuthProvider } from "@/lib/auth";
import { I18nProvider } from "@/lib/i18n";
import "../globals.css";

// Applied before first paint so the theme never flashes. Reads only local
// display preferences (theme, text scale, motion) - nothing sensitive.
const PREFS_SCRIPT = `(function(){try{var d=document.documentElement;var t=localStorage.getItem('bayyinah-theme')||'system';var dark=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);d.dataset.theme=dark?'dark':'light';var s=localStorage.getItem('bayyinah-scale');if(s&&+s>=0.8&&+s<=2)d.style.setProperty('--text-scale',s);if(localStorage.getItem('bayyinah-motion')==='reduce')d.dataset.motion='reduce';}catch(e){document.documentElement.dataset.theme='light';}})();`;

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const dict = getDictionary(isLocale(locale) ? locale : "ar");
  return {
    title: { default: `${dict.meta.name} — ${dict.meta.tagline}`, template: `%s · ${dict.meta.name}` },
    description: dict.meta.description,
    icons: { icon: "/icon.png", apple: "/brand/bayyinah-icon-192.png" },
    alternates: { languages: { ar: "/ar", en: "/en" } },
    robots: { index: true, follow: true },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F6F8FA" },
    { media: "(prefers-color-scheme: dark)", color: "#041C28" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale as Locale);
  return (
    <html lang={locale} dir={dir(locale)} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREFS_SCRIPT }} />
      </head>
      <body>
        <a href="#main" className="skip-link">
          {dict.nav.skip}
        </a>
        <I18nProvider locale={locale} dict={dict}>
          <AuthProvider>{children}</AuthProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
