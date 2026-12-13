import type { ReactNode } from 'react';

/** شاشات الأجهزة: ملء الشاشة بدون قائمة التاجر. */
export default function DeviceLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg text-text">{children}</div>;
}
