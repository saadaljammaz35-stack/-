import type { Metadata } from 'next';

/** الرابط فيه رمز سري: لا يُرسل في ترويسة Referer لأي رابط يُفتح من الصفحة. */
export const metadata: Metadata = {
  title: 'دعوة للانضمام | تسنّد',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function InviteLayout({ children }: { children: React.ReactNode }) {
  return children;
}
