import type { Metadata } from 'next';

/** الرابط فيه رمز الحجز: لا يُرسل في ترويسة Referer لأي رابط يُفتح من الصفحة، ولا تُفهرس الصفحة. */
export const metadata: Metadata = {
  title: 'حجزك',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function BookingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
