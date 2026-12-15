import type { NextConfig } from 'next';

// الواجهة والخادم على نفس الأصل عبر إعادة التوجيه، فتبقى كوكي الجلسة HttpOnly وSameSite=Lax دون CORS.
const API_ORIGIN = process.env.API_ORIGIN ?? 'http://127.0.0.1:4000';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@tasanad/domain'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` }];
  },
  async headers() {
    // صفحات روابطها فيها رمز سري (دعوة موظف، بطاقة هدية، حجز عميل): بدون Referer وبدون تخزين.
    // الأخير يتغلب على الأول عند تطابق نفس الترويسة.
    const secretLink = [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Cache-Control', value: 'no-store' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
    ];
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/invite/:path*', headers: secretLink },
      { source: '/gift/:path*', headers: secretLink },
      { source: '/booking/:path*', headers: secretLink },
      // رابط الشريك: ما نسرّب الكود لطرف ثالث، وما تُفهرس صفحة التحويل
      { source: '/r/:path*', headers: secretLink },
    ];
  },
};

export default config;
