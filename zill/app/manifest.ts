import type { MetadataRoute } from 'next';

/** Web app manifest (served at /manifest.webmanifest). No service worker: the app needs the server for routing. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'ظِلّ | ZILL',
    short_name: 'ظِلّ',
    description: 'نظام ملاحة تكيّفي يقارن مسارات المشي حسب التعرض المتوقع لأشعة الشمس — نموذج بحثي.',
    lang: 'ar',
    dir: 'rtl',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#F4F0E6',
    theme_color: '#10483C',
    categories: ['navigation', 'travel', 'utilities'],
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
