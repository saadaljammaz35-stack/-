import type { Metadata, Viewport } from 'next';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './globals.css';
import { AppShell } from '@/components/layout/AppShell';

export const metadata: Metadata = {
  title: { default: 'ظِلّ | ZILL', template: '%s · ظِلّ | ZILL' },
  description: 'ظِلّ — نظام ملاحة تكيّفي يقارن مسارات المشي حسب التعرض المتوقع لأشعة الشمس. نحو رحلة أكثر ظلًا.',
  applicationName: 'ZILL',
  icons: {
    icon: [
      { url: '/brand/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/brand/apple-touch-icon.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Content may extend under the iPhone notch / home indicator; the shell pads with env(safe-area-inset-*).
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F2F2F7' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

/** Applies the stored theme and language before first paint (no flash, no hydration mismatch in content). */
const PRE_PAINT = `try{var s=JSON.parse(localStorage.getItem('zill.preferences.v1')||'null');var st=s&&s.state||{};var th=st.theme||(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=th;var l=st.locale;if(l==='en'){document.documentElement.lang='en';document.documentElement.dir='ltr';}else if(l==='ar-najdi'){document.documentElement.lang='ar-SA';}}catch(e){}`;

/** App build only: Error objects passed to console.error reach the native app log as `{}`; log them as text. */
const DEVICE_LOG = `(function(){var e=console.error;console.error=function(){var a=[].slice.call(arguments).map(function(x){return x instanceof Error?x.name+': '+x.message+(x.stack?' @ '+String(x.stack).split('\\n')[0]:''):x});return e.apply(console,a)}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" data-theme="light" suppressHydrationWarning>
      <head>
        {process.env.NEXT_PUBLIC_ZILL_DEVICE_CSP ? <meta httpEquiv="Content-Security-Policy" content={process.env.NEXT_PUBLIC_ZILL_DEVICE_CSP} /> : null}
        {process.env.NEXT_PUBLIC_ZILL_DEVICE_CSP ? <script dangerouslySetInnerHTML={{ __html: DEVICE_LOG }} /> : null}
        <script dangerouslySetInnerHTML={{ __html: PRE_PAINT }} />
      </head>
      <body className="min-h-dvh">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
