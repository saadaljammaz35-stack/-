import type { Metadata } from 'next';

/** الرابط فيه رمز البطاقة: لا يُرسل في ترويسة Referer لأي رابط يُفتح من الصفحة، ولا تُفهرس الصفحة. */
export const metadata: Metadata = {
  title: 'بطاقة هدية',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function GiftLayout({ children }: { children: React.ReactNode }) {
  return children;
}
