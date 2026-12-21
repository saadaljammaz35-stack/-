'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n';
import { cx } from './ui';

export interface SectionTab {
  href: string;
  ar: string;
  en: string;
  /** يطابق المسار حرفيًا فقط (للصفحة الرئيسية للقسم) */
  exact?: boolean;
  /** مسارات إضافية تُعتبر جزءًا من هذا التبويب */
  also?: string[];
  testId?: string;
}

/** تبويبات أقسام صفحة واحدة (روابط حقيقية لكل قسم). */
export function SectionTabs({ tabs, label }: { tabs: SectionTab[]; label: string }) {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <nav aria-label={label} className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
      {tabs.map((tab) => {
        const match = (h: string) => (tab.exact ? path === h : path === h || path.startsWith(`${h}/`));
        const active = match(tab.href) || (tab.also ?? []).some((h) => path === h || path.startsWith(`${h}/`));
        return (
          <Link
            key={tab.href}
            href={tab.href}
            data-testid={tab.testId}
            aria-current={active ? 'page' : undefined}
            className={cx('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-semibold whitespace-nowrap', active ? 'border-primary text-text' : 'border-transparent text-muted hover:text-text')}
          >
            {t(tab.ar, tab.en)}
          </Link>
        );
      })}
    </nav>
  );
}
